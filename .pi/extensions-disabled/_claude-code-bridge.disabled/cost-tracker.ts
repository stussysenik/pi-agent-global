/**
 * Cost Tracker for the claude-code-bridge extension.
 *
 * Tracks token usage and estimated costs per-turn and cumulatively
 * across the session. Supports multiple providers with different
 * pricing, cost breakdowns by model/provider, and integration
 * with the footer status line.
 *
 * Cost estimates use per-million-token pricing. The tracker is
 * designed to be called from `message_end` and `turn_end` events.
 */
import type {
  TokenUsage,
  TurnCost,
  CostReport,
  SessionId,
} from "./types.js";

// =============================================================================
// Pricing Tables (USD per 1M tokens)
// =============================================================================

/** Per-model pricing configuration */
interface ModelPricing {
  /** Cost per 1M input tokens */
  input: number;
  /** Cost per 1M output tokens */
  output: number;
  /** Cost per 1M cache read tokens */
  cacheRead: number;
  /** Cost per 1M cache write tokens */
  cacheWrite: number;
}

/**
 * Known model pricing (USD per 1M tokens).
 * These are approximate and should be updated as pricing changes.
 * Models not listed default to zero cost (user can configure multipliers).
 */
const MODEL_PRICING: Record<string, ModelPricing> = {
  // GLM models (Zhipu AI via OpenRouter)
  "glm-5.1": { input: 0.10, output: 0.30, cacheRead: 0.02, cacheWrite: 0.05 },
  "glm-4-plus": { input: 0.15, output: 0.40, cacheRead: 0.03, cacheWrite: 0.06 },
  "glm-4": { input: 0.10, output: 0.30, cacheRead: 0.02, cacheWrite: 0.05 },
  "glm-4-flash": { input: 0.01, output: 0.03, cacheRead: 0.002, cacheWrite: 0.005 },

  // Claude models (Anthropic)
  "claude-sonnet-4-20250514": { input: 3.0, output: 15.0, cacheRead: 0.30, cacheWrite: 3.75 },
  "claude-opus-4-20250514": { input: 15.0, output: 75.0, cacheRead: 1.50, cacheWrite: 18.75 },
  "claude-3-5-sonnet-20241022": { input: 3.0, output: 15.0, cacheRead: 0.30, cacheWrite: 3.75 },
  "claude-3-5-haiku-20241022": { input: 0.80, output: 4.0, cacheRead: 0.08, cacheWrite: 1.0 },
  "claude-3-opus-20240229": { input: 15.0, output: 75.0, cacheRead: 1.50, cacheWrite: 18.75 },

  // OpenAI models
  "gpt-4o": { input: 2.50, output: 10.0, cacheRead: 1.25, cacheWrite: 2.50 },
  "gpt-4o-mini": { input: 0.15, output: 0.60, cacheRead: 0.075, cacheWrite: 0.15 },
  "gpt-4-turbo": { input: 10.0, output: 30.0, cacheRead: 5.0, cacheWrite: 10.0 },
  "o1": { input: 15.0, output: 60.0, cacheRead: 7.50, cacheWrite: 15.0 },
  "o1-mini": { input: 3.0, output: 12.0, cacheRead: 1.50, cacheWrite: 3.0 },
  "o3-mini": { input: 1.10, output: 4.40, cacheRead: 0.55, cacheWrite: 1.10 },

  // Google models
  "gemini-2.0-flash": { input: 0.10, output: 0.40, cacheRead: 0.025, cacheWrite: 0.10 },
  "gemini-2.0-flash-lite": { input: 0.075, output: 0.30, cacheRead: 0.019, cacheWrite: 0.075 },
  "gemini-1.5-pro": { input: 1.25, output: 5.0, cacheRead: 0.3125, cacheWrite: 1.25 },
  "gemini-1.5-flash": { input: 0.075, output: 0.30, cacheRead: 0.019, cacheWrite: 0.075 },

  // Kimi / Moonshot
  "moonshot-v1-8k": { input: 0.50, output: 0.50, cacheRead: 0.05, cacheWrite: 0.10 },
  "moonshot-v1-32k": { input: 1.00, output: 1.00, cacheRead: 0.10, cacheWrite: 0.20 },
  "moonshot-v1-128k": { input: 2.00, output: 2.00, cacheRead: 0.20, cacheWrite: 0.40 },
  "kimi-latest": { input: 0.60, output: 0.60, cacheRead: 0.06, cacheWrite: 0.12 },

  // DeepSeek
  "deepseek-chat": { input: 0.14, output: 0.28, cacheRead: 0.014, cacheWrite: 0.07 },
  "deepseek-reasoner": { input: 0.55, output: 2.19, cacheRead: 0.055, cacheWrite: 0.28 },

  // Default fallback for unknown models
  "_default": { input: 0.50, output: 1.50, cacheRead: 0.10, cacheWrite: 0.25 },
};

