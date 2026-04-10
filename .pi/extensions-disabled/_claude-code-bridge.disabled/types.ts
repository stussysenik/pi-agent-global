/**
 * Shared type definitions for the claude-code-bridge extension.
 *
 * These types model the session state, tool receipts, cost tracking,
 * DSL components, and provider configuration that the extension manages.
 */

// =============================================================================
// Session Persistence
// =============================================================================

/** Unique session identifier */
export type SessionId = string;

/** Current state of a session */
export type SessionRunState = "idle" | "streaming" | "compacting" | "shutdown";

/** Session metadata persisted across the lifetime of a Pi session */
export interface SessionMeta {
        /** Unique session identifier */
        id: SessionId;
        /** ISO 8601 timestamp when the session was created */
        startedAt: string;
        /** ISO 8601 timestamp of last activity */
        lastActivityAt: string;
        /** ISO 8601 timestamp when the session was shut down, if applicable */
        shutdownAt: string | null;
        /** Current run state */
        runState: SessionRunState;
        /** Total number of user turns in this session */
        turnCount: number;
        /** Total number of tool calls in this session */
        toolCallCount: number;
        /** Total receipt count */
        receiptCount: number;
        /** Cumulative cost in USD */
        totalCostUsd: number;
        /** Cumulative token usage */
        totalTokens: TokenUsage;
        /** Active provider name */
        activeProvider: string;
        /** Active model name */
        activeModel: string;
        /** DSL domains that have been queried in this session */
        activeDomains: string[];
        /** Whether compaction has occurred in this session */
        hasCompacted: boolean;
        /** Number of compaction events */
        compactionCount: number;
        /** Arbitrary extension data that survives compaction */
        preservedState: Record<string, unknown>;
}

// =============================================================================
// Tool Execution Receipts
// =============================================================================

/** Unique receipt identifier */
export type ReceiptId = string;

/** Exit/result status of a tool execution */
export type ReceiptStatus =
        | "success"
        | "error"
        | "blocked"
        | "timeout"
        | "cancelled";

/** A single tool execution receipt — tracks the full lifecycle of a tool call */
export interface ToolReceipt {
        /** Unique receipt identifier (same as toolCallId) */
        id: ReceiptId;
        /** Tool name (e.g., "bash", "read", "dsl_query") */
        toolName: string;
        /** ISO 8601 timestamp when the tool was called */
        startedAt: string;
        /** ISO 8601 timestamp when the tool returned */
        endedAt: string | null;
        /** Duration in milliseconds */
        durationMs: number | null;
        /** Execution status */
        status: ReceiptStatus;
        /** Input arguments (serialized) */
        input: Record<string, unknown>;
        /** Output summary (truncated for storage) */
        outputSummary: string;
        /** Whether this was blocked by the permission gate */
        wasBlocked: boolean;
        /** Reason for blocking, if applicable */
        blockReason: string | null;
        /** Whether permission was granted after prompting */
        permissionGranted: boolean;
        /** Exit code (for bash tools) */
        exitCode: number | null;
        /** Byte size of the result, if applicable */
        resultSizeBytes: number | null;
        /** Cost attributable to this tool call (estimated) */
        estimatedCostUsd: number;
}

/** Summary of receipts for a session */
export interface ReceiptSummary {
        /** Total receipts in this session */
        total: number;
        /** Count by status */
        byStatus: Record<ReceiptStatus, number>;
        /** Count by tool name */
        byTool: Record<string, number>;
        /** Average duration in ms (successful calls only) */
        avgDurationMs: number;
        /** Total duration in ms */
        totalDurationMs: number;
        /** Most recent N receipts */
        recent: ToolReceipt[];
}

// =============================================================================
// Cost Tracking
// =============================================================================

/** Token usage for a single turn or cumulative session */
export interface TokenUsage {
        /** Total input tokens (including cache reads) */
        inputTokens: number;
        /** Total output tokens */
        outputTokens: number;
        /** Tokens read from cache */
        cacheReadTokens: number;
        /** Tokens written to cache */
        cacheWriteTokens: number;
        /** Reasoning/thinking tokens */
        reasoningTokens: number;
}

