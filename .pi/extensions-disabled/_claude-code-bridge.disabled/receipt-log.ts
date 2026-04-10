/**
 * Tool Execution Receipt Logger for the claude-code-bridge extension.
 *
 * Tracks every tool call with input/output metadata, timing, status,
 * and permission gate results. Provides session-level summaries and
 * filtering/querying capabilities.
 *
 * Receipts are the core observability primitive — they give Claude Code-style
 * visibility into what the agent is doing, how long operations take, and
 * whether anything was blocked.
 *
 * Usage:
 *   const log = new ReceiptLog(sessionId, 200);
 *   const receipt = log.startReceipt("bash", { command: "zig build" });
 *   // ... tool executes ...
 *   log.endReceipt(receipt.id, { status: "success", outputSummary: "Build succeeded" });
 *   const summary = log.getSummary();
 */
import type {
  ReceiptId,
  ReceiptStatus,
  ToolReceipt,
  ReceiptSummary,
  SessionId,
} from "./types.js";

// =============================================================================
// Receipt Creation
// =============================================================================

/** Options for starting a new receipt */
interface StartReceiptOptions {
  /** Tool input arguments */
  input: Record<string, unknown>;
  /** Whether the call was blocked by the permission gate */
  wasBlocked?: boolean;
  /** Reason for blocking */
  blockReason?: string | null;
  /** Whether permission was granted after prompting */
  permissionGranted?: boolean;
}

/** Options for completing a receipt */
interface EndReceiptOptions {
  /** Final status */
  status: ReceiptStatus;
  /** Short summary of the output (truncated) */
  outputSummary?: string;
  /** Exit code for bash tools */
  exitCode?: number | null;
  /** Size of the result in bytes */
  resultSizeBytes?: number | null;
  /** Estimated cost */
  estimatedCostUsd?: number;
}

// =============================================================================
// Receipt Log Class
// =============================================================================

/**
 * Manages a bounded log of tool execution receipts for a session.
 *
 * The log enforces a maximum size to prevent unbounded memory growth
 * in long sessions. When the limit is reached, the oldest receipts
 * are evicted.
 */
export class ReceiptLog {
  private sessionId: SessionId;
  private maxReceipts: number;
  private receipts: ToolReceipt[] = [];
  private activeReceipts: Map<ReceiptId, ToolReceipt> = new Map();
  private receiptCounter: number = 0;

  /** Counts by status (cumulative, includes evicted) */
  private statusCounts: Record<ReceiptStatus, number> = {
    success: 0,
    error: 0,
    blocked: 0,
    timeout: 0,
    cancelled: 0,
  };

  /** Counts by tool name (cumulative) */
  private toolCounts: Map<string, number> = new Map();

  /** Cumulative duration (successful calls only, in ms) */
  private totalSuccessDurationMs: number = 0;
  private successCount: number = 0;

  /** Cumulative total duration (all calls, in ms) */
  private totalDurationMs: number = 0;

  constructor(sessionId: SessionId, maxReceipts: number = 200) {
    this.sessionId = sessionId;
    this.maxReceipts = maxReceipts;
  }

  // ---------------------------------------------------------------------------
  // Receipt Lifecycle
  // ---------------------------------------------------------------------------

  /**
   * Start tracking a new tool execution.
   *
   * @param toolName - Name of the tool being called
   * @param options - Initial receipt options
   * @returns The created receipt (with status "success" as placeholder)
   */
  startReceipt(
    toolName: string,
    options: StartReceiptOptions = { input: {} }
  ): ToolReceipt {
    const id = `receipt_${++this.receiptCounter}_${Date.now()}`;

    const receipt: ToolReceipt = {
      id,
      toolName,
      startedAt: new Date().toISOString(),
      endedAt: null,
      durationMs: null,
      status: "success", // Placeholder — updated on endReceipt
      input: options.input || {},
      outputSummary: "",
      wasBlocked: options.wasBlocked || false,
      blockReason: options.blockReason || null,
      permissionGranted: options.permissionGranted || false,
      exitCode: null,
      resultSizeBytes: null,
      estimatedCostUsd: 0,
    };

    this.activeReceipts.set(id, receipt);
    return receipt;
  }