/** Provider-level pricing overrides */
const PROVIDER_MULTIPLIERS: Record<string, number> = {
  "openrouter": 1.0,
  "anthropic": 1.0,
  "openai": 1.0,
  "google": 1.0,
  "moonshot": 1.0,
};

// =============================================================================
// Cost Calculator
// =============================================================================

/**
 * Calculate the cost for a given token usage and model.
 */
function calculateTurnCost(
  tokens: TokenUsage,
  modelId: string,
  providerName?: string,
  customMultipliers?: Record<string, number>
): Omit<TurnCost, "turnIndex" | "timestamp" | "model" | "provider"> {
  // Resolve pricing — try exact match, then prefix match, then default
  let pricing = MODEL_PRICING[modelId];
  if (!pricing) {
    // Try matching by prefix (e.g., "glm-5.1-..." matches "glm-5.1")
    for (const key of Object.keys(MODEL_PRICING)) {
      if (modelId.startsWith(key)) {
        pricing = MODEL_PRICING[key];
        break;
      }
    }
  }
  if (!pricing) {
    pricing = MODEL_PRICING["_default"];
  }

  // Apply provider multiplier
  let multiplier = 1.0;
  if (providerName && PROVIDER_MULTIPLIERS[providerName]) {
    multiplier = PROVIDER_MULTIPLIERS[providerName];
  }
  if (customMultipliers && customMultipliers[modelId]) {
    multiplier *= customMultipliers[modelId];
  }

  const inputCostUsd = (tokens.inputTokens / 1_000_000) * pricing.input * multiplier;
  const outputCostUsd = (tokens.outputTokens / 1_000_000) * pricing.output * multiplier;
  const cacheReadCostUsd = (tokens.cacheReadTokens / 1_000_000) * pricing.cacheRead * multiplier;
  const cacheWriteCostUsd = (tokens.cacheWriteTokens / 1_000_000) * pricing.cacheWrite * multiplier;
  const totalCostUsd = inputCostUsd + outputCostUsd + cacheReadCostUsd + cacheWriteCostUsd;

  return {
    tokens,
    inputCostUsd,
    outputCostUsd,
    cacheReadCostUsd,
    cacheWriteCostUsd,
    totalCostUsd,
  };
}

// =============================================================================
// Empty Token Usage
// =============================================================================

/** Create a zero-valued TokenUsage */
function emptyTokenUsage(): TokenUsage {
  return {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reasoningTokens: 0,
  };
}

/** Add two TokenUsage objects together */
function addTokenUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
    reasoningTokens: a.reasoningTokens + b.reasoningTokens,
  };
}

// =============================================================================
// Cost Tracker Class
// =============================================================================

/**
 * Tracks token usage and costs across a Pi session.
 *
 * Usage:
 *   const tracker = new CostTracker(sessionId);
 *   tracker.recordTurn(tokens, model, provider);
 *   const report = tracker.getReport();
 *   const total = tracker.getTotalCost();
 */