/** Cost breakdown for a single turn */
export interface TurnCost {
        /** Turn index (0-based) */
        turnIndex: number;
        /** ISO 8601 timestamp */
        timestamp: string;
        /** Token usage for this turn */
        tokens: TokenUsage;
        /** Cost in USD for input tokens */
        inputCostUsd: number;
        /** Cost in USD for output tokens */
        outputCostUsd: number;
        /** Cost in USD for cache reads */
        cacheReadCostUsd: number;
        /** Cost in USD for cache writes */
        cacheWriteCostUsd: number;
        /** Total cost for this turn */
        totalCostUsd: number;
        /** Model used for this turn */
        model: string;
        /** Provider used for this turn */
        provider: string;
}

/** Full cost report for a session */
export interface CostReport {
        /** Session ID */
        sessionId: SessionId;
        /** Per-turn cost breakdown */
        turns: TurnCost[];
        /** Cumulative token usage */
        totalTokens: TokenUsage;
        /** Cumulative cost in USD */
        totalCostUsd: number;
        /** Most expensive turn */
        mostExpensiveTurn: TurnCost | null;
        /** Cost by provider */
        byProvider: Record<string, number>;
        /** Cost by model */
        byModel: Record<string, number>;
}

// =============================================================================
// Permission Gate
// =============================================================================

/** Severity level for permission checks */
export type PermissionLevel = "allow" | "confirm" | "block";

/** Result of a permission check */
export interface PermissionResult {
        /** The determined permission level */
        level: PermissionLevel;
        /** Human-readable reason for the decision */
        reason: string;
        /** Which rule matched */
        matchedRule: string;
        /** The pattern that triggered the match */
        matchedPattern: string | null;
}

/** A single permission rule */
export interface PermissionRule {
        /** Unique rule name */
        name: string;
        /** Whether the rule is active */
        enabled: boolean;
        /** Regex pattern to match against */
        pattern: string;
        /** Compiled regex (runtime only) */
        compiledPattern: RegExp | null;
        /** Action to take when matched */
        action: PermissionLevel;
        /** Human-readable description */
        description: string;
        /** Priority (higher = checked first) */
        priority: number;
}

/** Default permission rule set configuration */
export interface PermissionConfig {
        /** Destructive command patterns that require confirmation */
        destructivePatterns: string[];
        /** Protected file paths that require confirmation */
        protectedPaths: string[];
        /** Always-blocked patterns */
        deniedPatterns: string[];
        /** Whether the permission gate is active */
        enabled: boolean;
        /** Auto-approve read-only tools */
        autoApproveReadOnly: boolean;
}

// =============================================================================
// Provider Intelligence
// =============================================================================

/** API type identifiers */
export type ApiType =
        | "openai"
        | "anthropic"
        | "google"
        | "openrouter"
        | "custom";

/** Provider status */
export type ProviderStatus =
        | "available"
        | "no_key"
        | "error"
        | "rate_limited"
        | "disabled";

/** A registered provider with metadata */
export interface ProviderInfo {
        /** Provider name (unique identifier) */
        name: string;
        /** Display name */
        displayName: string;
        /** API type */
        apiType: ApiType;
        /** Base URL */
        baseUrl: string;
        /** Whether the API key is configured */
        hasApiKey: boolean;
        /** Current status */
        status: ProviderStatus;
        /** Models available from this provider */
        models: ProviderModelInfo[];
        /** Last error message, if any */
        lastError: string | null;
        /** Number of successful requests in this session */
        successCount: number;
        /** Number of failed requests in this session */
        failureCount: number;
        /** Whether this is the active provider */
        isActive: boolean;
}

/** Model info within a provider */
export interface ProviderModelInfo {
        /** Model ID */
        id: string;
        /** Display name */
        name: string;
        /** Context window size */
        contextWindow: number;
        /** Max output tokens */
        maxTokens: number;
        /** Supports reasoning/thinking */
        supportsReasoning: boolean;
        /** Supports image input */
        supportsImageInput: boolean;
        /** Cost per million tokens */
        costPerMillion: {
                input: number;
                output: number;
                cacheRead: number;
                cacheWrite: number;
        };
}

/** Fallback configuration */
export interface FallbackConfig {
        /** Ordered list of provider names to try */
        providers: string[];
        /** Maximum retry attempts per provider */
        maxRetries: number;
        /** Whether fallback is enabled */
        enabled: boolean;
}

// =============================================================================
// DSL Integration
// =============================================================================