  /**
   * Complete a receipt with the final result.
   *
   * @param receiptId - The receipt to complete
   * @param options - Final result options
   * @returns The updated receipt, or null if not found
   */
  endReceipt(receiptId: ReceiptId, options: EndReceiptOptions): ToolReceipt | null {
    const receipt = this.activeReceipts.get(receiptId);
    if (!receipt) {
      // Try to find in the completed log (already ended)
      const completed = this.receipts.find((r) => r.id === receiptId);
      if (completed) return completed;
      return null;
    }

    const endedAt = new Date().toISOString();
    const startedAtMs = new Date(receipt.startedAt).getTime();
    const endedAtMs = new Date(endedAt).getTime();
    const durationMs = endedAtMs - startedAtMs;

    // Update the receipt
    receipt.endedAt = endedAt;
    receipt.durationMs = durationMs;
    receipt.status = options.status;
    receipt.outputSummary = truncateOutput(options.outputSummary || "", 500);
    receipt.exitCode = options.exitCode ?? null;
    receipt.resultSizeBytes = options.resultSizeBytes ?? null;
    receipt.estimatedCostUsd = options.estimatedCostUsd || 0;

    // Move from active to completed log
    this.activeReceipts.delete(receiptId);
    this.addReceipt(receipt);

    return receipt;
  }

  /**
   * Record a blocked tool call (permission gate denied execution).
   *
   * @param toolName - Tool that was blocked
   * @param input - Tool input
   * @param blockReason - Why it was blocked
   * @returns The blocked receipt
   */
  recordBlocked(
    toolName: string,
    input: Record<string, unknown>,
    blockReason: string
  ): ToolReceipt {
    const receipt = this.startReceipt(toolName, {
      input,
      wasBlocked: true,
      blockReason,
      permissionGranted: false,
    });

    return this.endReceipt(receipt.id, {
      status: "blocked",
      outputSummary: `Blocked: ${blockReason}`,
    })!;
  }

  /**
   * Record a permission-granted tool call (user confirmed).
   *
   * @param receiptId - The active receipt to update
   */
  markPermissionGranted(receiptId: ReceiptId): void {
    const receipt = this.activeReceipts.get(receiptId);
    if (receipt) {
      receipt.permissionGranted = true;
      receipt.wasBlocked = false;
      receipt.blockReason = null;
    }
  }

  // ---------------------------------------------------------------------------
  // Internal Storage
  // ---------------------------------------------------------------------------

  /**
   * Add a completed receipt to the log, enforcing the max size.
   */
  private addReceipt(receipt: ToolReceipt): void {
    // Update cumulative counters
    this.statusCounts[receipt.status]++;
    const toolCount = this.toolCounts.get(receipt.toolName) || 0;
    this.toolCounts.set(receipt.toolName, toolCount + 1);

    if (receipt.durationMs !== null) {
      this.totalDurationMs += receipt.durationMs;
      if (receipt.status === "success") {
        this.totalSuccessDurationMs += receipt.durationMs;
        this.successCount++;
      }
    }

    // Add to log
    this.receipts.push(receipt);

    // Evict oldest if over limit
    while (this.receipts.length > this.maxReceipts) {
      this.receipts.shift();
    }
  }

  // ---------------------------------------------------------------------------
  // Queries
  // ---------------------------------------------------------------------------

  /**
   * Get the full receipt summary for this session.
   */
  getSummary(): ReceiptSummary {
    return {
      total: this.getTotalCount(),
      byStatus: { ...this.statusCounts },
      byTool: Object.fromEntries(this.toolCounts),
      avgDurationMs: this.getAverageDurationMs(),
      totalDurationMs: this.totalDurationMs,
      recent: this.getRecent(this.maxReceipts),
    };
  }

  /**
   * Get the total number of receipts (including evicted).
   */
  getTotalCount(): number {
    return Object.values(this.statusCounts).reduce((a, b) => a + b, 0);
  }

  /**
   * Get the count of receipts currently in memory.
   */
  getInMemoryCount(): number {
    return this.receipts.length;
  }

  /**
   * Get the average duration of successful tool calls.
   */
  getAverageDurationMs(): number {
    if (this.successCount === 0) return 0;
    return Math.round(this.totalSuccessDurationMs / this.successCount);
  }

  /**
   * Get the N most recent receipts.
   */
  getRecent(count: number = 10): ToolReceipt[] {
    return this.receipts.slice(-count);
  }

  /**
   * Get receipts filtered by tool name.
   */
  getByTool(toolName: string): ToolReceipt[] {
    return this.receipts.filter((r) => r.toolName === toolName);
  }

