/**
 * tools.ts — Custom LLM-callable tools for the claude-code-bridge extension.
 *
 * Registers four tools that the LLM can invoke during a session:
 *
 *   1. dsl_query      — Query the DSL for components, domains, relationships
 *   2. trace_dependency — Trace dependency chains through the architecture graph
 *   3. generate_zig   — Generate Zig code skeletons from DSL definitions
 *   4. platform_code  — Generate platform-specific implementations
 *
 * Each tool is registered with `pi.registerTool()` and tracks execution
 * via the receipt log and permission gate.
 */
import type {
    BridgeConfig,
    BridgeEvent,
    DslComponent,
    DslDomain,
    DslState,
    SessionMeta,
    ZigGenerationResult,
} from "./types";
import { CostTracker } from "./cost-tracker";
import { ReceiptLog, ReceiptBuilder } from "./receipt-log";
import { PermissionGate } from "./permissions";
import {
    queryDsl,
    traceDependencies,
    analyzeImpact,
    getDslSummary,
    getPlatformComponents,
    componentExists,
    resolveComponentName,
} from "./dsl-parser";

// =============================================================================
// Context passed from index.ts
// =============================================================================

export interface ToolContext {
    config: BridgeConfig;
    sessionMeta: SessionMeta;
    dslState: () => DslState | null;
    costTracker: CostTracker;
    receiptLog: ReceiptLog;
    permissionGate: PermissionGate;
    beginToolCall: (toolName: string, input: Record<string, unknown>) => string;
    endToolCall: (receiptId: string, output: string, success: boolean) => void;
    incrementTurn: () => void;
}

// =============================================================================
// Tool parameter schemas (descriptions for the LLM)
// =============================================================================

interface ToolParameter {
    name: string;
    type: "string" | "number" | "boolean" | "array" | "object";
    description: string;
    required: boolean;
    enum?: string[];
}

interface ToolRegistration {
    name: string;
    description: string;
    parameters: ToolParameter[];
    handler: (params: Record<string, unknown>, ctx: ToolContext) => Promise<string>;
}

// =============================================================================
// Zig Code Templates
// =============================================================================

const ZIG_FILE_HEADER = `// =============================================================================
// {{component_name}}
// Domain: {{domain_name}}
// =============================================================================
// Generated from openscreen_zig_dsl.rb — DO NOT EDIT the DSL relationship
// declarations below. They are the single source of truth.
//
// DSL relationships:
{{dsl_relationships}}
// =============================================================================

const std = @import("std");
{{additional_imports}}

pub const {{component_name}} = struct {
    // -------------------------------------------------------------------------
    // Error Set
    // -------------------------------------------------------------------------
    {{error_set_declaration}}

    // -------------------------------------------------------------------------
    // Internal State
    // -------------------------------------------------------------------------
    {{internal_state_fields}}

    // -------------------------------------------------------------------------
    // Public API
    // -------------------------------------------------------------------------
    {{public_api_methods}}

    // -------------------------------------------------------------------------
    // Private helpers
    // -------------------------------------------------------------------------
    {{private_helpers}}
};
`;

const PLATFORM_SWITCH_TEMPLATE = `
    // Platform-specific implementation for {{component_name}}
    pub fn {{method_name}}(allocator: std.mem.Allator{{method_params}}) {{error_union}}{{return_type}} {
        return switch (comptime @import("builtin").os.tag) {
            .macos => try {{method_name}}Darwin(allocator{{method_args}}),
            .windows => try {{method_name}}Windows(allocator{{method_args}}),
            .linux => try {{method_name}}Linux(allocator{{method_args}}),
            else => @compileError("Unsupported platform for {{component_name}}.{{method_name}}"),
        };
    }

    fn {{method_name}}Darwin(allocator: std.mem.Allocator{{method_params}}) {{error_union}}{{return_type}} {
        const c = @cImport({
            @cInclude("{{darwin_header}}");
        });
        _ = allocator;
        // TODO: Implement macOS path for {{component_name}}.{{method_name}}
        @compileError("macOS implementation not yet written for {{component_name}}.{{method_name}}");
    }

    fn {{method_name}}Windows(allocator: std.mem.Allocator{{method_params}}) {{error_union}}{{return_type}} {
        const windows = std.os.windows;
        _ = allocator;
        // TODO: Implement Windows path for {{component_name}}.{{method_name}}
        @compileError("Windows implementation not yet written for {{component_name}}.{{method_name}}");
    }

    fn {{method_name}}Linux(allocator: std.mem.Allocator{{method_params}}) {{error_union}}{{return_type}} {
        const c = @cImport({
            @cInclude("{{linux_header}}");
        });
        _ = allocator;
        // TODO: Implement Linux path for {{component_name}}.{{method_name}}
        @compileError("Linux implementation not yet written for {{component_name}}.{{method_name}}");
    }
`;

const TEST_TEMPLATE = `
test "{{component_name}} — basic initialization" {
    const testing = std.testing;
    var gpa = std.heap.GeneralPurposeAllocator(.{}){};
    defer _ = gpa.deinit();
    const allocator = gpa.allocator();

    var instance = {{component_name}}.init(allocator);
    defer instance.deinit();
    try testing.expect(instance.allocator == allocator);
}

test "{{component_name}} — error propagation" {
    const testing = std.testing;
    var gpa = std.heap.GeneralPurposeAllocator(.{}){};
    defer _ = gpa.deinit();
    const allocator = gpa.allocator();

    var instance = {{component_name}}.init(allocator);
    defer instance.deinit();
    // TODO: Test error conditions
}
`;

