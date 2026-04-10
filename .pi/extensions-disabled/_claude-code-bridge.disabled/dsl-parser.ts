#nullable true
/**
 * Ruby DSL Parser for openscreen_zig_dsl.rb
 *
 * Regex-based parser that extracts the full component registry, domain structure,
 * dependency graph, reverse dependencies, and NLP keyword index from the Ruby DSL
 * file without requiring a Ruby runtime.
 *
 * The parser handles:
 * - Domain declarations (OpenScreenZig::Domain.new)
 * - Component blocks with DSL vocabulary (depends_on, touches, etc.)
 * - Symbol and string argument lists
 * - Nested do...end blocks
 * - Multi-line method calls with trailing commas
 * - Comment-stripped clean content
 */
import * as fs from "node:fs";
import * as path from "node:path";
import type {
  DslComponent,
  DslDomain,
  DslState,
  DependencyEdge,
  AllocatorStrategy,
  TargetPlatform,
  DslRelationType,
} from "./types.js";

// =============================================================================
// Parsing Primitives
// =============================================================================

/**
 * Strip Ruby comments (# to EOL) while preserving string contents.
 * Handles inline comments after code, full-line comments, and
 * comments inside multi-line expressions.
 */
function stripComments(source: string): string {
  const lines = source.split("\n");
  const result: string[] = [];
  let inMultiLineString = false;
  let multiLineChar = "";

  for (const line of lines) {
    let cleaned = "";
    let i = 0;
    // Track whether we're inside a string literal
    while (i < line.length) {
      const ch = line[i];

      if (inMultiLineString) {
        if (ch === multiLineChar && line[i - 1] !== "\\") {
          inMultiLineString = false;
        }
        cleaned += ch;
        i++;
        continue;
      }

      // String literals — skip comment detection inside them
      if (ch === "'" || ch === '"') {
        inMultiLineString = true;
        multiLineChar = ch;
        cleaned += ch;
        i++;
        continue;
      }

      // Comment start
      if (ch === "#") {
        break;
      }

      cleaned += ch;
      i++;
    }
    result.push(cleaned);
  }
  return result.join("\n");
}

/**
 * Extract the content of a do...end or { ... } block from a starting position.
 * Handles nested blocks correctly.
 */
function extractBlockContent(
  source: string,
  startFrom: number
): { content: string; endIndex: number } | null {
  // Find the 'do' keyword or '{' from startFrom
  const doIdx = source.indexOf("do", startFrom);
  const braceIdx = source.indexOf("{", startFrom);

  let blockStart: number;
  let openChar: string;
  let closeChar: string;

  if (doIdx !== -1 && (braceIdx === -1 || doIdx < braceIdx)) {
    blockStart = doIdx + 2;
    openChar = "do";
    closeChar = "end";
  } else if (braceIdx !== -1) {
    blockStart = braceIdx + 1;
    openChar = "{";
    closeChar = "}";
  } else {
    return null;
  }

  let depth = 1;
  let i = blockStart;
  const lines = source.substring(blockStart);

  // Simple state machine for matching nested blocks
  let pos = 0;
  let inString = false;
  let stringChar = "";

  while (pos < lines.length && depth > 0) {
    const ch = lines[pos];

    if (inString) {
      if (ch === stringChar && lines[pos - 1] !== "\\") {
        inString = false;
      }
      pos++;
      continue;
    }

    if (ch === "'" || ch === '"') {
      inString = true;
      stringChar = ch;
      pos++;
      continue;
    }

    // Check for nested do...end
    if (
      openChar === "do" &&
      lines.substring(pos, pos + 2) === "do" &&
      !/[a-zA-Z0-9_]/.test(lines[pos + 2] || "")
    ) {
      depth++;
      pos += 2;
      continue;
    }

    if (openChar === "do" && lines.substring(pos, pos + 3) === "end") {
      // Make sure it's not part of a longer word
      const afterEnd = lines[pos + 3] || "";
      if (!/[a-zA-Z0-9_]/.test(afterEnd)) {
        depth--;
        if (depth === 0) {
          return {
            content: lines.substring(0, pos),
            endIndex: blockStart + pos + 3,
          };
        }
        pos += 3;
        continue;
      }
    }

    if (openChar === "{" && ch === "{") {
      depth++;
    } else if (openChar === "{" && ch === "}") {
      depth--;
      if (depth === 0) {
        return {
          content: lines.substring(0, pos),
          endIndex: blockStart + pos + 1,
        };
      }
    }

    pos++;
  }

  return null;
}

