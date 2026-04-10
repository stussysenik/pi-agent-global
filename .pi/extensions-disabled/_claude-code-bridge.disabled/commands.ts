/**
 * commands.ts — Custom slash commands for the claude-code-bridge extension.
 *
 * Registers /cost, /receipts, /session, /dsl, /arch, /impact, and /permissions
 * with the Pi runtime so the user can invoke them during a session.
 */
import type {
    BridgeConfig,
    BridgeEvent,
    CommandResult,
    CostReport,
    DslState,
    SessionMeta,
} from "./types";
import { CostTracker } from "./cost-tracker";
import { ReceiptLog } from "./receipt-log";
import { PermissionGate } from "./permissions";

// =============================================================================
// Context passed from index.ts
// =============================================================================

export interface CommandContext {
    config: BridgeConfig;
    sessionMeta: SessionMeta;
    dslState: () => DslState | null;
    costTracker: CostTracker;
    receiptLog: ReceiptLog;
    permissionGate: PermissionGate;
    loadDsl: () => Promise<void>;
    updateSessionActivity: () => void;
}

// =============================================================================
// Command handler type
// =============================================================================

type CommandHandler = (args: string, ctx: CommandContext) => CommandResult | Promise<CommandResult>;

interface CommandRegistration {
    name: string;
    description: string;
    usage?: string;
    handler: CommandHandler;
}

// =============================================================================
// /cost — Show cost breakdown
// =============================================================================

function handleCost(_args: string, ctx: CommandContext): CommandResult {
    if (!ctx.config.enableCostTracking) {
        return {
            output: ["Cost tracking is disabled in the extension configuration."],
            success: false,
            error: "cost_tracking_disabled",
        };
    }

    const report: CostReport = ctx.costTracker.getReport();
    const lines: string[] = [];

    lines.push("╔═══════════════════════════════════════════════════════╗");
    lines.push("║               Session Cost Breakdown                  ║");
    lines.push("╚═══════════════════════════════════════════════════════╝");
    lines.push("");

    // Totals
    const totalCost = CostTracker.formatCost(report.totalCostUsd);
    const totalTokens = CostTracker.formatTokens(report.totalTokens);
    lines.push(`  Total cost:     ${totalCost}`);
    lines.push(`  Total tokens:   ${totalTokens}`);
    lines.push(`  Total turns:    ${report.turns.length}`);
    lines.push("");

    // By provider
    if (Object.keys(report.byProvider).length > 0) {
        lines.push("  ── By Provider ──────────────────────────────────────");
        for (const [provider, cost] of Object.entries(report.byProvider)) {
            lines.push(`  ${provider.padEnd(16)} ${CostTracker.formatCost(cost)}`);
        }
        lines.push("");
    }

    // By model
    if (Object.keys(report.byModel).length > 0) {
        lines.push("  ── By Model ────────────────────────────────────────");
        for (const [model, cost] of Object.entries(report.byModel)) {
            lines.push(`  ${model.padEnd(32)} ${CostTracker.formatCost(cost)}`);
        }
        lines.push("");
    }

    // Most expensive turn
    if (report.mostExpensiveTurn) {
        const met = report.mostExpensiveTurn;
        lines.push("  ── Most Expensive Turn ─────────────────────────────");
        lines.push(`  Turn #${met.turnIndex}  ${CostTracker.formatCost(met.totalCostUsd)}`);
        lines.push(`  Model: ${met.model}  Provider: ${met.provider}`);
        lines.push(`  Input: ${met.tokens.inputTokens.toLocaleString()}  Output: ${met.tokens.outputTokens.toLocaleString()}`);
        if (met.tokens.cacheReadTokens > 0) {
            lines.push(`  Cache read: ${met.tokens.cacheReadTokens.toLocaleString()}  Cache write: ${met.tokens.cacheWriteTokens.toLocaleString()}`);
        }
        lines.push("");
    }

    // Average per turn
    const avgCost = ctx.costTracker.getAverageCostPerTurn();
    const avgTokens = ctx.costTracker.getAverageTokensPerTurn();
    lines.push("  ── Averages ───────────────────────────────────────");
    lines.push(`  Cost per turn:    ${CostTracker.formatCost(avgCost)}`);
    lines.push(`  Tokens per turn:  ${CostTracker.formatTokens(avgTokens)}`);
    lines.push("");

    // Recent turns
    const recentTurns = report.turns.slice(-5);
    if (recentTurns.length > 0) {
        lines.push("  ── Last 5 Turns ───────────────────────────────────");
        lines.push("  #    Cost         Input     Output    Model");
        lines.push("  ──── ──────────── ───────── ───────── ────────────");
        for (const turn of recentTurns) {
            const idx = String(turn.turnIndex).padStart(3);
            const cost = CostTracker.formatCost(turn.totalCostUsd).padStart(12);
            const input = String(turn.tokens.inputTokens).padStart(8);
            const output = String(turn.tokens.outputTokens).padStart(8);
            const model = turn.model.length > 14 ? turn.model.slice(0, 13) + "…" : turn.model;
            lines.push(`  ${idx} ${cost} ${input} ${output} ${model}`);
        }
        lines.push("");
    }

    return { output: lines, success: true, error: null };
}