// =============================================================================
// Tool: dsl_query
// =============================================================================

async function handleDslQuery(
    params: Record<string, unknown>,
    ctx: ToolContext
): Promise<string> {
    const query = String(params.query ?? "");
    const relation = params.relation ? String(params.relation) : undefined;
    const domain = params.domain ? String(params.domain) : undefined;
    const verbose = params.verbose === true;

    if (!query) {
        return formatToolError("dsl_query", "Missing required parameter: query");
    }

    const state = ctx.dslState();
    if (!state || !state.parseSuccess) {
        return formatToolError(
            "dsl_query",
            `DSL not loaded or parse failed: ${state?.parseError ?? "unknown"}`
        );
    }

    const lines: string[] = [];
    lines.push(`[dsl_query] Query: "${query}"`);

    // Try to resolve as a component name first
    const resolved = resolveComponentName(query, state);
    if (resolved) {
        const component = state.components.get(resolved);
        if (component) {
            // Filter by domain if specified
            if (domain && component.domain.toLowerCase() !== domain.toLowerCase()) {
                lines.push(`  Component "${resolved}" is in domain "${component.domain}", not "${domain}".`);
                lines.push(`  Try querying within the ${component.domain} domain.`);
                return lines.join("\n");
            }

            lines.push(formatComponentDetail(component, state, verbose));
            return lines.join("\n");
        }
    }

    // Try as a domain name
    const domainLower = query.toLowerCase();
    for (const [domainName, domainObj] of state.domains.entries()) {
        if (domainName.toLowerCase() === domainLower || domainName.toLowerCase().includes(domainLower)) {
            lines.push(formatDomainDetail(domainName, domainObj, verbose));
            return lines.join("\n");
        }
    }

    // Try NLP query
    const nlpResults = queryDsl(query, state);
    if (nlpResults.length > 0) {
        lines.push(`  NLP match found ${nlpResults.length} component(s):`);
        lines.push("");
        for (const comp of nlpResults.slice(0, 15)) {
            lines.push(formatComponentSummary(comp, relation));
        }
        if (nlpResults.length > 15) {
            lines.push(`  ... and ${nlpResults.length - 15} more.`);
        }
        return lines.join("\n");
    }

    // Broad search — list all components matching relation type
    if (relation) {
        const matching: DslComponent[] = [];
        state.components.forEach((comp) => {
            if (domain && comp.domain.toLowerCase() !== domain.toLowerCase()) return;
            const hasRelation = getRelationValues(comp, relation);
            if (hasRelation.length > 0) {
                matching.push(comp);
            }
        });

        if (matching.length > 0) {
            lines.push(`  Components with "${relation}" relationship${domain ? ` in ${domain}` : ""}:`);
            lines.push("");
            for (const comp of matching) {
                const values = getRelationValues(comp, relation);
                lines.push(`  ${comp.name} (${comp.domain}) ${relation}: [${values.join(", ")}]`);
            }
            return lines.join("\n");
        }
    }

    // No results
    lines.push(`  No results found for "${query}".`);
    lines.push("");
    lines.push("  Suggestions:");
    lines.push("    - Use a component name (e.g., 'ScreenCapture')");
    lines.push("    - Use a domain name (e.g., 'CapturePipeline')");
    lines.push("    - Use natural language (e.g., 'screen capture zoom')");
    lines.push("    - Use relation filter: {\"query\": \"*\", \"relation\": \"depends_on\"}");
    lines.push("    - Use domain filter: {\"query\": \"*\", \"domain\": \"CapturePipeline\"}");

    return lines.join("\n");
}

// =============================================================================
// Tool: trace_dependency
// =============================================================================

