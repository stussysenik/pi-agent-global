/**
 * claude-code-bridge — Main extension entry point
 *
 * Wires together the DSL parser, cost tracker, receipt log,
 * permission gate, custom commands, custom tools, provider
 * registration, and footer status line into a single Pi extension.
 */
import type {
  BridgeConfig,
  BridgeEvent,
  CommandResult,
  CostReport,
  DslState,
  FooterStatus,
  PermissionResult,
  SessionMeta,
  SessionRunState,
  ToolReceipt,
} from "./types";
import { DEFAULT_CONFIG } from "./types";
import { parseDslFile, queryDsl, traceDependencies, analyzeImpact, getDslSummary, getPlatformComponents, componentExists, resolveComponentName } from "./dsl-parser";
import { CostTracker, extractTokensFromMessage, hasAnyTokens } from "./cost-tracker";
import { ReceiptLog, ReceiptBuilder } from "./receipt-log";
import { PermissionGate } from "./permissions";
import { registerCommands } from "./commands";
import { registerTools } from "./tools";
import { registerProviders } from "./providers";
import { FooterManager } from "./footer";

// =============================================================================
// Module-level state
// =============================================================================

let config: BridgeConfig = { ...DEFAULT_CONFIG };
let costTracker: CostTracker;
let receiptLog: ReceiptLog;
let permissionGate: PermissionGate;
let footerManager: FooterManager;
let dslState: DslState | null = null;
let sessionMeta: SessionMeta;
let eventListeners: Map<string, Array<(event: BridgeEvent) => void>> = new Map();

/** Event emitter for internal bridge events */
function emitEvent(event: BridgeEvent): void {
  const handlers = eventListeners.get(event.type) ?? [];
  for (const handler of handlers) {
    try {
      handler(event);
    } catch (err) {
      console.error(`[claude-code-bridge] Event handler error for ${event.type}:`, err);
    }
  }
  // Also call wildcard listeners
  const wildcardHandlers = eventListeners.get("*") ?? [];
  for (const handler of wildcardHandlers) {
    try {
      handler(event);
    } catch (err) {
      console.error(`[claude-code-bridge] Wildcard handler error:`, err);
    }
  }
}

/** Register an internal event listener */
function on(type: string, handler: (event: BridgeEvent) => void): void {
  const handlers = eventListeners.get(type) ?? [];
  handlers.push(handler);
  eventListeners.set(type, handlers);
}

// =============================================================================
// DSL loading
// =============================================================================

async function loadDsl(): Promise<void> {
  try {
    const state = await parseDslFile(config.dslFilePath);
    dslState = state;
    emitEvent({ type: "dsl_parsed", state });

    const compCount = state.components.size;
    const domainCount = state.domains.size;
    console.log(
      `[claude-code-bridge] DSL loaded: ${compCount} components across ${domainCount} domains` +
        (state.parseError ? ` (with warnings: ${state.parseError})` : "")
    );
  } catch (err) {
    console.error(`[claude-code-bridge] Failed to load DSL from ${config.dslFilePath}:`, err);
    // Create an empty state so tools don't crash
    dslState = {
      domains: new Map(),
      components: new Map(),
      dependencyGraph: new Map(),
      reverseDependencies: new Map(),
      nlpIndex: new Map(),
      parsedAt: new Date().toISOString(),
      sourceFile: config.dslFilePath,
      parseSuccess: false,
      parseError: err instanceof Error ? err.message : String(err),
    };
    emitEvent({ type: "dsl_parsed", state: dslState });
  }
}

// =============================================================================
// Session management
// =============================================================================