// =============================================================================
// /receipts — Show recent tool execution receipts
// =============================================================================

function handleReceipts(args: string, ctx: CommandContext): CommandResult {
    if (!ctx.config.enableReceipts) {
        return {
            output: ["Receipt tracking is disabled in the extension configuration."],
            success: false,
            error: "receipts_disabled",
        };
    }

    const count = parseInt(args.trim(), 10) || 10;
    const summary = ctx.receiptLog.getSummary();
    const lines: string[] = [];

    lines.push("╔═══════════════════════════════════════════════════════╗");
    lines.push("║            Tool Execution Receipts                    ║");
    lines.push("╚═══════════════════════════════════════════════════════╝");
    lines.push("");

    // Summary stats
    lines.push(`  Total receipts:  ${summary.total}`);
    lines.push(`  In memory:       ${ctx.receiptLog.getInMemoryCount()}`);
    lines.push(`  Active now:      ${ctx.receiptLog.getActiveCount()}`);
    lines.push("");

    // By status
    lines.push("  ── By Status ───────────────────────────────────────");
    for (const [status, count] of Object.entries(summary.byStatus)) {
        if (count > 0) {
            lines.push(`  ${status.padEnd(12)} ${count}`);
        }
    }
    lines.push("");

    // By tool
    const toolEntries = Object.entries(summary.byTool).sort((a, b) => b[1] - a[1]);
    if (toolEntries.length > 0) {
        lines.push("  ── By Tool ────────────────────────────────────────");
        for (const [tool, cnt] of toolEntries) {
            lines.push(`  ${tool.padEnd(20)} ${cnt}`);
        }
        lines.push("");
    }

    // Timing stats
    lines.push(`  Avg duration:   ${summary.avgDurationMs.toFixed(0)}ms`);
    lines.push(`  Total duration: ${(summary.totalDurationMs / 1000).toFixed(1)}s`);
    lines.push("");

    // Recent receipts table
    const recent = ctx.receiptLog.getRecent(count);
    if (recent.length > 0) {
        lines.push(`  ── Last ${Math.min(count, recent.length)} Receipts ──────────────────────────────`);
        lines.push("  Time       Tool               Status   Duration  Output");
        lines.push("  ────────── ────────────────── ──────── ───────── ──────────");
        for (const receipt of recent) {
            const time = receipt.startedAt.slice(11, 19);
            const tool = receipt.toolName.length > 18
                ? receipt.toolName.slice(0, 17) + "…"
                : receipt.toolName.padEnd(18);
            const statusIcon = receipt.status === "success" ? "✓"
                : receipt.status === "error" ? "✗"
                : receipt.status === "blocked" ? "⊘"
                : receipt.status === "timeout" ? "⏱"
                : "·";
            const status = `${statusIcon} ${receipt.status}`.padEnd(8);
            const duration = receipt.durationMs != null
                ? `${receipt.durationMs.toFixed(0)}ms`.padStart(8)
                : "    —".padStart(8);
            const output = receipt.outputSummary.length > 20
                ? receipt.outputSummary.slice(0, 19) + "…"
                : receipt.outputSummary;

            lines.push(`  ${time} ${tool} ${status} ${duration} ${output}`);
        }
        lines.push("");
    }

    // Blocked receipts
    const blocked = ctx.receiptLog.getBlocked();
    if (blocked.length > 0) {
        lines.push(`  ── Blocked (${blocked.length}) ─────────────────────────────────────`);
        for (const receipt of blocked.slice(-5)) {
            const time = receipt.startedAt.slice(11, 19);
            const reason = receipt.blockReason ?? "unknown";
            lines.push(`  ${time} ${receipt.toolName.padEnd(18)} ${reason}`);
        }
        lines.push("");
    }

    return { output: lines, success: true, error: null };
}