async function handleTraceDependency(
    params: Record<string, unknown>,
    ctx: ToolContext
): Promise<string> {
    const component = String(params.component ?? "");
    const direction = String(params.direction ?? "forward");
    const maxDepth = Number(params.max_depth ?? 5);
    const relation = params.relation ? String(params.relation) : undefined;

    if (!component) {
        return formatToolError("trace_dependency", "Missing required parameter: component");
    }

    const state = ctx.dslState();
    if (!state || !state.parseSuccess) {
        return formatToolError(
            "trace_dependency",
            `DSL not loaded or parse failed: ${state?.parseError ?? "unknown"}`
        );
    }

    const resolved = resolveComponentName(component, state);
    if (!resolved) {
        return formatToolError(
            "trace_dependency",
            `Component "${component}" not found. Available: ${Array.from(state.components.keys()).slice(0, 20).join(", ")}…`
        );
    }

    const lines: string[] = [];
    lines.push(`[trace_dependency] ${direction} trace from "${resolved}" (max depth: ${maxDepth})`);
    lines.push("");

    const trace = traceDependencies(resolved, state, direction as "forward" | "reverse", maxDepth);

    if (trace.chain.length === 0) {
        lines.push(`  No ${direction} dependencies found for "${resolved}".`);
        return lines.join("\n");
    }

    // Render tree
    const rootComp = state.components.get(resolved);
    lines.push(`  ${resolved}${rootComp ? ` (${rootComp.domain})` : ""}`);

    for (const entry of trace.chain) {
        const indent = "  ".repeat(entry.depth + 1);
        const arrow = direction === "forward" ? "→" : "←";
        const depList = entry.dependsOn.length > 0
            ? ` [${entry.dependsOn.join(", ")}]`
            : "";
        lines.push(`${indent}${arrow} ${entry.component} (${entry.domain})${depList}`);
    }

    lines.push("");
    lines.push(`  Total reachable: ${trace.totalReachable} component(s)`);

    // Highlight cross-domain edges
    const crossDomain = trace.chain.filter((entry) => {
        const comp = state.components.get(entry.component);
        return comp && comp.domain !== rootComp?.domain;
    });

    if (crossDomain.length > 0) {
        lines.push("");
        lines.push("  Cross-domain dependencies:");
        for (const entry of crossDomain) {
            const indent = "  ".repeat(entry.depth + 1);
            lines.push(`${indent}⚠ ${entry.component} (${entry.domain})`);
        }
    }

    // Show full impact if reverse trace
    if (direction === "reverse") {
        const impact = analyzeImpact(resolved, state);
        lines.push("");
        lines.push("  ── Impact Summary ──────────────────────────────────");
        lines.push(`  Direct dependents:     ${impact.directlyImpacted.length}`);
        lines.push(`  Second-order impact:   ${impact.secondOrderImpact.length}`);
        lines.push(`  Total blast radius:    ${impact.totalBlastRadius}`);

        if (impact.directlyImpacted.length > 0) {
            lines.push("");
            lines.push("  Direct dependents:");
            for (const name of impact.directlyImpacted) {
                const comp = state.components.get(name);
                lines.push(`    ← ${name}${comp ? ` (${comp.domain})` : ""}`);
            }
        }
    }

    return lines.join("\n");
}

// =============================================================================
// Tool: generate_zig
// =============================================================================

async function handleGenerateZig(
    params: Record<string, unknown>,
    ctx: ToolContext
): Promise<string> {
    const component = String(params.component ?? "");
    const domain = params.domain ? String(params.domain) : undefined;
    const includeTests = params.include_tests !== false; // default true
    const includePlatformSwitch = params.include_platform_switch === true;
    const style = String(params.style ?? "struct");

    if (!component) {
        return formatToolError("generate_zig", "Missing required parameter: component");
    }

    const state = ctx.dslState();
    if (!state || !state.parseSuccess) {
        return formatToolError(
            "generate_zig",
            `DSL not loaded or parse failed: ${state?.parseError ?? "unknown"}`
        );
    }

    // Resolve component
    const resolved = resolveComponentName(component, state);
    if (!resolved) {
        // If domain is provided, maybe this is a NEW component to generate
        if (domain) {
            return generateNewComponent(component, domain, state, includeTests, style);
        }
        return formatToolError(
            "generate_zig",
            `Component "${component}" not found. Pass "domain" to create a new component.`
        );
    }

    const comp = state.components.get(resolved)!;

    // Generate code from template
    const result = generateFromDslComponent(comp, state, {
        includeTests,
        includePlatformSwitch,
        style,
    });

    const lines: string[] = [];
    lines.push(`[generate_zig] Generated Zig code for "${resolved}" (${comp.domain})`);
    lines.push(`  Target file: ${result.filePath}`);
    lines.push(`  Success: ${result.success}`);
    lines.push("");
    lines.push("─────────────────────────────────────────────────────");
    lines.push(result.code);
    lines.push("─────────────────────────────────────────────────────");

    if (!result.success && result.error) {
        lines.push(`  ⚠ Generation warning: ${result.error}`);
    }

    return lines.join("\n");
}

// =============================================================================
// Tool: platform_code
// =============================================================================

async function handlePlatformCode(
    params: Record<string, unknown>,
    ctx: ToolContext
): Promise<string> {
    const component = String(params.component ?? "");
    const platform = String(params.platform ?? "");
    const method = params.method ? String(params.method) : undefined;

    if (!component) {
        return formatToolError("platform_code", "Missing required parameter: component");
    }

    const state = ctx.dslState();
    if (!state || !state.parseSuccess) {
        return formatToolError(
            "platform_code",
            `DSL not loaded or parse failed: ${state?.parseError ?? "unknown"}`
        );
    }

    const resolved = resolveComponentName(component, state);
    if (!resolved) {
        return formatToolError("platform_code", `Component "${component}" not found.`);
    }

    const comp = state.components.get(resolved)!;

    // If no specific platform, show overview of all platforms
    if (!platform) {
        return formatPlatformOverview(comp, state);
    }

    // Validate platform
    const validPlatforms = ["macos", "windows", "linux"];
    if (!validPlatforms.includes(platform.toLowerCase())) {
        return formatToolError(
            "platform_code",
            `Invalid platform "${platform}". Must be one of: ${validPlatforms.join(", ")}`
        );
    }

    // Generate platform-specific code
    return generatePlatformImpl(comp, platform.toLowerCase(), state, method);
}