/**
 * Parse a list of Ruby symbols (:foo, :bar) or strings ('foo', "bar") from text.
 * Returns an array of plain strings (without : or quotes).
 */
function parseArgumentList(text: string): string[] {
  const results: string[] = [];

  // Match symbols: :word or :"word"
  const symbolRegex = /:(\w+)/g;
  let match: RegExpExecArray | null;
  while ((match = symbolRegex.exec(text)) !== null) {
    results.push(match[1]);
  }

  // Match strings: 'content' or "content"
  const stringRegex = /['"]([^'"]+)['"]/g;
  while ((match = stringRegex.exec(text)) !== null) {
    results.push(match[1]);
  }

  return results;
}

/**
 * Parse a single symbol or string value from text.
 */
function parseSingleValue(text: string): string | null {
  const symbolMatch = text.match(/:(\w+)/);
  if (symbolMatch) return symbolMatch[1];
  const stringMatch = text.match(/['"]([^'"]+)['"]/);
  if (stringMatch) return stringMatch[1];
  return null;
}

/**
 * Parse a boolean value from text.
 */
function parseBoolean(text: string): boolean | null {
  const trimmed = text.trim().toLowerCase();
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  return null;
}

/**
 * Parse keyword arguments like `overflow: :scroll, content_count: :dynamic`
 */
function parseKeywordArgs(text: string): Record<string, string> {
  const result: Record<string, string> = {};
  const kwRegex = /(\w+):\s*:(\w+)/g;
  let match: RegExpExecArray | null;
  while ((match = kwRegex.exec(text)) !== null) {
    result[match[1]] = match[2];
  }
  // Also match key: 'value' or key: "value"
  const kwStrRegex = /(\w+):\s*['"]([^'"]+)['"]/g;
  while ((match = kwStrRegex.exec(text)) !== null) {
    result[match[1]] = match[2];
  }
  return result;
}

// =============================================================================
// Domain Extraction
// =============================================================================

interface RawDomain {
  variableName: string;
  name: string;
  description: string;
  startIndex: number;
  endIndex: number;
}

/**
 * Extract all domain definitions from the DSL source.
 * Matches patterns like:
 *   domain_var = OpenScreenZig::Domain.new('Domain Name', description: '...')
 */
function extractDomains(source: string): RawDomain[] {
  const domains: RawDomain[] = [];

  // Match: variable = OpenScreenZig::Domain.new('Name', description: '...')
  const domainRegex =
    /(\w+)\s*=\s*OpenScreenZig::Domain\.new\(\s*['"]([^'"]+)['"]\s*(?:,\s*description:\s*['"]([^'"]*?)['"])?\s*\)/g;

  let match: RegExpExecArray | null;
  while ((match = domainRegex.exec(source)) !== null) {
    domains.push({
      variableName: match[1],
      name: match[2],
      description: match[3] || "",
      startIndex: match.index,
      endIndex: match.index + match[0].length,
    });
  }

  return domains;
}

// =============================================================================
// Component Extraction
// =============================================================================

interface RawComponent {
  name: string;
  description: string;
  domainVar: string;
  body: string;
  startIndex: number;
}

/**
 * Extract all component definitions from the DSL source.
 * Matches patterns like:
 *   domain_var.component :name, description: '...' do
 *     ...body...
 *   end
 */