  /**
   * Get receipts filtered by status.
   */
  getByStatus(status: ReceiptStatus): ToolReceipt[] {
    return this.receipts.filter((r) => r.status === status);
  }

  /**
   * Get receipts that were blocked by the permission gate.
   */
  getBlocked(): ToolReceipt[] {
    return this.receipts.filter((r) => r.wasBlocked || r.status === "blocked");
  }

  /**
   * Get a specific receipt by ID.
   */
  getById(receiptId: ReceiptId): ToolReceipt | undefined {
    // Check active first
    const active = this.activeReceipts.get(receiptId);
    if (active) return active;
    // Then check completed
    return this.receipts.find((r) => r.id === receiptId);
  }

  /**
   * Get count of currently active (in-progress) receipts.
   */
  getActiveCount(): number {
    return this.activeReceipts.size;
  }

  /**
   * Get the tool with the most executions.
   */
  getMostUsedTool(): { toolName: string; count: number } | null {
    let max: { toolName: string; count: number } | null = null;
    for (const [toolName, count] of this.toolCounts) {
      if (!max || count > max.count) {
        max = { toolName, count };
      }
    }
    return max;
  }

  /**
   * Get the slowest tool execution.
   */
  getSlowest(): ToolReceipt | null {
    let slowest: ToolReceipt | null = null;
    for (const r of this.receipts) {
      if (r.durationMs !== null && (!slowest || (slowest.durationMs ?? 0) < r.durationMs)) {
        slowest = r;
      }
    }
    return slowest;
  }

  /**
   * Get total estimated cost from all receipts.
   */
  getTotalEstimatedCost(): number {
    return this.receipts.reduce((sum, r) => sum + r.estimatedCostUsd, 0);
  }

  // ---------------------------------------------------------------------------
  // Formatting
  // ---------------------------------------------------------------------------

  /**
   * Format a receipt for display.
   */
  static formatReceipt(receipt: ToolReceipt, verbose: boolean = false): string {
    const statusIcon = ReceiptLog.statusIcon(receipt.status);
    const duration = receipt.durationMs !== null ? formatDuration(receipt.durationMs) : "…";

    const lines: string[] = [];
    lines.push(`${statusIcon} [${receipt.id.split("_").slice(0, 2).join("_")}] ${receipt.toolName} — ${receipt.status} (${duration})`);

    if (verbose) {
      lines.push(`    Started: ${receipt.startedAt}`);
      if (receipt.endedAt) lines.push(`    Ended:   ${receipt.endedAt}`);
      if (receipt.outputSummary) lines.push(`    Output:  ${receipt.outputSummary}`);
      if (receipt.exitCode !== null) lines.push(`    Exit:    ${receipt.exitCode}`);
      if (receipt.wasBlocked) lines.push(`    Blocked: ${receipt.blockReason}`);
      if (receipt.permissionGranted) lines.push(`    Permission: granted by user`);
      if (receipt.resultSizeBytes !== null) lines.push(`    Size:    ${formatBytes(receipt.resultSizeBytes)}`);

      // Format input args (compact)
      const inputKeys = Object.keys(receipt.input);
      if (inputKeys.length > 0) {
        const inputPreview = inputKeys
          .map((k) => {
            const val = receipt.input[k];
            const str = typeof val === "string" ? val : JSON.stringify(val);
            return `${k}: ${truncateOutput(str, 60)}`;
          })
          .join(", ");
        lines.push(`    Input:   ${inputPreview}`);
      }
    }

    return lines.join("\n");
  }

  /**
   * Get the status icon for a receipt status.
   */
  static statusIcon(status: ReceiptStatus): string {
    switch (status) {
      case "success": return "✅";
      case "error": return "❌";
      case "blocked": return "🚫";
      case "timeout": return "⏱️";
      case "cancelled": return "⏹️";
      default: return "❓";
    }
  }