export class CostTracker {
  private sessionId: SessionId;
  private turns: TurnCost[] = [];
  private cumulativeTokens: TokenUsage = emptyTokenUsage();
  private cumulativeCostUsd: number = 0;
  private customMultipliers: Record<string, number>;
  private costByProvider: Map<string, number> = new Map();
  private costByModel: Map<string, number> = new Map();
  private currentTurnIndex: number = 0;

  constructor(
    sessionId: SessionId,
    customMultipliers: Record<string, number> = {}
  ) {
    this.sessionId = sessionId;
    this.customMultipliers = customMultipliers;
  }

  // ---------------------------------------------------------------------------
  // Recording
  // ---------------------------------------------------------------------------

  /**
   * Record token usage for a completed turn.
   *
   * @param tokens - Token usage for this turn
   * @param modelId - Model identifier (e.g., "glm-5.1")
   * @param providerName - Provider name (e.g., "openrouter")
   * @returns The recorded TurnCost entry
   */
  recordTurn(
    tokens: TokenUsage,
    modelId: string,
    providerName: string = "unknown"
  ): TurnCost {
    const costData = calculateTurnCost(
      tokens,
      modelId,
      providerName,
      this.customMultipliers
    );

    const turn: TurnCost = {
      turnIndex: this.currentTurnIndex,
      timestamp: new Date().toISOString(),
      ...costData,
      model: modelId,
      provider: providerName,
    };

    this.turns.push(turn);
    this.currentTurnIndex++;

    // Update cumulative totals
    this.cumulativeTokens = addTokenUsage(this.cumulativeTokens, tokens);
    this.cumulativeCostUsd += turn.totalCostUsd;

    // Update per-provider tracking
    const currentProviderCost = this.costByProvider.get(providerName) || 0;
    this.costByProvider.set(providerName, currentProviderCost + turn.totalCostUsd);

    // Update per-model tracking
    const currentModelCost = this.costByModel.get(modelId) || 0;
    this.costByModel.set(modelId, currentModelCost + turn.totalCostUsd);

    return turn;
  }

  /**
   * Record token usage extracted from an LLM response message.
   * Handles various message formats to extract token counts.
   */
  recordFromMessage(
    message: any,
    modelId: string,
    providerName: string = "unknown"
  ): TurnCost | null {
    const tokens = extractTokensFromMessage(message);
    if (!tokens) return null;
    return this.recordTurn(tokens, modelId, providerName);
  }

  // ---------------------------------------------------------------------------
  // Queries
  // ---------------------------------------------------------------------------

  /** Get the full cost report for this session */
  getReport(): CostReport {
    let mostExpensive: TurnCost | null = null;
    for (const turn of this.turns) {
      if (!mostExpensive || turn.totalCostUsd > mostExpensive.totalCostUsd) {
        mostExpensive = turn;
      }
    }

    return {
      sessionId: this.sessionId,
      turns: [...this.turns],
      totalTokens: { ...this.cumulativeTokens },
      totalCostUsd: this.cumulativeCostUsd,
      mostExpensiveTurn: mostExpensive,
      byProvider: Object.fromEntries(this.costByProvider),
      byModel: Object.fromEntries(this.costByModel),
    };
  }

  /** Get the total cost in USD for this session */
  getTotalCost(): number {
    return this.cumulativeCostUsd;
  }

  /** Get the total token usage for this session */
  getTotalTokens(): TokenUsage {
    return { ...this.cumulativeTokens };
  }

  /** Get the number of turns recorded */
  getTurnCount(): number {
    return this.turns.length;
  }

  /** Get the last recorded turn cost */
  getLastTurn(): TurnCost | null {
    return this.turns.length > 0 ? this.turns[this.turns.length - 1] : null;
  }

  /** Get cost for a specific turn by index */
  getTurn(index: number): TurnCost | null {
    return this.turns[index] || null;
  }