function extractComponents(
  source: string,
  domains: RawDomain[]
): RawComponent[] {
  const components: RawComponent[] = [];

  // Build variable → domain name mapping
  const varToDomain = new Map<string, string>();
  for (const d of domains) {
    varToDomain.set(d.variableName, d.name);
  }

  // Match: domain_var.component :component_name, description: '...' do
  // Also match: domain_var.component :component_name do  (description as first arg or in block)
  const compRegex =
    /(\w+)\.component\s+(?::(\w+)|['"]([^'"]+)['"])\s*(?:,\s*description:\s*['"]([^'"]*?)['"])?\s*(?:do|{)/g;

  let match: RegExpExecArray | null;
  while ((match = compRegex.exec(source)) !== null) {
    const domainVar = match[1];
    const compName = match[2] || match[3] || "unknown";
    const description = match[4] || "";

    const domainName = varToDomain.get(domainVar) || "Unknown";

    // Extract the block body
    const blockResult = extractBlockContent(source, match.index + match[0].length - 2);
    const body = blockResult?.content || "";

    components.push({
      name: compName,
      description,
      domainVar,
      body,
      startIndex: match.index,
    });

    // Set domain name via the variable mapping
    (components[components.length - 1] as any)._domainName = domainName;
  }

  return components;
}

// =============================================================================
// Component Body Parsing
// =============================================================================

/**
 * Parse the body of a component block to extract all DSL vocabulary properties.
 */
function parseComponentBody(
  body: string,
  compName: string,
  domainName: string
): DslComponent {
  const component: DslComponent = {
    name: compName,
    domain: domainName,
    description: "",
    dependsOn: [],
    editedBy: [],
    touches: [],
    rendersWith: [],
    uiBehavior: {},
    allocatesWith: null,
    comptimeGenerates: [],
    crossCompilesTo: [],
    zigImports: [],
    errorSet: [],
    platformSpecific: false,
    platforms: [],
    nlpKeywords: [],
    filePath: null,
    publicApi: [],
    internalState: [],
  };

  // Split into lines for line-by-line parsing
  const lines = body.split("\n");

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    // --- depends_on ---
    const dependsMatch = trimmed.match(
      /^depends_on\s+(.+?)(?:\s*$)/
    );
    if (dependsMatch) {
      component.dependsOn = parseArgumentList(dependsMatch[1]);
      continue;
    }

    // --- edited_by ---
    const editedMatch = trimmed.match(
      /^edited_by\s+(.+?)$/
    );
    if (editedMatch) {
      component.editedBy = parseArgumentList(editedMatch[1]);
      continue;
    }

    // --- touches ---
    const touchesMatch = trimmed.match(
      /^touches\s+(.+?)$/
    );
    if (touchesMatch) {
      component.touches = parseArgumentList(touchesMatch[1]);
      continue;
    }

    // --- renders_with ---
    const rendersMatch = trimmed.match(
      /^renders_with\s+(.+?)$/
    );
    if (rendersMatch) {
      component.rendersWith = parseArgumentList(rendersMatch[1]);
      continue;
    }

    // --- ui_behavior ---
    const uiMatch = trimmed.match(
      /^ui_behavior\s+(.+?)$/
    );
    if (uiMatch) {
      component.uiBehavior = parseKeywordArgs(uiMatch[1]);
      continue;
    }

    // --- allocates_with ---
    const allocMatch = trimmed.match(
      /^allocates_with\s+(.+?)$/
    );
    if (allocMatch) {
      const val = parseSingleValue(allocMatch[1]);
      if (val) {
        component.allocatesWith = val as AllocatorStrategy;
      }
      continue;
    }

    // --- comptime_generates ---
    const comptimeMatch = trimmed.match(
      /^comptime_generates\s+(.+?)$/
    );
    if (comptimeMatch) {
      component.comptimeGenerates = parseArgumentList(comptimeMatch[1]);
      continue;
    }

    // --- cross_compiles_to ---
    const crossMatch = trimmed.match(
      /^cross_compiles_to\s+(.+?)$/
    );
    if (crossMatch) {
      component.crossCompilesTo = parseArgumentList(
        crossMatch[1]
      ) as TargetPlatform[];
      continue;
    }

    // --- zig_imports ---
    const importsMatch = trimmed.match(
      /^zig_imports\s+(.+?)$/
    );
    if (importsMatch) {
      // zig_imports uses strings, not symbols
      const results: string[] = [];
      const strRegex = /['"]([^'"]+)['"]/g;
      let m: RegExpExecArray | null;
      while ((m = strRegex.exec(importsMatch[1])) !== null) {
        results.push(m[1]);
      }
      component.zigImports = results;
      continue;
    }

    // --- error_set ---
    const errorMatch = trimmed.match(
      /^error_set\s+(.+?)$/
    );
    if (errorMatch) {
      component.errorSet = parseArgumentList(errorMatch[1]);
      continue;
    }

    // --- platform_specific ---
    const platSpecMatch = trimmed.match(
      /^platform_specific\s+(.+?)$/
    );
    if (platSpecMatch) {
      const val = parseBoolean(platSpecMatch[1]);
      if (val !== null) component.platformSpecific = val;
      continue;
    }

    // --- platforms ---
    const platformsMatch = trimmed.match(
      /^platforms\s+(.+?)$/
    );
    if (platformsMatch) {
      component.platforms = parseArgumentList(platformsMatch[1]);
      continue;
    }

    // --- nlp_keywords ---
    const nlpMatch = trimmed.match(
      /^nlp_keywords\s+(.+?)$/
    );
    if (nlpMatch) {
      component.nlpKeywords = parseArgumentList(nlpMatch[1]);
      continue;
    }

    // --- file_path ---
    const fileMatch = trimmed.match(
      /^file_path\s+['"]([^'"]+)['"]/
    );
    if (fileMatch) {
      component.filePath = fileMatch[1];
      continue;
    }

    // --- public_api ---
    const apiMatch = trimmed.match(
      /^public_api\s+(.+?)$/
    );
    if (apiMatch) {
      component.publicApi = parseArgumentList(apiMatch[1]);
      continue;
    }

    // --- internal_state ---
    const stateMatch = trimmed.match(
      /^internal_state\s+(.+?)$/
    );
    if (stateMatch) {
      component.internalState = parseArgumentList(stateMatch[1]);
      continue;
    }
  }

  return component;
}