function initSession(): void {
  const sessionId = process.env.PI_SESSION_ID ?? `session-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const now = new Date().toISOString();

  sessionMeta = {
    id: sessionId,
    startedAt: now,
    lastActivityAt: now,
    shutdownAt: null,
    runState: "idle",
    turnCount: 0,
    toolCallCount: 0,
    receiptCount: 0,
    totalCostUsd: 0,
    totalTokens: {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      reasoningTokens: 0,
    },
    activeProvider: "unknown",
    activeModel: "unknown",
    activeDomains: [],
    hasCompacted: false,
    compactionCount: 0,
    preservedState: {},
  };
}

function updateSessionActivity(): void {
  sessionMeta.lastActivityAt = new Date().toISOString();
}

function incrementTurn(): void {
  sessionMeta.turnCount++;
  updateSessionActivity();
}

function incrementToolCall(): void {
  sessionMeta.toolCallCount++;
  updateSessionActivity();
}

// =============================================================================
// Tool call lifecycle
// =============================================================================

/** Start tracking a tool call via receipt log */
function beginToolCall(toolName: string, input: Record<string, unknown>): string {
  incrementToolCall();

  // Permission check
  if (config.enablePermissionGate && permissionGate.isEnabled()) {
    const permResult = permissionGate.check(toolName, input);
    emitEvent({ type: "permission_checked", result: permResult, toolName });

    if (permResult.level === "deny") {
      const receipt = ReceiptBuilder.create(receiptLog)
        .forTool(toolName)
        .withInput(input)
        .blocked(permResult.reason)
        .start();
      receipt.complete((r) => r.error(`Blocked: ${permResult.reason}`));
      return "BLOCKED";
    }

    if (permResult.level === "confirm") {
      // In a real Pi extension, we'd show a confirmation dialog.
      // For now, auto-confirm with a log message.
      console.log(
        `[claude-code-bridge] Confirm required for ${toolName}: ${permResult.reason}` +
          `\n  Matched rule: ${permResult.matchedRule}` +
          `\n  Auto-confirming for this session...`
      );
      permissionGate.approveForSession(toolName, input);
    }
  }

  const receipt = ReceiptBuilder.create(receiptLog)
    .forTool(toolName)
    .withInput(input)
    .start();

  return receipt.id;
}

/** Complete a tracked tool call */
function endToolCall(receiptId: string, output: string, success: boolean): void {
  const receipt = receiptLog.getById(receiptId);
  if (!receipt) return;

  if (success) {
    receipt.success(output);
  } else {
    receipt.error(output);
  }

  sessionMeta.receiptCount = receiptLog.getTotalCount();
  updateSessionActivity();
}

// =============================================================================
// Cost tracking hooks
// =============================================================================

function recordCostFromMessage(message: Record<string, unknown>, model: string, provider: string): void {
  if (!config.enableCostTracking) return;

  const tokens = extractTokensFromMessage(message);
  if (!hasAnyTokens(tokens)) return;

  costTracker.recordTurn(tokens, model, provider);
  const report = costTracker.getReport();
  sessionMeta.totalCostUsd = report.totalCostUsd;
  sessionMeta.totalTokens = report.totalTokens;
  sessionMeta.activeModel = model;
  sessionMeta.activeProvider = provider;
  emitEvent({ type: "cost_updated", report });
}

// =============================================================================
// System prompt enhancement
// =============================================================================

function buildSystemPromptEnhancement(): string {
  if (!config.enhanceSystemPrompt) return "";

  const parts: string[] = [];

  parts.push("");
  parts.push("═══════════════════════════════════════════════════════");
  parts.push("CLAUDE-CODE-BRIDGE EXTENSION ACTIVE");
  parts.push("═══════════════════════════════════════════════════════");
  parts.push("");

  // DSL context
  if (dslState && dslState.parseSuccess) {
    const summary = getDslSummary();
    parts.push("## DSL Architecture Summary");
    parts.push(summary);
    parts.push("");
    parts.push("Use the `dsl_query` tool to look up specific components.");
    parts.push("Use the `trace_dependency` tool to trace dependency chains.");
    parts.push("Use the `impact_analysis` tool to assess change impact.");
    parts.push("Use the `platform_code` tool for platform-specific generation.");
    parts.push("");
  } else if (dslState && !dslState.parseSuccess) {
    parts.push(`⚠️  DSL parse failed: ${dslState.parseError}`);
    parts.push(`Source: ${dslState.sourceFile}`);
    parts.push("");
  }

  // Session context
  parts.push("## Session Commands");
  parts.push("- `/cost` — Show cost breakdown for this session");
  parts.push("- `/receipts` — Show recent tool execution receipts");
  parts.push("- `/session` — Show session metadata");
  parts.push("- `/dsl` — Reload and show DSL summary");
  parts.push("- `/arch` — Show full architecture analysis");
  parts.push("- `/impact <component>` — Show impact analysis for a component");
  parts.push("- `/permissions` — Show permission gate status");
  parts.push("");

  return parts.join("\n");
}

// =============================================================================
// Pi Extension Registration
// =============================================================================

/**
 * Main extension registration function.
 *
 * Pi calls this when the extension is loaded. The `pi` global and
 * `ctx` context objects are injected by the Pi runtime.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export default function register(pi: any, ctx: any): void {
  console.log("[claude-code-bridge] Registering extension...");

  // -------------------------------------------------------------------------
  // 1. Initialize subsystems
  // -------------------------------------------------------------------------
  initSession();

  costTracker = new CostTracker(sessionMeta.id);
  receiptLog = new ReceiptLog(sessionMeta.id, config.maxReceipts);
  permissionGate = new PermissionGate(config.permissions);
  footerManager = new FooterManager();

  // -------------------------------------------------------------------------
  // 2. Load DSL (async — fire and forget, state will populate when ready)
  // -------------------------------------------------------------------------
  loadDsl();

  // -------------------------------------------------------------------------
  // 3. Register custom slash commands
  // -------------------------------------------------------------------------
  registerCommands(pi, {
    config,
    sessionMeta,
    dslState: () => dslState,
    costTracker,
    receiptLog,
    permissionGate,
    loadDsl,
    updateSessionActivity,
  });

  // -------------------------------------------------------------------------
  // 4. Register custom LLM-callable tools
  // -------------------------------------------------------------------------
  registerTools(pi, {
    config,
    sessionMeta,
    dslState: () => dslState,
    costTracker,
    receiptLog,
    permissionGate,
    beginToolCall,
    endToolCall,
    incrementTurn,
  });

  // -------------------------------------------------------------------------
  // 5. Register providers
  // -------------------------------------------------------------------------
  registerProviders(pi, ctx, {
    config,
    sessionMeta,
    emitEvent,
  });

  // -------------------------------------------------------------------------
  // 6. System prompt enhancement
  // -------------------------------------------------------------------------
  if (config.enhanceSystemPrompt && typeof pi.onSystemPrompt === "function") {
    pi.onSystemPrompt((existing: string) => {
      const enhancement = buildSystemPromptEnhancement();
      return existing + enhancement;
    });
  }

  // -------------------------------------------------------------------------
  // 7. Event listeners — react to Pi runtime events
  // -------------------------------------------------------------------------

  // Hook into LLM response completion for cost tracking
  if (typeof pi.on === "function") {
    // Track costs from each assistant message
    pi.on("message", (message: Record<string, unknown>) => {
      if (message.role === "assistant" && message.model) {
        recordCostFromMessage(message, String(message.model), String(message.provider ?? "unknown"));
        incrementTurn();
      }
    });

    // Track session lifecycle
    pi.on("session:start", () => {
      sessionMeta.runState = "idle";
      console.log(`[claude-code-bridge] Session started: ${sessionMeta.id}`);
    });

    pi.on("session:end", () => {
      sessionMeta.runState = "shutdown";
      sessionMeta.shutdownAt = new Date().toISOString();
      console.log(
        `[claude-code-bridge] Session ended: ${sessionMeta.id}\n` +
          `  Turns: ${sessionMeta.turnCount}, Tool calls: ${sessionMeta.toolCallCount}\n` +
          `  Cost: $${sessionMeta.totalCostUsd.toFixed(4)}\n` +
          `  Receipts: ${sessionMeta.receiptCount}`
      );
    });

    pi.on("streaming:start", () => {
      sessionMeta.runState = "streaming";
    });

    pi.on("streaming:end", () => {
      sessionMeta.runState = "idle";
      updateSessionActivity();
      // Update footer
      if (footerManager) {
        footerManager.update({
          provider: sessionMeta.activeProvider,
          model: sessionMeta.activeModel,
          costUsd: sessionMeta.totalCostUsd,
          receiptCount: sessionMeta.receiptCount,
          turnCount: sessionMeta.turnCount,
          activeDomain: sessionMeta.activeDomains.length > 0
            ? sessionMeta.activeDomains[sessionMeta.activeDomains.length - 1]
            : null,
          runState: sessionMeta.runState,
          contextPercent: null,
        });
      }
    });

    // Watch for DSL file changes
    pi.on("file:changed", (filePath: string) => {
      if (filePath.endsWith(config.dslFilePath) || filePath.endsWith("openscreen_zig_dsl.rb")) {
        console.log("[claude-code-bridge] DSL file changed, reloading...");
        loadDsl();
      }
    });

    // Track compaction events
    pi.on("compaction", () => {
      sessionMeta.hasCompacted = true;
      sessionMeta.compactionCount++;
      console.log(`[claude-code-bridge] Compaction event #${sessionMeta.compactionCount}`);
    });
  }

  // -------------------------------------------------------------------------
  // 8. Footer status line
  // -------------------------------------------------------------------------
  if (typeof pi.registerFooter === "function") {
    pi.registerFooter(() => {
      return footerManager.render({
        provider: sessionMeta.activeProvider,
        model: sessionMeta.activeModel,
        costUsd: sessionMeta.totalCostUsd,
        receiptCount: sessionMeta.receiptCount,
        turnCount: sessionMeta.turnCount,
        activeDomain: sessionMeta.activeDomains.length > 0
          ? sessionMeta.activeDomains[sessionMeta.activeDomains.length - 1]
          : null,
        runState: sessionMeta.runState,
        contextPercent: null,
      });
    });
  }

  // -------------------------------------------------------------------------
  // 9. Internal event wiring
  // -------------------------------------------------------------------------

  // Update footer when cost changes
  on("cost_updated", () => {
    if (footerManager) {
      const report = costTracker.getReport();
      footerManager.update({
        provider: sessionMeta.activeProvider,
        model: sessionMeta.activeModel,
        costUsd: report.totalCostUsd,
        receiptCount: receiptLog.getTotalCount(),
        turnCount: sessionMeta.turnCount,
        activeDomain: null,
        runState: sessionMeta.runState,
        contextPercent: null,
      });
    }
  });

  // Track active domains from DSL queries
  on("dsl_parsed", (event) => {
    if (event.type === "dsl_parsed" && event.state.parseSuccess) {
      const domains = Array.from(event.state.domains.keys());
      sessionMeta.activeDomains = domains;
    }
  });

  // -------------------------------------------------------------------------
  // 10. Shutdown cleanup
  // -------------------------------------------------------------------------
  if (typeof pi.onShutdown === "function") {
    pi.onShutdown(() => {
      sessionMeta.runState = "shutdown";
      sessionMeta.shutdownAt = new Date().toISOString();

      console.log("[claude-code-bridge] Shutting down...");
      console.log(`  Session: ${sessionMeta.id}`);
      console.log(`  Duration: ${new Date().getTime() - new Date(sessionMeta.startedAt).getTime()}ms`);
      console.log(`  Turns: ${sessionMeta.turnCount}`);
      console.log(`  Tool calls: ${sessionMeta.toolCallCount}`);
      console.log(`  Receipts: ${receiptLog.getTotalCount()}`);
      console.log(`  Cost: $${sessionMeta.totalCostUsd.toFixed(4)}`);

      if (config.enableCostTracking) {
        console.log(costTracker.getDetailedBreakdown());
      }

      if (config.enableReceipts) {
        console.log(receiptLog.formatRecentTable());
      }

      if (config.enablePermissionGate) {
        console.log(permissionGate.formatReport());
      }
    });
  }

  console.log(
    `[claude-code-bridge] Extension registered successfully.\n` +
      `  DSL: ${config.dslFilePath}\n` +
      `  Cost tracking: ${config.enableCostTracking}\n` +
      `  Receipts: ${config.enableReceipts}\n` +
      `  Permission gate: ${config.enablePermissionGate}\n` +
      `  System prompt enhancement: ${config.enhanceSystemPrompt}\n` +
      `  Session: ${sessionMeta.id}`
  );
}