  /** Get average cost per turn */
  getAverageCostPerTurn(): number {
    if (this.turns.length === 0) return 0;
    return this.cumulativeCostUsd / this.turns.length;
  }

  /** Get average tokens per turn */
  getAverageTokensPerTurn(): TokenUsage {
    if (this.turns.length === 0) return emptyTokenUsage();
    const n = this.turns.length;
    return {
      inputTokens: Math.round(this.cumulativeTokens.inputTokens / n),
      outputTokens: Math.round(this.cumulativeTokens.outputTokens / n),
      cacheReadTokens: Math.round(this.cumulativeTokens.cacheReadTokens / n),
      cacheWriteTokens: Math.round(this.cumulativeTokens.cacheWriteTokens / n),
      reasoningTokens: Math.round(this.cumulativeTokens.reasoningTokens / n),
    };
  }

  /** Check if the session cost exceeds a budget threshold */
  exceedsBudget(budgetUsd: number): boolean {
    return this.cumulativeCostUsd >= budgetUsd;
  }

  // ---------------------------------------------------------------------------
  // Formatting
  // ---------------------------------------------------------------------------

  /** Format a cost as a human-readable string */
  static formatCost(usd: number): string {
    if (usd < 0.001) return "$0.000";
    if (usd < 0.01) return `$${usd.toFixed(4)}`;
    if (usd < 1.0) return `$${usd.toFixed(3)}`;
    return `$${usd.toFixed(2)}`;
  }

  /** Format token usage as a human-readable string */
  static formatTokens(tokens: TokenUsage): string {
    const parts: string[] = [];
    if (tokens.inputTokens > 0) parts.push(`in:${tokens.inputTokens.toLocaleString()}`);
    if (tokens.outputTokens > 0) parts.push(`out:${tokens.outputTokens.toLocaleString()}`);
    if (tokens.cacheReadTokens > 0) parts.push(`cache_r:${tokens.cacheReadTokens.toLocaleString()}`);
    if (tokens.cacheWriteTokens > 0) parts.push(`cache_w:${tokens.cacheWriteTokens.toLocaleString()}`);
    if (tokens.reasoningTokens > 0) parts.push(`reason:${tokens.reasoningTokens.toLocaleString()}`);
    return parts.length > 0 ? parts.join(" ") : "0 tokens";
  }

  /** Get a short one-line cost summary */
  getShortSummary(): string {
    return `${CostTracker.formatCost(this.cumulativeCostUsd)} | ${this.turns.length} turns | ${CostTracker.formatTokens(this.cumulativeTokens)}`;
  }