// =============================================================================
// Code generation helpers
// =============================================================================

interface GenerateOptions {
    includeTests: boolean;
    includePlatformSwitch: boolean;
    style: string;
}

function generateFromDslComponent(
    comp: DslComponent,
    state: DslState,
    options: GenerateOptions
): ZigGenerationResult {
    const filePath = comp.filePath ?? inferFilePath(comp);

    // Build DSL relationship comment block
    const dslRelationships: string[] = [];
    if (comp.dependsOn.length > 0) {
        dslRelationships.push(`//   depends_on: [${comp.dependsOn.join(", ")}]`);
    }
    if (comp.editedBy.length > 0) {
        dslRelationships.push(`//   edited_by: [${comp.editedBy.join(", ")}]`);
    }
    if (comp.touches.length > 0) {
        dslRelationships.push(`//   touches: [${comp.touches.join(", ")}]`);
    }
    if (comp.rendersWith.length > 0) {
        dslRelationships.push(`//   renders_with: [${comp.rendersWith.join(", ")}]`);
    }
    if (comp.allocatesWith) {
        dslRelationships.push(`//   allocates_with: ${comp.allocatesWith}`);
    }
    if (dslRelationships.length === 0) {
        dslRelationships.push("//   (no DSL relationships declared)");
    }

    // Build imports
    const imports: string[] = [];
    if (comp.zigImports.length > 0) {
        for (const imp of comp.zigImports) {
            imports.push(`const ${inferImportAlias(imp)} = @import("${imp}");`);
        }
    }
    if (comp.platformSpecific) {
        imports.push('const builtin = @import("builtin");');
    }

    // Build error set
    let errorSetDecl = "";
    if (comp.errorSet.length > 0) {
        const errors = comp.errorSet.map((e) => `        ${e},`).join("\n");
        errorSetDecl = `pub const Error = error {\n${errors}\n    };`;
    } else {
        errorSetDecl = "// TODO: Define component-specific error set\npub const Error = error{ NotImplemented };";
    }

    // Build internal state
    let stateFields = "";
    if (comp.internalState.length > 0) {
        stateFields = comp.internalState.map((f) => `    ${f}`).join("\n");
    } else {
        stateFields = "    allocator: std.mem.Allocator,";
    }

    // Build public API
    let publicApi = "";
    if (comp.publicApi.length > 0) {
        publicApi = comp.publicApi.map((api) => {
            return `    pub fn ${api}(self: *@This(){{params}}) {{return_type}} {\n        // TODO: implement\n        _ = self;\n    }`;
        }).join("\n\n");
    } else {
        publicApi = `    pub fn init(allocator: std.mem.Allocator) @This() {
        return .{
            .allocator = allocator,
        };
    }

    pub fn deinit(self: *@This()) void {
        _ = self;
        // TODO: clean up resources
    }`;
    }

    // Build platform switch if needed
    let platformSwitch = "";
    if (options.includePlatformSwitch && comp.platformSpecific) {
        platformSwitch = PLATFORM_SWITCH_TEMPLATE
            .replace(/\{\{component_name\}\}/g, comp.name)
            .replace(/\{\{method_name\}\}/g, "platformInit")
            .replace(/\{\{method_params\}\}/g, "")
            .replace(/\{\{method_args\}\}/g, "")
            .replace(/\{\{error_union\}\}/g, "!")
            .replace(/\{\{return_type\}\}/g, "void")
            .replace(/\{\{darwin_header\}\}/g, "CoreGraphics/CoreGraphics.h")
            .replace(/\{\{linux_header\}\}/g, "X11/Xlib.h");
    }

    // Assemble
    let code = ZIG_FILE_HEADER
        .replace(/\{\{component_name\}\}/g, comp.name)
        .replace(/\{\{domain_name\}\}/g, comp.domain)
        .replace(/\{\{dsl_relationships\}\}/g, dslRelationships.join("\n"))
        .replace(/\{\{additional_imports\}\}/g, imports.join("\n"))
        .replace(/\{\{error_set_declaration\}\}/g, errorSetDecl)
        .replace(/\{\{internal_state_fields\}\}/g, stateFields)
        .replace(/\{\{public_api_methods\}\}/g, publicApi)
        .replace(/\{\{private_helpers\}\}/g, platformSwitch)
        .replace(/\{\{return_type\}\}/g, "void")
        .replace(/\{\{params\}\}/g, "");

    // Append allocator field if allocates_with is set
    if (comp.allocatesWith) {
        const allocatorComment = getAllocatorComment(comp.allocatesWith);
        code = code.replace(
            "    // TODO: clean up resources",
            `    // TODO: clean up resources\n    // ${allocatorComment}`
        );
    }

    // Append tests
    if (options.includeTests) {
        code += TEST_TEMPLATE.replace(/\{\{component_name\}\}/g, comp.name);
    }

    // Clean up any remaining {{placeholders}}
    code = code.replace(/\{\{[^}]+\}\}/g, "");

    return {
        code,
        filePath,
        componentName: comp.name,
        domainName: comp.domain,
        success: true,
        error: null,
    };
}