  /**
   * Format the recent receipts as a displayable table.
   */
  formatRecentTable(count: number = 10): string {
    const recent = this.getRecent(count);
    if (recent.length === 0) {
      return "No tool execution receipts in this session.";
    }

    const lines: string[] = [];
    lines.push("╔══════════════════════════════════════════════════════════════════╗");
    lines.push("║                    Recent Tool Receipts                         ║");
    lines.push("╠══════════════════════════════════════════════════════════════════╣");
    lines.push("║ Status  Tool                Duration  Output                    ║");
    lines.push("╠─────────────────────────────────────────────────────────────────╣");

    for (const r of recent) {
      const icon = ReceiptLog.statusIcon(r.status);
      const tool = r.toolName.padEnd(18).substring(0, 18);
      const duration = r.durationMs !== null ? formatDuration(r.durationMs).padEnd(8) : "    …    ";
      const output = truncateOutput(r.outputSummary, 28).padEnd(28);
      lines.push(`║ ${icon}  ${tool} ${duration} ${output} ║`);
    }

    lines.push("╠══════════════════════════════════════════════════════════════════╣");

    // Summary row
    const total = this.getTotalCount();
    const success = this.statusCounts.success;
    const blocked = this.statusCounts.blocked;
    const errored = this.statusCounts.error;
    const avg = formatDuration(this.getAverageDurationMs());

    lines.push(`║ Total: ${String(total).padStart(4)}  Success: ${String(success).padStart(4)}  Blocked: ${String(blocked).padStart(3)}  Errors: ${String(errored).padStart(3)} ║`);
    lines.push(`║ Avg duration: ${avg.padEnd(49)} ║`);

    // Tool usage breakdown
    const byTool = Object.fromEntries(this.toolCounts);
    const toolEntries = Object.entries(byTool).sort((a, b) => b[1] - a[1]);
    if (toolEntries.length > 0) {
      lines.push("╠══════════════════════════════════════════════════════════════════╣");
      lines.push("║ Tool Usage                                                      ║");
      for (const [tool, count] of toolEntries) {
        const bar = "█".repeat(Math.min(Math.ceil(count / 2), 30));
        const row = `║   ${tool.padEnd(18)} ${String(count).padStart(4)}x ${bar.padEnd(30)} ║`;
        lines.push(row);
      }
    }

    lines.push("╚══════════════════════════════════════════════════════════════════╝");
    return lines.join("\n");
  }

  /**
   * Get a compact footer-friendly status string.
   */
  getFooterString(): string {
    const total = this.getTotalCount();
    const blocked = this.statusCounts.blocked;
    const active = this.getActiveCount();
    const parts = [`📋 ${total} receipts`];
    if (blocked > 0) parts.push(`🚫 ${blocked} blocked`);
    if (active > 0) parts.push(`⏳ ${active} active`);
    return parts.join(" | ");
  }

  // ---------------------------------------------------------------------------
  // State Management
  // ---------------------------------------------------------------------------

  /**
   * Reset the log for a new session.
   */
  reset(newSessionId: SessionId): void {
    this.sessionId = newSessionId;
    this.receipts = [];
    this.activeReceipts.clear();
    this.receiptCounter = 0;
    this.statusCounts = { success: 0, error: 0, blocked: 0, timeout: 0, cancelled: 0 };
    this.toolCounts.clear();
    this.totalSuccessDurationMs = 0;
    this.successCount = 0;
    this.totalDurationMs = 0;
  }

  /**
   * Serialize the log state for session persistence.
   * Only serializes in-memory receipts (not cumulative counters for evicted ones).
   */
  serialize(): {
    sessionId: string;
    receipts: ToolReceipt[];
    receiptCounter: number;
    statusCounts: Record<ReceiptStatus, number>;
    toolCounts: Record<string, number>;
    totalSuccessDurationMs: number;
    successCount: number;
    totalDurationMs: number;
  } {
    return {
      sessionId: this.sessionId,
      receipts: this.receipts,
      receiptCounter: this.receiptCounter,
      statusCounts: { ...this.statusCounts },
      toolCounts: Object.fromEntries(this.toolCounts),
      totalSuccessDurationMs: this.totalSuccessDurationMs,
      successCount: this.successCount,
      totalDurationMs: this.totalDurationMs,
    };
  }

  /**
   * Restore log state from serialized data.
   */
  static deserialize(data: ReturnType<ReceiptLog["serialize"]>): ReceiptLog {
    const log = new ReceiptLog(data.sessionId);
    log.receipts = data.receipts;
    log.receiptCounter = data.receiptCounter;
    log.statusCounts = data.statusCounts;
    log.toolCounts = new Map(Object.entries(data.toolCounts));
    log.totalSuccessDurationMs = data.totalSuccessDurationMs;
    log.successCount = data.successCount;
    log.totalDurationMs = data.totalDurationMs;
    return log;
  }
}

// =============================================================================
// Helper Functions
// =============================================================================