// =============================================================================
// /session — Show session metadata
// =============================================================================

function handleSession(_args: string, ctx: CommandContext): CommandResult {
    const meta = ctx.sessionMeta;
    const lines: string[] = [];
    const uptime = Date.now() - new Date(meta.startedAt).getTime();
    const uptimeStr = formatUptime(uptime);

    lines.push("╔═══════════════════════════════════════════════════════╗");
    lines.push("║               Session Information                    ║");
    lines.push("╚═══════════════════════════════════════════════════════╝");
    lines.push("");
    lines.push(`  Session ID:     ${meta.id}`);
    lines.push(`  Started:        ${meta.startedAt}`);
    lines.push(`  Uptime:         ${uptimeStr}`);
    lines.push(`  Last activity:  ${meta.lastActivityAt}`);
    lines.push(`  Run state:      ${meta.runState}`);
    lines.push("");

    lines.push("  ── Activity ────────────────────────────────────────");
    lines.push(`  User turns:     ${meta.turnCount}`);
    lines.push(`  Tool calls:     ${meta.toolCallCount}`);
    lines.push(`  Receipts:       ${meta.receiptCount}`);
    lines.push(`  Compactions:    ${meta.compactionCount}`);
    lines.push("");

    lines.push("  ── Provider ────────────────────────────────────────");
    lines.push(`  Active:         ${meta.activeProvider}`);
    lines.push(`  Model:          ${meta.activeModel}`);
    lines.push("");

    lines.push("  ── Cost ────────────────────────────────────────────");
    lines.push(`  Total cost:     $${meta.totalCostUsd.toFixed(4)}`);
    lines.push(`  Input tokens:   ${meta.totalTokens.inputTokens.toLocaleString()}`);
    lines.push(`  Output tokens:  ${meta.totalTokens.outputTokens.toLocaleString()}`);
    if (meta.totalTokens.cacheReadTokens > 0) {
        lines.push(`  Cache read:     ${meta.totalTokens.cacheReadTokens.toLocaleString()}`);
    }
    if (meta.totalTokens.cacheWriteTokens > 0) {
        lines.push(`  Cache write:    ${meta.totalTokens.cacheWriteTokens.toLocaleString()}`);
    }
    if (meta.totalTokens.reasoningTokens > 0) {
        lines.push(`  Reasoning:      ${meta.totalTokens.reasoningTokens.toLocaleString()}`);
    }
    lines.push("");

    // DSL context
    const state = ctx.dslState();
    if (state) {
        lines.push("  ── DSL ─────────────────────────────────────────────");
        lines.push(`  Source:         ${state.sourceFile}`);
        lines.push(`  Parsed:         ${state.parseSuccess ? "✓ success" : `✗ ${state.parseError ?? "failed"}`}`);
        lines.push(`  Domains:        ${state.domains.size}`);
        lines.push(`  Components:     ${state.components.size}`);
        lines.push(`  Last parsed:    ${state.parsedAt}`);
    }

    // Active domains
    if (meta.activeDomains.length > 0) {
        lines.push("");
        lines.push("  ── Active Domains ──────────────────────────────────");
        for (const domain of meta.activeDomains) {
            const domainObj = state?.domains.get(domain);
            const compCount = domainObj ? domainObj.components.size : "?";
            lines.push(`  ${domain.padEnd(22)} ${compCount} components`);
        }
    }

    // Shutdown info
    if (meta.shutdownAt) {
        lines.push("");
        lines.push(`  ── Shutdown ────────────────────────────────────────`);
        lines.push(`  Shutdown at:    ${meta.shutdownAt}`);
    }

    lines.push("");
    return { output: lines, success: true, error: null };
}