function generateNewComponent(
    name: string,
    domain: string,
    state: DslState,
    includeTests: boolean,
    style: string
): string {
    const pascalName = toPascalCase(name);
    const snakeName = toSnakeCase(name);
    const filePath = inferFilePath({ name: pascalName, domain } as DslComponent);

    const code = `// =============================================================================
// ${pascalName}
// Domain: ${domain}
// =============================================================================
// NEW component — add DSL declarations to openscreen_zig_dsl.rb first!

const std = @import("std");

pub const ${pascalName} = struct {
    allocator: std.mem.Allocator,

    pub const Error = error{
        NotImplemented,
    };

    pub fn init(allocator: std.mem.Allocator) @This() {
        return .{
            .allocator = allocator,
        };
    }

    pub fn deinit(self: *@This()) void {
        _ = self;
    }

    pub fn process(self: *@This()) Error!void {
        _ = self;
        // TODO: implement
        return error.NotImplemented;
    }
};
${includeTests ? `
test "${pascalName} — init/deinit" {
    const testing = std.testing;
    var gpa = std.heap.GeneralPurposeAllocator(.{}){};
    defer _ = gpa.deinit();
    const allocator = gpa.allocator();

    var instance = ${pascalName}.init(allocator);
    defer instance.deinit();
    try testing.expect(instance.allocator.ptr == allocator.ptr);
}
` : ""}`;

    const lines: string[] = [];
    lines.push(`[generate_zig] Generated NEW component "${pascalName}" in domain "${domain}"`);
    lines.push(`  Target file: ${filePath}`);
    lines.push(`  Style: ${style}`);
    lines.push("");
    lines.push("  ⚠ Remember to add this component to openscreen_zig_dsl.rb:");
    lines.push(`    component "${pascalName}" do`);
    lines.push(`      domain "${domain}"`);
    lines.push(`      file_path "${filePath}"`);
    lines.push("      # depends_on ...");
    lines.push("      # allocates_with ...");
    lines.push("    end");
    lines.push("");
    lines.push("─────────────────────────────────────────────────────");
    lines.push(code);
    lines.push("─────────────────────────────────────────────────────");

    return lines.join("\n");
}

function generatePlatformImpl(
    comp: DslComponent,
    platform: string,
    state: DslState,
    method?: string
): string {
    const lines: string[] = [];
    const platformTitle = platform.charAt(0).toUpperCase() + platform.slice(1);

    lines.push(`[platform_code] ${platformTitle} implementation for "${comp.name}" (${comp.domain})`);
    lines.push("");

    if (!comp.platformSpecific) {
        lines.push(`  ⚠ "${comp.name}" is not marked as platform-specific in the DSL.`);
        lines.push("  Generating a stub anyway — consider updating the DSL.");
        lines.push("");
    }

    // Platform-specific includes
    const includes = getPlatformIncludes(platform);
    const allocatorSetup = getAllocatorSetup(comp.allocatesWith);

    lines.push("─────────────────────────────────────────────────────");
    lines.push(`// ${platformTitle} implementation of ${comp.name}`);
    lines.push(`// File: ${comp.filePath ?? inferFilePath(comp)}`);
    lines.push("");
    lines.push("const std = @import(\"std\");");
    for (const inc of includes) {
        lines.push(`const ${inc.alias} = @cImport({ @cInclude("${inc.header}"); });`);
    }
    lines.push("");
    lines.push(`pub fn ${method ?? "platformInit"}(allocator: std.mem.Allocator) !void {`);
    lines.push(`    ${allocatorSetup}`);
    lines.push("");

    // Generate platform-specific body
    switch (platform) {
        case "macos":
            lines.push("    // macOS: Use CoreGraphics / AVFoundation / ScreenCaptureKit");
            lines.push("    const pool = NSAutoreleasePool.create();");
            lines.push("    defer pool.release();");
            lines.push("");
            lines.push("    // TODO: Implement macOS-specific logic");
            lines.push("    _ = allocator;");
            lines.push("    @compileError(\"macOS implementation not yet written\");");
            break;
        case "windows":
            lines.push("    // Windows: Use DXGI / WASAPI / Graphics Capture API");
            lines.push("    const hinstance = std.os.windows.kernel32.GetModuleHandleW(null);");
            lines.push("    _ = hinstance;");
            lines.push("");
            lines.push("    // TODO: Implement Windows-specific logic");
            lines.push("    _ = allocator;");
            lines.push("    @compileError(\"Windows implementation not yet written\");");
            break;
        case "linux":
            lines.push("    // Linux: Use X11/RANDR / Wayland / PipeWire");
            lines.push("    const display = c.XOpenDisplay(null) orelse return error.DisplayOpenFailed;");
            lines.push("    defer _ = c.XCloseDisplay(display);");
            lines.push("");
            lines.push("    // TODO: Implement Linux-specific logic");
            lines.push("    _ = allocator;");
            lines.push("    @compileError(\"Linux implementation not yet written\");");
            break;
    }

    lines.push("}");
    lines.push("─────────────────────────────────────────────────────");
    lines.push("");

    // Show cross-compilation context
    if (comp.crossCompilesTo.length > 0 || comp.platforms.length > 0) {
        lines.push("  DSL platform targets for this component:");
        const targets = comp.platforms.length > 0 ? comp.platforms : ["macos", "windows", "linux"];
        for (const target of targets) {
            const marker = target === platform ? " ◄ current" : "";
            lines.push(`    ${target}${marker}`);
        }
        lines.push("");
    }

    // Show related platform components
    const platformComps = getPlatformComponents(platform, state);
    if (platformComps.length > 1) {
        lines.push(`  Other ${platformTitle} components in the architecture:`);
        for (const pc of platformComps.filter((c) => c.name !== comp.name).slice(0, 10)) {
            lines.push(`    ${pc.name} (${pc.domain})`);
        }
    }

    return lines.join("\n");
}