/**
 * Truncate a string to a maximum length, adding ellipsis if truncated.
 */
function truncateOutput(text: string, maxLength: number): string {
  if (!text) return "";
  if (text.length <= maxLength) return text;
  return text.substring(0, maxLength - 3) + "...";
}

/**
 * Format a duration in milliseconds to a human-readable string.
 */
function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.floor((ms % 60_000) / 1000);
  return `${minutes}m${seconds}s`;
}

/**
 * Format a byte count to a human-readable string.
 */
function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  const value = bytes / Math.pow(1024, i);
  return `${value.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

// =============================================================================
// Receipt Builder (fluent API for complex scenarios)
// =============================================================================

/**
 * Fluent builder for constructing receipts step-by-step.
 *
 * Usage:
 *   const receipt = ReceiptBuilder.create(log)
 *     .forTool("bash")
 *     .withInput({ command: "zig build" })
 *     .start();
 *   // ... execute ...
 *   receipt.complete("success", "Build OK");
 */
export class ReceiptBuilder {
  private log: ReceiptLog;
  private toolName: string = "";
  private input: Record<string, unknown> = {};
  private wasBlocked: boolean = false;
  private blockReason: string | null = null;
  private permissionGranted: boolean = false;

  private constructor(log: ReceiptLog) {
    this.log = log;
  }

  /** Create a new builder */
  static create(log: ReceiptLog): ReceiptBuilder {
    return new ReceiptBuilder(log);
  }

  /** Set the tool name */
  forTool(name: string): ReceiptBuilder {
    this.toolName = name;
    return this;
  }

  /** Set the input arguments */
  withInput(input: Record<string, unknown>): ReceiptBuilder {
    this.input = input;
    return this;
  }

  /** Mark as blocked */
  blocked(reason: string): ReceiptBuilder {
    this.wasBlocked = true;
    this.blockReason = reason;
    return this;
  }

  /** Mark permission as granted */
  granted(): ReceiptBuilder {
    this.permissionGranted = true;
    this.wasBlocked = false;
    this.blockReason = null;
    return this;
  }

  /** Start the receipt (returns a completable handle) */
  start(): ReceiptHandle {
    const receipt = this.log.startReceipt(this.toolName, {
      input: this.input,
      wasBlocked: this.wasBlocked,
      blockReason: this.blockReason,
      permissionGranted: this.permissionGranted,
    });
    return new ReceiptHandle(this.log, receipt.id);
  }

  /** Start and immediately complete (for instantaneous or pre-completed operations) */
  complete(status: ReceiptStatus, outputSummary: string = ""): ToolReceipt | null {
    const handle = this.start();
    return handle.complete(status, outputSummary);
  }
}

/**
 * Handle for a started receipt that needs to be completed later.
 */
export class ReceiptHandle {
  private log: ReceiptLog;
  private receiptId: ReceiptId;

  constructor(log: ReceiptLog, receiptId: ReceiptId) {
    this.log = log;
    this.receiptId = receiptId;
  }

  /** Get the receipt ID */
  get id(): ReceiptId {
    return this.receiptId;
  }

  /** Complete the receipt */
  complete(
    status: ReceiptStatus,
    outputSummary: string = "",
    options?: {
      exitCode?: number | null;
      resultSizeBytes?: number | null;
      estimatedCostUsd?: number;
    }
  ): ToolReceipt | null {
    return this.log.endReceipt(this.receiptId, {
      status,
      outputSummary,
      exitCode: options?.exitCode,
      resultSizeBytes: options?.resultSizeBytes,
      estimatedCostUsd: options?.estimatedCostUsd,
    });
  }

  /** Complete with success */
  success(
    outputSummary: string = "",
    options?: {
      exitCode?: number | null;
      resultSizeBytes?: number | null;
    }
  ): ToolReceipt | null {
    return this.complete("success", outputSummary, options);
  }

  /** Complete with error */
  error(
    outputSummary: string = "",
    exitCode?: number
  ): ToolReceipt | null {
    return this.complete("error", outputSummary, { exitCode: exitCode ?? 1 });
  }

  /** Complete with timeout */
  timeout(outputSummary: string = ""): ToolReceipt | null {
    return this.complete("timeout", outputSummary);
  }

  /** Mark permission as granted on the underlying receipt */
  grantPermission(): void {
    this.log.markPermissionGranted(this.receiptId);
  }
}