// =============================================================================
// /dsl — Reload and show DSL summary
// =============================================================================

async function handleDsl(_args: string, ctx: CommandContext): Promise<CommandResult> {
    const lines: string[] = [];

    lines.push("╔═══════════════════════════════════════════════════════╗");
    lines.push("║              DSL Architecture Summary                 ║");
    lines.push("╚═══════════════════════════════════════════════════════╝");
    lines.push("");

    // Reload
    lines.push(`  Reloading DSL from ${ctx.config.dslFilePath}...`);
    await ctx.loadDsl();
    ctx.updateSessionActivity();

    const state = ctx.dslState();
    if (!state) {
        lines.push("  ✗ Failed to load DSL — no state available.");
        return { output: lines, success: false, error: "dsl_no_state" };
    }

    if (!state.parseSuccess) {
        lines.push(`  ✗ Parse error: ${state.parseError}`);
        return { output: lines, success: false, error: state.parseError ?? "parse_failed" };
    }

    lines.push(`  ✓ Parsed successfully at ${state.parsedAt}`);
    lines.push("");

    // Domain overview
    lines.push("  ── Domains ─────────────────────────────────────────");
    const domainNames = Array.from(state.domains.keys()).sort();
    for (const name of domainNames) {
        const domain = state.domains.get(name)!;
        const compCount = domain.components.size;
        const desc = domain.description.length > 40
            ? domain.description.slice(0, 39) + "…"
            : domain.description;
        lines.push(`  ${name.padEnd(22)} ${String(compCount).padStart(2)} components  ${desc}`);
    }
    lines.push("");

    // Totals
    lines.push(`  Total: ${state.domains.size} domains, ${state.components.size} components`);
    lines.push("");

    // Components with platform-specific code
    let platformCount = 0;
    state.components.forEach((comp) => {
        if (comp.platformSpecific) platformCount++;
    });
    lines.push(`  Platform-specific: ${platformCount} components`);
    lines.push("");

    // Allocator usage
    const allocatorUsage = new Map<string, number>();
    state.components.forEach((comp) => {
        if (comp.allocatesWith) {
            allocatorUsage.set(
                comp.allocatesWith,
                (allocatorUsage.get(comp.allocatesWith) ?? 0) + 1
            );
        }
    });
    if (allocatorUsage.size > 0) {
        lines.push("  ── Allocator Usage ─────────────────────────────────");
        for (const [allocator, count] of allocatorUsage.entries()) {
            lines.push(`  ${allocator.padEnd(32)} ${count}`);
        }
        lines.push("");
    }

    // Dependency graph stats
    const totalDeps = state.dependencyGraph.size;
    let totalEdges = 0;
    state.dependencyGraph.forEach((deps) => {
        totalEdges += deps.length;
    });
    lines.push("  ── Dependency Graph ────────────────────────────────");
    lines.push(`  Nodes: ${totalDeps}  Edges: ${totalEdges}`);
    lines.push("");

    return { output: lines, success: true, error: null };
}

// =============================================================================
// /arch — Show full architecture analysis
// =============================================================================