// =============================================================================
// Multi-line Statement Joiner
// =============================================================================

/**
 * Join multi-line Ruby statements into single lines for easier parsing.
 * Handles trailing commas, continuation with dots, and do blocks.
 */
function joinMultilineStatements(source: string): string {
  const lines = source.split("\n");
  const joined: string[] = [];
  let accumulator = "";
  let parenDepth = 0;
  let braceDepth = 0;
  let isAccumulating = false;

  for (const line of lines) {
    const trimmed = line.trimEnd();
    if (!trimmed) {
      if (!isAccumulating) {
        joined.push("");
      }
      continue;
    }

    if (!isAccumulating) {
      accumulator = trimmed;
    } else {
      accumulator += " " + trimmed.trim();
    }

    // Count delimiters in this line
    for (const ch of trimmed) {
      if (ch === "(") parenDepth++;
      if (ch === ")") parenDepth--;
      if (ch === "{") braceDepth++;
      if (ch === "}") braceDepth--;
    }

    const endsWithContinuation =
      trimmed.endsWith(",") ||
      trimmed.endsWith("\\") ||
      trimmed.endsWith(".") ||
      trimmed.endsWith("||") ||
      parenDepth > 0 ||
      braceDepth > 0;

    const endsWithDo =
      trimmed.endsWith(" do") || trimmed.endsWith(" do |");

    if (endsWithDo) {
      // Emit the accumulated line and let block extraction handle the rest
      joined.push(accumulator);
      accumulator = "";
      isAccumulating = false;
      parenDepth = 0;
      braceDepth = 0;
    } else if (endsWithContinuation) {
      isAccumulating = true;
    } else {
      joined.push(accumulator);
      accumulator = "";
      isAccumulating = false;
      parenDepth = 0;
      braceDepth = 0;
    }
  }

  if (accumulator) {
    joined.push(accumulator);
  }

  return joined.join("\n");
}

// =============================================================================
// Dependency Graph Builder
// =============================================================================

/**
 * Build the forward and reverse dependency graphs from parsed components.
 */
function buildDependencyGraphs(
  components: Map<string, DslComponent>
): {
  forward: Map<string, string[]>;
  reverse: Map<string, string[]>;
  edges: DependencyEdge[];
} {
  const forward = new Map<string, string[]>();
  const reverse = new Map<string, string[]>();
  const edges: DependencyEdge[] = [];

  // Known aggregate/wildcard references that don't map to real components
  const skipRefs = new Set([
    "all_modules",
    "all_subsystems",
    "all_annotation_types",
    "all_stateful_components",
    "rendering_pipeline",
    "user_interaction",
    "all",
  ]);

  for (const [name, comp] of components) {
    // Forward: depends_on
    const deps = comp.dependsOn.filter((d) => !skipRefs.has(d));
    forward.set(name, deps);

    for (const dep of deps) {
      edges.push({
        from: name,
        to: dep,
        relation: "depends_on",
      });

      if (!reverse.has(dep)) {
        reverse.set(dep, []);
      }
      reverse.get(dep)!.push(name);
    }

    // Touches relationships (bidirectional awareness)
    for (const touched of comp.touches) {
      if (skipRefs.has(touched)) continue;
      edges.push({
        from: name,
        to: touched,
        relation: "touches",
      });
    }

    // Renders_with relationships
    for (const renderer of comp.rendersWith) {
      if (skipRefs.has(renderer)) continue;
      edges.push({
        from: name,
        to: renderer,
        relation: "renders_with",
      });
    }
  }

  return { forward, reverse, edges };
}