  /** Get a detailed multi-line cost breakdown */
  getDetailedBreakdown(): string {
    const lines: string[] = [];
    const report = this.getReport();

    lines.push("╔══════════════════════════════════════════════════════════╗");
    lines.push("║                   Cost Breakdown                        ║");
    lines.push("╠══════════════════════════════════════════════════════════╣");
    lines.push(`║ Session: ${this.sessionId.substring(0, 48).padEnd(48)} ║`);
    lines.push(`║ Total Cost: ${CostTracker.formatCost(report.totalCostUsd).padEnd(46)} ║`);
    lines.push(`║ Turns: ${String(report.turns.length).padEnd(49)} ║`);
    lines.push("╠══════════════════════════════════════════════════════════╣");
    lines.push("║ Token Usage                                             ║");
    lines.push(`║   Input:    ${String(report.totalTokens.inputTokens.toLocaleString()).padEnd(44)} ║`);
    lines.push(`║   Output:   ${String(report.totalTokens.outputTokens.toLocaleString()).padEnd(44)} ║`);
    lines.push(`║   Cache R:  ${String(report.totalTokens.cacheReadTokens.toLocaleString()).padEnd(44)} ║`);
    lines.push(`║   Cache W:  ${String(report.totalTokens.cacheWriteTokens.toLocaleString()).padEnd(44)} ║`);
    lines.push(`║   Reason:   ${String(report.totalTokens.reasoningTokens.toLocaleString()).padEnd(44)} ║`);

    // Per-model breakdown
    if (Object.keys(report.byModel).length > 0) {
      lines.push("╠══════════════════════════════════════════════════════════╣");
      lines.push("║ By Model                                                ║");
      for (const [model, cost] of Object.entries(report.byModel)) {
        const row = `║   ${model.substring(0, 30).padEnd(30)} ${CostTracker.formatCost(cost).padEnd(14)} ║`;
        lines.push(row);
      }
    }

    // Per-provider breakdown
    if (Object.keys(report.byProvider).length > 0) {
      lines.push("╠══════════════════════════════════════════════════════════╣");
      lines.push("║ By Provider                                             ║");
      for (const [provider, cost] of Object.entries(report.byProvider)) {
        const row = `║   ${provider.substring(0, 30).padEnd(30)} ${CostTracker.formatCost(cost).padEnd(14)} ║`;
        lines.push(row);
      }
    }

    // Most expensive turn
    if (report.mostExpensiveTurn) {
      const met = report.mostExpensiveTurn;
      lines.push("╠══════════════════════════════════════════════════════════╣");
      lines.push("║ Most Expensive Turn                                     ║");
      lines.push(`║   Turn #${String(met.turnIndex).padEnd(42)} ║`);
      lines.push(`║   Model:  ${met.model.substring(0, 44).padEnd(44)} ║`);
      lines.push(`║   Cost:   ${CostTracker.formatCost(met.totalCostUsd).padEnd(44)} ║`);
    }

    // Recent turns
    if (report.turns.length > 0) {
      lines.push("╠══════════════════════════════════════════════════════════╣");
      lines.push("║ Recent Turns                                            ║");
      const recentTurns = report.turns.slice(-5);
      for (const turn of recentTurns) {
        const row = `║   #${String(turn.turnIndex).padStart(3)} ${turn.model.substring(0, 20).padEnd(20)} ${CostTracker.formatCost(turn.totalCostUsd).padEnd(10)} ║`;
        lines.push(row);
      }
    }

    lines.push("╚══════════════════════════════════════════════════════════╝");
    return lines.join("\n");
  }

  /** Get a compact footer-friendly status string */
  getFooterString(): string {
    return `💰 ${CostTracker.formatCost(this.cumulativeCostUsd)}`;
  }

  // ---------------------------------------------------------------------------
  // State Management
  // ---------------------------------------------------------------------------

  /** Reset the tracker for a new session */
  reset(newSessionId: SessionId): void {
    this.sessionId = newSessionId;
    this.turns = [];
    this.cumulativeTokens = emptyTokenUsage();
    this.cumulativeCostUsd = 0;
    this.costByProvider.clear();
    this.costByModel.clear();
    this.currentTurnIndex = 0;
  }

  /** Serialize the tracker state for session persistence */
  serialize(): {
    sessionId: string;
    turns: TurnCost[];
    cumulativeTokens: TokenUsage;
    cumulativeCostUsd: number;
    costByProvider: Record<string, number>;
    costByModel: Record<string, number>;
    currentTurnIndex: number;
  } {
    return {
      sessionId: this.sessionId,
      turns: this.turns,
      cumulativeTokens: { ...this.cumulativeTokens },
      cumulativeCostUsd: this.cumulativeCostUsd,
      costByProvider: Object.fromEntries(this.costByProvider),
      costByModel: Object.fromEntries(this.costByModel),
      currentTurnIndex: this.currentTurnIndex,
    };
  }