function handleArch(_args: string, ctx: CommandContext): CommandResult {
    const state = ctx.dslState();
    const lines: string[] = [];

    lines.push("╔═══════════════════════════════════════════════════════╗");
    lines.push("║           Full Architecture Analysis                  ║");
    lines.push("╚═══════════════════════════════════════════════════════╝");
    lines.push("");

    if (!state || !state.parseSuccess) {
        lines.push("  ✗ DSL not loaded or parse failed.");
        lines.push("  Run /dsl first to load the architecture.");
        return { output: lines, success: false, error: "dsl_not_loaded" };
    }

    // Domain-by-domain breakdown
    const domainNames = Array.from(state.domains.keys()).sort();
    for (const domainName of domainNames) {
        const domain = state.domains.get(domainName)!;
        lines.push(`  ┌─ ${domainName} ─────────────────────────────────────`);
        lines.push(`  │ ${domain.description}`);
        lines.push(`  │ Components: ${domain.components.size}`);
        lines.push("  │");

        const componentNames = Array.from(domain.components.keys()).sort();
        for (const compName of componentNames) {
            const comp = domain.components.get(compName)!;
            const deps = comp.dependsOn.length > 0
                ? ` → depends: [${comp.dependsOn.join(", ")}]`
                : "";
            const platform = comp.platformSpecific
                ? ` [${comp.platforms.join(",")}]`
                : "";
            const allocator = comp.allocatesWith
                ? ` alloc:${comp.allocatesWith}`
                : "";

            lines.push(`  │   ${compName}${deps}${platform}${allocator}`);

            // Show public API if any
            if (comp.publicApi.length > 0) {
                const apis = comp.publicApi.slice(0, 3).join(", ");
                const more = comp.publicApi.length > 3 ? ` (+${comp.publicApi.length - 3})` : "";
                lines.push(`  │     API: ${apis}${more}`);
            }

            // Show file path
            if (comp.filePath) {
                lines.push(`  │     → ${comp.filePath}`);
            }
        }

        lines.push("  └───────────────────────────────────────────────────");
        lines.push("");
    }

    // Cross-domain dependencies
    lines.push("  ── Cross-Domain Dependencies ────────────────────────");
    const crossDomain: Array<{ from: string; to: string; fromDomain: string; toDomain: string }> = [];
    state.components.forEach((comp) => {
        for (const dep of comp.dependsOn) {
            const depComp = state.components.get(dep);
            if (depComp && depComp.domain !== comp.domain) {
                crossDomain.push({
                    from: comp.name,
                    to: dep,
                    fromDomain: comp.domain,
                    toDomain: depComp.domain,
                });
            }
        }
    });

    if (crossDomain.length > 0) {
        for (const edge of crossDomain) {
            lines.push(`  ${edge.from} (${edge.fromDomain}) → ${edge.to} (${edge.toDomain})`);
        }
    } else {
        lines.push("  No cross-domain dependencies found.");
    }
    lines.push("");

    // Circular dependency check
    lines.push("  ── Circular Dependency Check ───────────────────────");
    const cycles = detectCycles(state);
    if (cycles.length > 0) {
        lines.push(`  ⚠ Found ${cycles.length} circular dependency(ies):`);
        for (const cycle of cycles) {
            lines.push(`    ${cycle.join(" → ")} → ${cycle[0]}`);
        }
    } else {
        lines.push("  ✓ No circular dependencies detected.");
    }
    lines.push("");

    // Orphan components (no dependencies and no dependents)
    lines.push("  ── Orphan Components (no deps, no dependents) ──────");
    const orphans: string[] = [];
    state.components.forEach((comp) => {
        const hasDeps = comp.dependsOn.length > 0;
        const hasDependents = state.reverseDependencies.has(comp.name) &&
            (state.reverseDependencies.get(comp.name)?.length ?? 0) > 0;
        if (!hasDeps && !hasDependents) {
            orphans.push(`${comp.name} (${comp.domain})`);
        }
    });
    if (orphans.length > 0) {
        for (const orphan of orphans) {
            lines.push(`  ${orphan}`);
        }
    } else {
        lines.push("  No orphans — all components are connected.");
    }
    lines.push("");

    // Most depended-upon
    lines.push("  ── Most Depended-Upon ──────────────────────────────");
    const depCount: Array<{ name: string; count: number }> = [];
    state.reverseDependencies.forEach((dependents, name) => {
        depCount.push({ name, count: dependents.length });
    });
    depCount.sort((a, b) => b.count - a.count);
    for (const entry of depCount.slice(0, 10)) {
        lines.push(`  ${entry.name.padEnd(24)} depended on by ${entry.count}`);
    }
    lines.push("");

    return { output: lines, success: true, error: null };
}