// =============================================================================
// NLP Index Builder
// =============================================================================

/**
 * Build the NLP keyword index from component nlp_keywords.
 */
function buildNlpIndex(
  components: Map<string, DslComponent>
): Map<string, string[]> {
  const index = new Map<string, string[]>();

  for (const [name, comp] of components) {
    for (const kw of comp.nlpKeywords) {
      const normalizedKw = kw.toLowerCase();
      if (!index.has(normalizedKw)) {
        index.set(normalizedKw, []);
      }
      index.get(normalizedKw)!.push(name);
    }

    // Also index the component name itself (both with and without underscores)
    const nameLower = name.toLowerCase();
    if (!index.has(nameLower)) {
      index.set(nameLower, []);
    }
    index.get(nameLower)!.push(name);

    // Index without underscores: "capture_pipeline" → "capturepipeline"
    const noUnderscores = name.replace(/_/g, "").toLowerCase();
    if (noUnderscores !== nameLower) {
      if (!index.has(noUnderscores)) {
        index.set(noUnderscores, []);
      }
      index.get(noUnderscores)!.push(name);
    }

    // Index individual words from the name
    const words = name.split("_");
    if (words.length > 1) {
      for (const word of words) {
        const wordLower = word.toLowerCase();
        if (wordLower.length > 2) {
          if (!index.has(wordLower)) {
            index.set(wordLower, []);
          }
          if (!index.get(wordLower)!.includes(name)) {
            index.get(wordLower)!.push(name);
          }
        }
      }
    }

    // Index domain name
    const domainLower = comp.domain.toLowerCase();
    if (!index.has(domainLower)) {
      index.set(domainLower, []);
    }
    if (!index.get(domainLower)!.includes(name)) {
      index.get(domainLower)!.push(name);
    }

    // Index description words (meaningful words only)
    const descWords = comp.description
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length > 4 && !/^(the|this|that|with|from|into|for|and|using|via|per|all)/.test(w));
    for (const word of descWords) {
      const cleaned = word.replace(/[^a-z0-9]/g, "");
      if (cleaned.length > 4 && !index.has(cleaned)) {
        index.set(cleaned, []);
      }
      if (cleaned.length > 4 && !index.get(cleaned)?.includes(name)) {
        index.get(cleaned)!.push(name);
      }
    }
  }

  return index;
}

// =============================================================================
// Main Parser
// =============================================================================

/**
 * Parse the Ruby DSL file and return the full DSL state.
 *
 * @param filePath - Absolute or relative path to openscreen_zig_dsl.rb
 * @param cwd - Working directory for resolving relative paths
 * @returns Parsed DslState with all components, domains, and graphs
 */
export function parseDslFile(
  filePath: string,
  cwd?: string
): DslState {
  const resolvedPath = cwd ? path.resolve(cwd, filePath) : path.resolve(filePath);

  let source: string;
  try {
    source = fs.readFileSync(resolvedPath, "utf-8");
  } catch (err: any) {
    return {
      domains: new Map(),
      components: new Map(),
      dependencyGraph: new Map(),
      reverseDependencies: new Map(),
      nlpIndex: new Map(),
      parsedAt: new Date().toISOString(),
      sourceFile: filePath,
      parseSuccess: false,
      parseError: `Failed to read DSL file: ${err.message}`,
    };
  }

  try {
    return parseDslSource(source, filePath);
  } catch (err: any) {
    return {
      domains: new Map(),
      components: new Map(),
      dependencyGraph: new Map(),
      reverseDependencies: new Map(),
      nlpIndex: new Map(),
      parsedAt: new Date().toISOString(),
      sourceFile: filePath,
      parseSuccess: false,
      parseError: `Parse error: ${err.message}`,
    };
  }
}

/**
 * Parse the Ruby DSL source string and return the full DSL state.
 */