  /** Restore tracker state from serialized data */
  static deserialize(data: ReturnType<CostTracker["serialize"]>): CostTracker {
    const tracker = new CostTracker(data.sessionId);
    tracker.turns = data.turns;
    tracker.cumulativeTokens = data.cumulativeTokens;
    tracker.cumulativeCostUsd = data.cumulativeCostUsd;
    tracker.costByProvider = new Map(Object.entries(data.costByProvider));
    tracker.costByModel = new Map(Object.entries(data.costByModel));
    tracker.currentTurnIndex = data.currentTurnIndex;
    return tracker;
  }
}

// =============================================================================
// Token Extraction Helpers
// =============================================================================

/**
 * Extract token usage from an LLM response message.
 * Handles various response formats from different providers.
 */
export function extractTokensFromMessage(message: any): TokenUsage | null {
  if (!message) return null;

  const tokens = emptyTokenUsage();

  // Try usage field (OpenAI/Anthropic standard)
  const usage = message.usage || message.meta?.usage || message.tokenUsage;
  if (usage) {
    tokens.inputTokens = usage.input_tokens || usage.promptTokens || usage.prompt_tokens || 0;
    tokens.outputTokens = usage.output_tokens || usage.completionTokens || usage.completion_tokens || 0;
    tokens.cacheReadTokens = usage.cache_read_input_tokens || usage.cacheReadTokens || 0;
    tokens.cacheWriteTokens = usage.cache_creation_input_tokens || usage.cacheWriteTokens || 0;

    // Reasoning tokens (o1/o3 models)
    tokens.reasoningTokens = usage.completion_tokens_details?.reasoning_tokens
      || usage.reasoningTokens
      || 0;

    // If inputTokens includes cache, subtract cache from input for accurate totals
    if (tokens.cacheReadTokens > 0 || tokens.cacheWriteTokens > 0) {
      // Anthropic reports input_tokens as total (including cache), so separate them
      if (tokens.cacheReadTokens > 0 && tokens.inputTokens > tokens.cacheReadTokens) {
        // Already separated by provider, keep as-is
      }
    }

    return hasAnyTokens(tokens) ? tokens : null;
  }

  // Try Anthropic-specific format in message content
  if (message.type === "assistant" && message.message?.usage) {
    const msgUsage = message.message.usage;
    tokens.inputTokens = msgUsage.input_tokens || 0;
    tokens.outputTokens = msgUsage.output_tokens || 0;
    tokens.cacheReadTokens = msgUsage.cache_read_input_tokens || 0;
    tokens.cacheWriteTokens = msgUsage.cache_creation_input_tokens || 0;
    return hasAnyTokens(tokens) ? tokens : null;
  }

  // Try nested in response body
  if (message.response?.usage) {
    return extractTokensFromMessage({ usage: message.response.usage });
  }

  // Try streaming chunk accumulation
  if (typeof message.inputTokens === "number" || typeof message.outputTokens === "number") {
    tokens.inputTokens = message.inputTokens || 0;
    tokens.outputTokens = message.outputTokens || 0;
    tokens.cacheReadTokens = message.cacheReadTokens || 0;
    tokens.cacheWriteTokens = message.cacheWriteTokens || 0;
    tokens.reasoningTokens = message.reasoningTokens || 0;
    return hasAnyTokens(tokens) ? tokens : null;
  }

  return null;
}

/**
 * Check if a TokenUsage has any non-zero values.
 */
function hasAnyTokens(tokens: TokenUsage): boolean {
  return (
    tokens.inputTokens > 0 ||
    tokens.outputTokens > 0 ||
    tokens.cacheReadTokens > 0 ||
    tokens.cacheWriteTokens > 0 ||
    tokens.reasoningTokens > 0
  );
}

/**
 * Estimate token count from text length.
 * Rough approximation: ~4 characters per token for English, ~2 for code.
 * Use as a fallback when actual token counts are unavailable.
 */
export function estimateTokensFromText(text: string): number {
  if (!text) return 0;
  // Average of English (~4 chars/token) and code (~2.5 chars/token)
  return Math.ceil(text.length / 3.2);
}