// =============================================================================
// /impact — Show impact analysis for a component
// =============================================================================

function handleImpact(args: string, ctx: CommandContext): CommandResult {
    const componentName = args.trim();
    const lines: string[] = [];

    lines.push("╔═══════════════════════════════════════════════════════╗");
    lines.push("║             Impact Analysis                          ║");
    lines.push("╚═══════════════════════════════════════════════════════╝");
    lines.push("");

    if (!componentName) {
        lines.push("  Usage: /impact <component-name>");
        lines.push("");
        lines.push("  Example: /impact ScreenCapture");
        return { output: lines, success: false, error: "missing_component_name" };
    }

    const state = ctx.dslState();
    if (!state || !state.parseSuccess) {
        lines.push("  ✗ DSL not loaded. Run /dsl first.");
        return { output: lines, success: false, error: "dsl_not_loaded" };
    }

    // Resolve component name (fuzzy matching)
    const resolved = resolveComponentName(componentName, state);
    if (!resolved) {
        lines.push(`  ✗ Component "${componentName}" not found.`);
        lines.push("");
        lines.push("  Did you mean one of these?");
        const suggestions = Array.from(state.components.keys())
            .filter((n) =>
                n.toLowerCase().includes(componentName.toLowerCase()) ||
                componentName.toLowerCase().includes(n.toLowerCase())
            )
            .slice(0, 5);
        if (suggestions.length > 0) {
            for (const s of suggestions) {
                const comp = state.components.get(s)!;
                lines.push(`    ${s} (${comp.domain})`);
            }
        } else {
            lines.push("    (no suggestions — try /dsl to see all components)");
        }
        return { output: lines, success: false, error: "component_not_found" };
    }

    // Run impact analysis
    const impact = analyzeImpact(resolved, state);
    const component = state.components.get(resolved);

    lines.push(`  Component: ${resolved}`);
    if (component) {
        lines.push(`  Domain:    ${component.domain}`);
        lines.push(`  ${component.description}`);
        if (component.filePath) {
            lines.push(`  File:      ${component.filePath}`);
        }
    }
    lines.push("");

    // Direct dependencies
    if (component && component.dependsOn.length > 0) {
        lines.push("  ── Direct Dependencies (what this needs) ───────────");
        for (const dep of component.dependsOn) {
            const depComp = state.components.get(dep);
            const domain = depComp ? ` (${depComp.domain})` : "";
            lines.push(`  → ${dep}${domain}`);
        }
        lines.push("");
    }

    // Direct impact
    if (impact.directlyImpacted.length > 0) {
        lines.push("  ── Direct Impact (what depends on this) ────────────");
        for (const name of impact.directlyImpacted) {
            const comp = state.components.get(name);
            const domain = comp ? ` (${comp.domain})` : "";
            lines.push(`  ← ${name}${domain}`);
        }
        lines.push("");
    }

    // Touches
    if (component && component.touches.length > 0) {
        lines.push("  ── Touches (side-effect coupling) ──────────────────");
        for (const touched of component.touches) {
            const tComp = state.components.get(touched);
            const domain = tComp ? ` (${tComp.domain})` : "";
            lines.push(`  ↔ ${touched}${domain}`);
        }
        lines.push("");
    }

    // Second-order impact
    if (impact.secondOrderImpact.length > 0) {
        lines.push("  ── Second-Order Impact ─────────────────────────────");
        for (const name of impact.secondOrderImpact) {
            const comp = state.components.get(name);
            const domain = comp ? ` (${comp.domain})` : "";
            lines.push(`  ↚ ${name}${domain}`);
        }
        lines.push("");
    }

    // Blast radius
    lines.push("  ── Summary ─────────────────────────────────────────");
    lines.push(`  Total blast radius: ${impact.totalBlastRadius} components`);
    lines.push(`    Direct:     ${impact.directlyImpacted.length}`);
    lines.push(`    2nd-order:  ${impact.secondOrderImpact.length}`);
    lines.push("");

    // File paths affected
    const affectedPaths: string[] = [];
    for (const name of [resolved, ...impact.directlyImpacted, ...impact.secondOrderImpact]) {
        const comp = state.components.get(name);
        if (comp && comp.filePath && !affectedPaths.includes(comp.filePath)) {
            affectedPaths.push(comp.filePath);
        }
    }
    if (affectedPaths.length > 0) {
        lines.push("  ── Files to Update ─────────────────────────────────");
        for (const path of affectedPaths) {
            lines.push(`  ${path}`);
        }
        lines.push("");
    }

    return { output: lines, success: true, error: null };
}