export function parseDslSource(
  source: string,
  sourceFile: string = "openscreen_zig_dsl.rb"
): DslState {
  // Step 1: Strip comments
  const cleaned = stripComments(source);

  // Step 2: Join multi-line statements
  const joined = joinMultilineStatements(cleaned);

  // Step 3: Extract domains
  const rawDomains = extractDomains(joined);

  // Step 4: Extract components
  const rawComponents = extractComponents(joined, rawDomains);

  // Step 5: Parse each component's body
  const domains = new Map<string, DslDomain>();
  const components = new Map<string, DslComponent>();

  // Build domain map
  for (const rd of rawDomains) {
    domains.set(rd.name, {
      name: rd.name,
      description: rd.description,
      components: new Map(),
    });
  }

  // Parse and register components
  for (const rc of rawComponents) {
    const domainName = (rc as any)._domainName || "Unknown";
    const comp = parseComponentBody(rc.body, rc.name, domainName);
    // Preserve description from the component() call if not re-parsed from body
    if (!comp.description && rc.description) {
      comp.description = rc.description;
    }

    components.set(rc.name, comp);

    // Add to domain
    const domain = domains.get(domainName);
    if (domain) {
      domain.components.set(rc.name, comp);
    } else {
      // Create domain if it doesn't exist
      const newDomain: DslDomain = {
        name: domainName,
        description: "",
        components: new Map([[rc.name, comp]]),
      };
      domains.set(domainName, newDomain);
    }
  }

  // Step 6: Build dependency graphs
  const { forward, reverse, edges } = buildDependencyGraphs(components);

  // Step 7: Build NLP index
  const nlpIndex = buildNlpIndex(components);

  return {
    domains,
    components,
    dependencyGraph: forward,
    reverseDependencies: reverse,
    nlpIndex,
    parsedAt: new Date().toISOString(),
    sourceFile,
    parseSuccess: true,
    parseError: null,
  };
}

// =============================================================================
// Query Functions
// =============================================================================

/**
 * Query the DSL for components matching a natural language query.
 * Uses the NLP keyword index for matching.
 */
export function queryDsl(state: DslState, query: string): DslComponent[] {
  if (!state.parseSuccess) return [];

  const tokens = query.toLowerCase().split(/\s+/);
  const matched = new Set<string>();

  for (const token of tokens) {
    if (token.length < 2) continue;
    for (const [keyword, compNames] of state.nlpIndex) {
      if (keyword.includes(token) || token.includes(keyword)) {
        for (const name of compNames) {
          matched.add(name);
        }
      }
    }
  }

  // Also try exact phrase matching
  const queryLower = query.toLowerCase();
  for (const [keyword, compNames] of state.nlpIndex) {
    if (queryLower.includes(keyword)) {
      for (const name of compNames) {
        matched.add(name);
      }
    }
  }

  return Array.from(matched)
    .map((name) => state.components.get(name))
    .filter((c): c is DslComponent => c !== undefined);
}

/**
 * Trace dependencies forward (what does X depend on?) or reverse (what depends on X?).
 */
export function traceDependencies(
  state: DslState,
  componentName: string,
  direction: "forward" | "reverse" = "forward",
  maxDepth: number = 5
): {
  root: string;
  direction: string;
  chain: Array<{
    component: string;
    depth: number;
    dependsOn: string[];
    domain: string;
  }>;
  totalReachable: number;
} {
  const chain: Array<{
    component: string;
    depth: number;
    dependsOn: string[];
    domain: string;
  }> = [];
  const visited = new Set<string>();

  const graph =
    direction === "forward"
      ? state.dependencyGraph
      : state.reverseDependencies;

  const traverse = (name: string, depth: number) => {
    if (depth > maxDepth || visited.has(name)) return;
    visited.add(name);

    const comp = state.components.get(name);
    const deps = graph.get(name) || [];
    chain.push({
      component: name,
      depth,
      dependsOn: deps,
      domain: comp?.domain || "Unknown",
    });

    for (const dep of deps) {
      traverse(dep, depth + 1);
    }
  };

  // Try exact match first, then try with underscores
  let resolved = componentName;
  if (!state.components.has(resolved)) {
    // Try converting PascalCase to snake_case
    const snakeCase = componentName
      .replace(/([A-Z])/g, "_$1")
      .toLowerCase()
      .replace(/^_/, "");
    if (state.components.has(snakeCase)) {
      resolved = snakeCase;
    }
  }

  traverse(resolved, 0);

  return {
    root: resolved,
    direction,
    chain,
    totalReachable: chain.length,
  };
}

/**
 * Analyze the impact of changing one or more components.
 */