function formatPlatformOverview(comp: DslComponent, state: DslState): string {
    const lines: string[] = [];
    lines.push(`[platform_code] Platform overview for "${comp.name}" (${comp.domain})`);
    lines.push("");

    if (!comp.platformSpecific) {
        lines.push("  This component is NOT marked as platform-specific in the DSL.");
        lines.push("  It may still have platform code, but no cross-compilation targets are declared.");
        lines.push("");
    }

    const platforms = comp.platforms.length > 0 ? comp.platforms : ["macos", "windows", "linux"];
    lines.push("  ── Platform Targets ────────────────────────────────");
    for (const platform of platforms) {
        lines.push(`  ${platform}`);
    }
    lines.push("");

    // Show comptime_generates
    if (comp.comptimeGenerates.length > 0) {
        lines.push("  ── Comptime Generation ─────────────────────────────");
        for (const gen of comp.comptimeGenerates) {
            lines.push(`  ${gen}`);
        }
        lines.push("");
    }

    // Show Zig imports
    if (comp.zigImports.length > 0) {
        lines.push("  ── Zig Imports ─────────────────────────────────────");
        for (const imp of comp.zigImports) {
            lines.push(`  @import("${imp}")`);
        }
        lines.push("");
    }

    // Show DSL file path
    if (comp.filePath) {
        lines.push(`  Source file: ${comp.filePath}`);
    }

    lines.push("");
    lines.push("  Usage: call with {\"component\": \"" + comp.name + "\", \"platform\": \"macos|windows|linux\"}");

    return lines.join("\n");
}

// =============================================================================
// Formatting helpers
// =============================================================================

function formatComponentDetail(comp: DslComponent, state: DslState, verbose: boolean): string {
    const lines: string[] = [];

    lines.push(`  Component: ${comp.name}`);
    lines.push(`  Domain:    ${comp.domain}`);
    lines.push(`  ${comp.description}`);
    lines.push("");

    if (comp.filePath) {
        lines.push(`  File: ${comp.filePath}`);
    }

    // Relationships
    if (comp.dependsOn.length > 0) {
        lines.push(`  depends_on:       [${comp.dependsOn.join(", ")}]`);
    }
    if (comp.editedBy.length > 0) {
        lines.push(`  edited_by:        [${comp.editedBy.join(", ")}]`);
    }
    if (comp.touches.length > 0) {
        lines.push(`  touches:          [${comp.touches.join(", ")}]`);
    }
    if (comp.rendersWith.length > 0) {
        lines.push(`  renders_with:     [${comp.rendersWith.join(", ")}]`);
    }

    // Allocator
    if (comp.allocatesWith) {
        lines.push(`  allocates_with:   ${comp.allocatesWith}`);
    }

    // Platform info
    if (comp.platformSpecific) {
        lines.push(`  platform_specific: true`);
        lines.push(`  platforms:        [${comp.platforms.join(", ")}]`);
    }
    if (comp.crossCompilesTo.length > 0) {
        lines.push(`  cross_compiles_to: [${comp.crossCompilesTo.join(", ")}]`);
    }
    if (comp.comptimeGenerates.length > 0) {
        lines.push(`  comptime_generates: [${comp.comptimeGenerates.join(", ")}]`);
    }

    // Reverse dependencies
    const reverseDeps = state.reverseDependencies.get(comp.name) ?? [];
    if (reverseDeps.length > 0) {
        lines.push(`  depended_on_by:   [${reverseDeps.join(", ")}]`);
    }

    if (verbose) {
        lines.push("");
        lines.push("  ── Verbose Details ─────────────────────────────────");

        if (comp.errorSet.length > 0) {
            lines.push(`  error_set:        {${comp.errorSet.join(", ")}}`);
        }
        if (comp.zigImports.length > 0) {
            lines.push(`  zig_imports:      [${comp.zigImports.map((i) => `"${i}"`).join(", ")}]`);
        }
        if (comp.publicApi.length > 0) {
            lines.push("  public_api:");
            for (const api of comp.publicApi) {
                lines.push(`    - ${api}`);
            }
        }
        if (comp.internalState.length > 0) {
            lines.push("  internal_state:");
            for (const field of comp.internalState) {
                lines.push(`    - ${field}`);
            }
        }
        if (comp.nlpKeywords.length > 0) {
            lines.push(`  nlp_keywords:     [${comp.nlpKeywords.join(", ")}]`);
        }
    }

    return lines.join("\n");
}