/** DSL relationship types (matching the Ruby DSL vocabulary) */
export type DslRelationType =
        | "depends_on"
        | "edited_by"
        | "touches"
        | "renders_with"
        | "ui_behavior"
        | "allocates_with"
        | "comptime_generates"
        | "cross_compiles_to";

/** Zig allocator strategy */
export type AllocatorStrategy =
        | "general_purpose_allocator"
        | "arena_allocator"
        | "page_allocator"
        | "fixed_buffer_allocator"
        | "build_runner_gpa";

/** Target platform */
export type TargetPlatform =
        | "x86_64_macos"
        | "aarch64_macos"
        | "x86_64_windows"
        | "x86_64_linux";

/** A parsed DSL component */
export interface DslComponent {
        /** Component name (e.g., "capture_pipeline") */
        name: string;
        /** Parent domain name */
        domain: string;
        /** Human-readable description */
        description: string;
        /** Components this depends on */
        dependsOn: string[];
        /** Editors that modify this */
        editedBy: string[];
        /** Components touched when this changes */
        touches: string[];
        /** Rendering components used */
        rendersWith: string[];
        /** UI behavior configuration */
        uiBehavior: Record<string, unknown>;
        /** Allocator strategy */
        allocatesWith: AllocatorStrategy | null;
        /** Comptime-generated artifacts */
        comptimeGenerates: string[];
        /** Cross-compilation targets */
        crossCompilesTo: TargetPlatform[];
        /** Zig @import paths */
        zigImports: string[];
        /** Error set declarations */
        errorSet: string[];
        /** Whether platform-specific */
        platformSpecific: boolean;
        /** Target platforms */
        platforms: string[];
        /** NLP keywords for semantic search */
        nlpKeywords: string[];
        /** Source file path */
        filePath: string | null;
        /** Public API methods */
        publicApi: string[];
        /** Internal state fields */
        internalState: string[];
}

/** A parsed DSL domain */
export interface DslDomain {
        /** Domain name */
        name: string;
        /** Human-readable description */
        description: string;
        /** Components within this domain */
        components: Map<string, DslComponent>;
}

/** Dependency edge in the graph */
export interface DependencyEdge {
        /** Source component */
        from: string;
        /** Target component */
        to: string;
        /** Relationship type */
        relation: DslRelationType;
}

/** Impact analysis result */
export interface ImpactAnalysis {
        /** Component(s) being changed */
        changed: string[];
        /** Direct dependents (first-order impact) */
        directlyImpacted: string[];
        /** Second-order impact (dependents of dependents) */
        secondOrderImpact: string[];
        /** Total number of affected components */
        totalBlastRadius: number;
        /** Component details for all impacted components */
        impactDetails: DslComponent[];
}

/** Dependency trace result */
export interface DependencyTrace {
        /** Root component of the trace */
        root: string;
        /** Trace direction */
        direction: "forward" | "reverse";
        /** Ordered chain of dependencies */
        chain: DependencyTraceEntry[];
        /** Total reachable components */
        totalReachable: number;
}

/** A single entry in a dependency trace */
export interface DependencyTraceEntry {
        /** Component name */
        component: string;
        /** Depth in the trace tree */
        depth: number;
        /** Components this node depends on */
        dependsOn: string[];
        /** Domain of this component */
        domain: string;
}

/** The full parsed DSL state */
export interface DslState {
        /** All domains */
        domains: Map<string, DslDomain>;
        /** All components (flat registry) */
        components: Map<string, DslComponent>;
        /** Forward dependency graph (component → dependencies) */
        dependencyGraph: Map<string, string[]>;
        /** Reverse dependency graph (component → dependents) */
        reverseDependencies: Map<string, string[]>;
        /** NLP keyword index (keyword → component names) */
        nlpIndex: Map<string, string[]>;
        /** Timestamp when the DSL was last parsed */
        parsedAt: string;
        /** Source file path */
        sourceFile: string;
        /** Whether parsing succeeded */
        parseSuccess: boolean;
        /** Parse error, if any */
        parseError: string | null;
}

// =============================================================================
// Zig Code Generation
// =============================================================================

/** Zig code generation template */
export interface ZigTemplate {
        /** Template name */
        name: string;
        /** Description */
        description: string;
        /** Template content with {{placeholders}} */
        template: string;
        /** Required parameters */
        parameters: string[];
}