export function analyzeImpact(
  state: DslState,
  componentNames: string[]
): {
  changed: string[];
  directlyImpacted: string[];
  secondOrderImpact: string[];
  totalBlastRadius: number;
  impactDetails: DslComponent[];
} {
  const directlyImpacted = new Set<string>();
  const secondOrder = new Set<string>();

  for (const name of componentNames) {
    // Reverse dependencies (what depends on this)
    const dependents = state.reverseDependencies.get(name) || [];
    for (const dep of dependents) {
      directlyImpacted.add(dep);
    }

    // Touch relationships
    const comp = state.components.get(name);
    if (comp) {
      for (const touched of comp.touches) {
        directlyImpacted.add(touched);
      }
    }
  }

  // Second-order impact
  for (const imp of directlyImpacted) {
    const dependents = state.reverseDependencies.get(imp) || [];
    for (const dep of dependents) {
      if (!directlyImpacted.has(dep) && !componentNames.includes(dep)) {
        secondOrder.add(dep);
      }
    }
  }

  const allImpacted = [...directlyImpacted, ...secondOrder];
  const impactDetails = allImpacted
    .map((name) => state.components.get(name))
    .filter((c): c is DslComponent => c !== undefined);

  return {
    changed: componentNames,
    directlyImpacted: Array.from(directlyImpacted),
    secondOrderImpact: Array.from(secondOrder),
    totalBlastRadius: directlyImpacted.size + secondOrder.size,
    impactDetails,
  };
}

/**
 * Get all components for a specific platform.
 */
export function getPlatformComponents(
  state: DslState,
  platform: string
): DslComponent[] {
  const results: DslComponent[] = [];
  for (const comp of state.components.values()) {
    if (
      comp.platforms.includes(platform) ||
      comp.crossCompilesTo.some(
        (t) => t.toLowerCase().includes(platform.toLowerCase())
      )
    ) {
      results.push(comp);
    }
  }
  return results;
}

/**
 * Get a human-readable summary of the DSL state.
 */
export function getDslSummary(state: DslState): string {
  if (!state.parseSuccess) {
    return `DSL parse failed: ${state.parseError}`;
  }

  const lines: string[] = [];
  lines.push("=".repeat(60));
  lines.push("OpenScreen-Zig DSL Summary");
  lines.push("=".repeat(60));
  lines.push("");
  lines.push(`Domains: ${state.domains.size}`);
  lines.push(`Components: ${state.components.size}`);
  lines.push(`NLP keywords: ${state.nlpIndex.size}`);
  lines.push(`Parsed at: ${state.parsedAt}`);
  lines.push("");

  for (const [domainName, domain] of state.domains) {
    lines.push(`--- ${domainName} ---`);
    if (domain.description) {
      lines.push(`    ${domain.description}`);
    }
    for (const [compName, comp] of domain.components) {
      lines.push(`  ${compName}`);
      if (comp.dependsOn.length > 0) {
        lines.push(`    depends_on: ${comp.dependsOn.join(", ")}`);
      }
      if (comp.touches.length > 0) {
        lines.push(`    touches: ${comp.touches.join(", ")}`);
      }
      if (comp.allocatesWith) {
        lines.push(`    allocator: ${comp.allocatesWith}`);
      }
      if (comp.filePath) {
        lines.push(`    file: ${comp.filePath}`);
      }
    }
    lines.push("");
  }

  return lines.join("\n");
}

/**
 * Check if a component name exists in the DSL.
 */
export function componentExists(state: DslState, name: string): boolean {
  return state.components.has(name);
}

/**
 * Resolve a component name, trying various normalizations.
 */
export function resolveComponentName(
  state: DslState,
  name: string
): string | null {
  // Exact match
  if (state.components.has(name)) return name;

  // Try snake_case
  const snakeCase = name
    .replace(/([A-Z])/g, "_$1")
    .toLowerCase()
    .replace(/^_/, "");
  if (state.components.has(snakeCase)) return snakeCase;

  // Try PascalCase → snake_case with known patterns
  const normalized = name
    .replace(/([a-z])([A-Z])/g, "$1_$2")
    .toLowerCase();
  if (state.components.has(normalized)) return normalized;

  // Try prefix matching
  for (const key of state.components.keys()) {
    if (key.includes(name) || name.includes(key)) {
      return key;
    }
  }

  return null;
}