// =============================================================================
// /permissions — Show permission gate status
// =============================================================================

function handlePermissions(_args: string, ctx: CommandContext): CommandResult {
    if (!ctx.config.enablePermissionGate) {
        return {
            output: ["Permission gate is disabled in the extension configuration."],
            success: false,
            error: "permissions_disabled",
        };
    }

    const lines: string[] = [];
    lines.push("╔═══════════════════════════════════════════════════════╗");
    lines.push("║            Permission Gate Status                    ║");
    lines.push("╚═══════════════════════════════════════════════════════╝");
    lines.push("");

    // Full report from the permission gate
    const report = ctx.permissionGate.formatReport();
    for (const line of report.split("\n")) {
        lines.push(`  ${line}`);
    }

    return { output: lines, success: true, error: null };
}

// =============================================================================
// Helper utilities
// =============================================================================

/** Resolve a component name using the DSL parser's fuzzy matching */
function resolveComponentName(name: string, state: DslState): string | null {
    // Exact match first
    if (state.components.has(name)) return name;

    // Case-insensitive match
    const lower = name.toLowerCase();
    for (const key of state.components.keys()) {
        if (key.toLowerCase() === lower) return key;
    }

    // Snake case match (e.g., "screen_capture" → "ScreenCapture")
    const snakeToPascal = lower
        .split("_")
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join("");
    if (state.components.has(snakeToPascal)) return snakeToPascal;

    // PascalCase to snake_case match
    const pascalToSnake = name.replace(/([A-Z])/g, "_$1").toLowerCase().replace(/^_/, "");
    if (state.components.has(pascalToSnake)) return pascalToSnake;

    // Substring match
    for (const key of state.components.keys()) {
        if (key.toLowerCase().includes(lower) || lower.includes(key.toLowerCase())) {
            return key;
        }
    }

    return null;
}

/** Run impact analysis on a component */
function analyzeImpact(componentName: string, state: DslState) {
    const directlyImpacted: string[] = [];
    const secondOrder: string[] = [];

    // Direct dependents
    const dependents = state.reverseDependencies.get(componentName) ?? [];
    for (const dep of dependents) {
        if (dep !== componentName && !directlyImpacted.includes(dep)) {
            directlyImpacted.push(dep);
        }
    }

    // Second-order dependents
    for (const direct of directlyImpacted) {
        const transitive = state.reverseDependencies.get(direct) ?? [];
        for (const dep of transitive) {
            if (dep !== componentName && !directlyImpacted.includes(dep) && !secondOrder.includes(dep)) {
                secondOrder.push(dep);
            }
        }
    }

    // Also include components that "touch" or are "touched by"
    const component = state.components.get(componentName);
    if (component) {
        for (const touched of component.touches) {
            if (touched !== componentName && !directlyImpacted.includes(touched) && !secondOrder.includes(touched)) {
                directlyImpacted.push(touched);
            }
        }
    }

    const allImpacted = [componentName, ...directlyImpacted, ...secondOrder];
    return {
        changed: [componentName],
        directlyImpacted,
        secondOrderImpact: secondOrder,
        totalBlastRadius: allImpacted.length,
    };
}