function formatDomainDetail(domainName: string, domain: DslDomain, verbose: boolean): string {
    const lines: string[] = [];

    lines.push(`  Domain: ${domainName}`);
    lines.push(`  ${domain.description}`);
    lines.push(`  Components: ${domain.components.size}`);
    lines.push("");

    const componentNames = Array.from(domain.components.keys()).sort();
    for (const name of componentNames) {
        const comp = domain.components.get(name)!;
        if (verbose) {
            const deps = comp.dependsOn.length > 0 ? ` → [${comp.dependsOn.join(", ")}]` : "";
            const platform = comp.platformSpecific ? ` ★` : "";
            lines.push(`    ${name}${deps}${platform}`);
        } else {
            lines.push(`    ${name} — ${truncateDescription(comp.description, 50)}`);
        }
    }

    return lines.join("\n");
}

function formatComponentSummary(comp: DslComponent, relation?: string): string {
    if (relation) {
        const values = getRelationValues(comp, relation);
        if (values.length > 0) {
            return `    ${comp.name} (${comp.domain}) ${relation}: [${values.join(", ")}]`;
        }
        return `    ${comp.name} (${comp.domain}) — no "${relation}" relationship`;
    }
    return `    ${comp.name} (${comp.domain}) — ${truncateDescription(comp.description, 60)}`;
}

function formatToolError(toolName: string, message: string): string {
    return `[${toolName}] Error: ${message}`;
}

function getRelationValues(comp: DslComponent, relation: string): string[] {
    switch (relation) {
        case "depends_on": return comp.dependsOn;
        case "edited_by": return comp.editedBy;
        case "touches": return comp.touches;
        case "renders_with": return comp.rendersWith;
        case "allocates_with": return comp.allocatesWith ? [comp.allocatesWith] : [];
        case "comptime_generates": return comp.comptimeGenerates;
        case "cross_compiles_to": return comp.crossCompilesTo;
        default: return [];
    }
}

function truncateDescription(desc: string, maxLen: number): string {
    return desc.length > maxLen ? desc.slice(0, maxLen - 1) + "…" : desc;
}

// =============================================================================
// Naming & path helpers
// =============================================================================

function toPascalCase(s: string): string {
    return s.replace(/(?:^|[_\s])(.)/g, (_, c: string) => c.toUpperCase()).replace(/[_\s]/g, "");
}

function toSnakeCase(s: string): string {
    return s.replace(/([A-Z])/g, "_$1").toLowerCase().replace(/^_/, "");
}

function inferFilePath(comp: Partial<DslComponent>): string {
    const domain = (comp.domain ?? "unknown").toLowerCase().replace(/\s+/g, "_");
    const name = toSnakeCase(comp.name ?? "unknown");
    return `src/${domain}/${name}.zig`;
}

function inferImportAlias(importPath: string): string {
    const base = importPath.split("/").pop() ?? importPath;
    return base.replace(/\.[a-z]+$/, "").replace(/[-.]/g, "_");
}

function getAllocatorComment(allocator: string | null): string {
    if (!allocator) return "Uses passed-in std.mem.Allocator";
    const comments: Record<string, string> = {
        general_purpose_allocator: "std.heap.GeneralPurposeAllocator — general use, leak detection",
        arena_allocator: "std.heap.ArenaAllocator — batch operations, frame processing",
        page_allocator: "std.heap.page_allocator — large allocations, system-level",
        fixed_buffer_allocator: "std.heap.FixedBufferAllocator — embedded, no-heap scenarios",
    };
    return comments[allocator] ?? `Custom allocator: ${allocator}`;
}

function getAllocatorSetup(allocator: string | null): string {
    if (!allocator) return "_ = allocator;";
    switch (allocator) {
        case "arena_allocator":
            return "var arena = std.heap.ArenaAllocator.init(allocator);\ndefer arena.deinit();\nconst arena_alloc = arena.allocator();";
        case "general_purpose_allocator":
            return "var gpa = std.heap.GeneralPurposeAllocator(.{}){};\ndefer _ = gpa.deinit();\nconst gpa_alloc = gpa.allocator();";
        case "page_allocator":
            return "const page_alloc = std.heap.page_allocator;";
        case "fixed_buffer_allocator":
            return "var buf: [4096]u8 = undefined;\nvar fba = std.heap.FixedBufferAllocator.init(&buf);";
        default:
            return "_ = allocator;";
    }
}

function getPlatformIncludes(platform: string): Array<{ alias: string; header: string }> {
    switch (platform) {
        case "macos":
            return [
                { alias: "c", header: "CoreGraphics/CoreGraphics.h" },
                { alias: "objc", header: "objc/runtime.h" },
            ];
        case "windows":
            return [
                { alias: "win32", header: "windows.h" },
            ];
        case "linux":
            return [
                { alias: "c", header: "X11/Xlib.h" },
                { alias: "xrandr", header: "X11/extensions/Xrandr.h" },
            ];
        default:
            return [];
    }
}

// =============================================================================
// Tool definitions
// =============================================================================