/** Result of Zig code generation */
export interface ZigGenerationResult {
        /** Generated code */
        code: string;
        /** File path to write to */
        filePath: string;
        /** Component name */
        componentName: string;
        /** Domain name */
        domainName: string;
        /** Whether generation succeeded */
        success: boolean;
        /** Error message, if any */
        error: string | null;
}

// =============================================================================
// Footer Status
// =============================================================================

/** Footer status line data */
export interface FooterStatus {
        /** Current provider name */
        provider: string;
        /** Current model name */
        model: string;
        /** Session cost in USD */
        costUsd: number;
        /** Number of receipts this session */
        receiptCount: number;
        /** Number of turns this session */
        turnCount: number;
        /** Active DSL domain context */
        activeDomain: string | null;
        /** Session run state */
        runState: SessionRunState;
        /** Context usage percentage */
        contextPercent: number | null;
}

// =============================================================================
// Extension Configuration
// =============================================================================

/** Configuration for the claude-code-bridge extension */
export interface BridgeConfig {
        /** Path to the Ruby DSL file, relative to cwd */
        dslFilePath: string;
        /** Path to AGENTS.md, relative to cwd */
        agentsMdPath: string;
        /** Permission configuration */
        permissions: PermissionConfig;
        /** Fallback provider configuration */
        fallback: FallbackConfig;
        /** Maximum receipts to keep in memory */
        maxReceipts: number;
        /** Whether to inject Claude Code-style system prompt enhancements */
        enhanceSystemPrompt: boolean;
        /** Whether cost tracking is enabled */
        enableCostTracking: boolean;
        /** Whether tool receipts are enabled */
        enableReceipts: boolean;
        /** Whether the permission gate is enabled */
        enablePermissionGate: boolean;
        /** Custom cost multipliers per model (model id → multiplier) */
        costMultipliers: Record<string, number>;
}

/** Default configuration */
export const DEFAULT_CONFIG: BridgeConfig = {
        dslFilePath: "openscreen_zig_dsl.rb",
        agentsMdPath: "AGENTS.md",
        permissions: {
                destructivePatterns: [
                        "rm\\s+(-[a-zA-Z]*f[a-zA-Z]*|--force)",
                        "rm\\s+-[a-zA-Z]*r[a-zA-Z]*",
                        "sudo\\s+",
                        "DROP\\s+TABLE",
                        "TRUNCATE\\s+",
                        "DELETE\\s+FROM",
                        "git\\s+push\\s+--force",
                        "git\\s+reset\\s+--hard",
                        "chmod\\s+777",
                        "mkfs\\.",
                        "dd\\s+if=",
                        ":\\(\\)\\{.*\\}", // fork bomb
                ],
                protectedPaths: [
                        "\\.env",
                        "\\.git/",
                        "production",
                        "\\.ssh/",
                        "\\.gnupg/",
                        "credentials",
                        "\\.aws/",
                        "secrets",
                ],
                deniedPatterns: [
                        "curl\\s+.*\\|\\s*(ba)?sh",
                        "wget\\s+.*\\|\\s*(ba)?sh",
                        ":\\(\\)\\{.*\\}", // fork bomb
                        "exec\\s+\\$\\(",
                ],
                enabled: true,
                autoApproveReadOnly: true,
        },
        fallback: {
                providers: [],
                maxRetries: 2,
                enabled: false,
        },
        maxReceipts: 200,
        enhanceSystemPrompt: true,
        enableCostTracking: true,
        enableReceipts: true,
        enablePermissionGate: true,
        costMultipliers: {},
};

// =============================================================================
// Command Types
// =============================================================================

/** Result of a custom command execution */
export interface CommandResult {
        /** Output lines to display */
        output: string[];
        /** Whether the command succeeded */
        success: boolean;
        /** Error message, if any */
        error: string | null;
}

// =============================================================================
// Event Types (internal extension events)
// =============================================================================

/** Internal events emitted by the extension */
export type BridgeEvent =
        | { type: "dsl_parsed"; state: DslState }
        | { type: "receipt_added"; receipt: ToolReceipt }
        | { type: "cost_updated"; report: CostReport }
        | {
                  type: "permission_checked";
                  result: PermissionResult;
                  toolName: string;
          }
        | { type: "provider_status_changed"; provider: ProviderInfo };