/** Detect circular dependencies via DFS */
function detectCycles(state: DslState): string[][] {
    const cycles: string[][] = [];
    const visited = new Set<string>();
    const inStack = new Set<string>();
    const stack: string[] = [];

    function dfs(node: string) {
        if (inStack.has(node)) {
            // Found a cycle — extract it
            const cycleStart = stack.indexOf(node);
            if (cycleStart >= 0) {
                cycles.push(stack.slice(cycleStart));
            }
            return;
        }
        if (visited.has(node)) return;

        visited.add(node);
        inStack.add(node);
        stack.push(node);

        const deps = state.dependencyGraph.get(node) ?? [];
        for (const dep of deps) {
            dfs(dep);
        }

        stack.pop();
        inStack.delete(node);
    }

    for (const name of state.components.keys()) {
        if (!visited.has(name)) {
            dfs(name);
        }
    }

    return cycles;
}

/** Format uptime in human-readable form */
function formatUptime(ms: number): string {
    const seconds = Math.floor(ms / 1000);
    const minutes = Math.floor(seconds / 60);
    const hours = Math.floor(minutes / 60);

    if (hours > 0) {
        return `${hours}h ${minutes % 60}m ${seconds % 60}s`;
    }
    if (minutes > 0) {
        return `${minutes}m ${seconds % 60}s`;
    }
    return `${seconds}s`;
}

// =============================================================================
// Registration
// =============================================================================

const COMMANDS: CommandRegistration[] = [
    {
        name: "cost",
        description: "Show cost breakdown for this session",
        handler: handleCost,
    },
    {
        name: "receipts",
        description: "Show recent tool execution receipts",
        usage: "[count]",
        handler: handleReceipts,
    },
    {
        name: "session",
        description: "Show session metadata and statistics",
        handler: handleSession,
    },
    {
        name: "dsl",
        description: "Reload and show DSL architecture summary",
        handler: handleDsl,
    },
    {
        name: "arch",
        description: "Show full architecture analysis with cross-domain deps",
        handler: handleArch,
    },
    {
        name: "impact",
        description: "Show impact analysis for a component",
        usage: "<component-name>",
        handler: handleImpact,
    },
    {
        name: "permissions",
        description: "Show permission gate status and rules",
        handler: handlePermissions,
    },
];

/**
 * Register all custom slash commands with the Pi runtime.
 *
 * Uses `pi.registerCommand()` for each command defined in COMMANDS.
 * Falls back gracefully if the Pi API doesn't support command registration.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function registerCommands(pi: any, ctx: CommandContext): void {
    if (typeof pi.registerCommand !== "function") {
        console.warn("[claude-code-bridge] pi.registerCommand not available — skipping command registration");
        return;
    }

    for (const cmd of COMMANDS) {
        pi.registerCommand(cmd.name, cmd.description, async (args: string) => {
            try {
                const result = await cmd.handler(args, ctx);
                return result.output.join("\n");
            } catch (err) {
                const message = err instanceof Error ? err.message : String(err);
                console.error(`[claude-code-bridge] Command /${cmd.name} error:`, err);
                return `Error executing /${cmd.name}: ${message}`;
            }
        });

        console.log(`[claude-code-bridge] Registered command: /${cmd.name}${cmd.usage ? ` ${cmd.usage}` : ""}`);
    }
}