// =============================================================================
// Exports for programmatic usage / testing
// =============================================================================

export {
  // Subsystem access
  costTracker as _costTracker,
  receiptLog as _receiptLog,
  permissionGate as _permissionGate,
  footerManager as _footerManager,
  dslState as _dslState,
  sessionMeta as _sessionMeta,
  config as _config,
  // Internal utilities
  loadDsl,
  beginToolCall,
  endToolCall,
  recordCostFromMessage,
  buildSystemPromptEnhancement,
  emitEvent,
  on as onBridgeEvent,
  // Re-exports from submodules
  parseDslFile,
  queryDsl,
  traceDependencies,
  analyzeImpact,
  getDslSummary,
  getPlatformComponents,
  componentExists,
  resolveComponentName,
  CostTracker,
  ReceiptLog,
  ReceiptBuilder,
  PermissionGate,
  FooterManager,
};

// =============================================================================
// Types for extension context (shared with submodules)
// =============================================================================

export interface ExtensionContext {
  config: BridgeConfig;
  sessionMeta: SessionMeta;
  dslState: () => DslState | null;
  costTracker: CostTracker;
  receiptLog: ReceiptLog;
  permissionGate: PermissionGate;
  beginToolCall: (toolName: string, input: Record<string, unknown>) => string;
  endToolCall: (receiptId: string, output: string, success: boolean) => void;
  incrementTurn: () => void;
  loadDsl: () => Promise<void>;
  updateSessionActivity: () => void;
  emitEvent: (event: BridgeEvent) => void;
}