const TOOLS: ToolRegistration[] = [
    {
        name: "dsl_query",
        description:
            "Query the OpenScreen-Zig DSL architecture. Supports component names, domain names, " +
            "natural language queries, and relation filtering. Returns component details, " +
            "dependency information, and architecture context.",
        parameters: [
            {
                name: "query",
                type: "string",
                description: "Component name, domain name, or natural language query",
                required: true,
            },
            {
                name: "relation",
                type: "string",
                description: "Filter by relationship type",
                required: false,
                enum: [
                    "depends_on",
                    "edited_by",
                    "touches",
                    "renders_with",
                    "ui_behavior",
                    "allocates_with",
                    "comptime_generates",
                    "cross_compiles_to",
                ],
            },
            {
                name: "domain",
                type: "string",
                description: "Filter by domain name (e.g., 'CapturePipeline', 'AudioPipeline')",
                required: false,
            },
            {
                name: "verbose",
                type: "boolean",
                description: "Include full details: error sets, zig imports, public API, internal state",
                required: false,
            },
        ],
        handler: handleDslQuery,
    },
    {
        name: "trace_dependency",
        description:
            "Trace dependency chains through the DSL architecture graph. " +
            "Forward traces show what a component needs. Reverse traces show what depends on a component. " +
            "Includes cross-domain dependency highlighting and impact analysis.",
        parameters: [
            {
                name: "component",
                type: "string",
                description: "Component name to start the trace from",
                required: true,
            },
            {
                name: "direction",
                type: "string",
                description: "Trace direction: 'forward' (what this needs) or 'reverse' (what needs this)",
                required: false,
                enum: ["forward", "reverse"],
            },
            {
                name: "max_depth",
                type: "number",
                description: "Maximum trace depth (default: 5)",
                required: false,
            },
            {
                name: "relation",
                type: "string",
                description: "Filter to specific relationship type",
                required: false,
            },
        ],
        handler: handleTraceDependency,
    },
    {
        name: "generate_zig",
        description:
            "Generate Zig code skeletons from DSL component definitions. " +
            "For existing components, generates struct, error set, public API, and allocator setup " +
            "from the DSL. For new components, generates a boilerplate skeleton. " +
            "Always follows Zig conventions: explicit allocators, error unions, comptime switches.",
        parameters: [
            {
                name: "component",
                type: "string",
                description: "Component name to generate code for",
                required: true,
            },
            {
                name: "domain",
                type: "string",
                description: "Domain name (required for new components)",
                required: false,
            },
            {
                name: "include_tests",
                type: "boolean",
                description: "Include Zig test blocks (default: true)",
                required: false,
            },
            {
                name: "include_platform_switch",
                type: "boolean",
                description: "Include comptime platform switch for platform-specific components",
                required: false,
            },
            {
                name: "style",
                type: "string",
                description: "Code generation style (default: 'struct')",
                required: false,
            },
        ],
        handler: handleGenerateZig,
    },
    {
        name: "platform_code",
        description:
            "Generate platform-specific Zig implementations for cross-compilation targets. " +
            "Supports macOS (CoreGraphics, AVFoundation), Windows (DXGI, WASAPI), " +
            "and Linux (X11, Wayland, PipeWire). Shows platform overview if no platform specified.",
        parameters: [
            {
                name: "component",
                type: "string",
                description: "Component name to generate platform code for",
                required: true,
            },
            {
                name: "platform",
                type: "string",
                description: "Target platform",
                required: false,
                enum: ["macos", "windows", "linux"],
            },
            {
                name: "method",
                type: "string",
                description: "Specific method to generate platform implementation for",
                required: false,
            },
        ],
        handler: handlePlatformCode,
    },
];

// =============================================================================
// Registration
// =============================================================================

/**
 * Register all custom LLM-callable tools with the Pi runtime.
 *
 * Uses `pi.registerTool()` for each tool defined in TOOLS.
 * Falls back gracefully if the Pi API doesn't support tool registration.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function registerTools(pi: any, ctx: ToolContext): void {
    if (typeof pi.registerTool !== "function") {
        console.warn("[claude-code-bridge] pi.registerTool not available — skipping tool registration");
        return;
    }

    for (const tool of TOOLS) {
        // Build parameter schema for Pi
        const paramSchema: Record<string, unknown> = {};
        const required: string[] = [];

        for (const param of tool.parameters) {
            paramSchema[param.name] = {
                type: param.type,
                description: param.description,
                ...(param.enum ? { enum: param.enum } : {}),
            };
            if (param.required) {
                required.push(param.name);
            }
        }

        // Register the tool with a wrapper that handles receipts and error tracking
        pi.registerTool(
            tool.name,
            tool.description,
            {
                type: "object",
                properties: paramSchema,
                required,
            },
            async (params: Record<string, unknown>) => {
                // Start receipt tracking
                const receiptId = ctx.beginToolCall(tool.name, params);

                if (receiptId === "BLOCKED") {
                    return `[${tool.name}] Blocked by permission gate.`;
                }

                try {
                    ctx.incrementTurn();
                    const result = await tool.handler(params, ctx);
                    ctx.endToolCall(receiptId, result.slice(0, 200), true);
                    return result;
                } catch (err) {
                    const message = err instanceof Error ? err.message : String(err);
                    ctx.endToolCall(receiptId, message, false);
                    console.error(`[claude-code-bridge] Tool ${tool.name} error:`, err);
                    return formatToolError(tool.name, `Execution failed: ${message}`);
                }
            }
        );

        console.log(
            `[claude-code-bridge] Registered tool: ${tool.name} ` +
            `(${tool.parameters.length} params, ${tool.parameters.filter((p) => p.required).length} required)`
        );
    }
}
