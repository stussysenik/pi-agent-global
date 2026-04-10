/**
 * footer.ts — Footer status line manager for the claude-code-bridge extension.
 *
 * Renders a compact, real-time status line at the bottom of the Pi TUI
 * showing provider, model, cost, receipt count, turn count, active DSL
 * domain, and session run state. Supports color-coded states and
 * configurable formatting.
 */
import type {
    FooterStatus,
    SessionRunState,
} from "./types";

// =============================================================================
// Color/formatting codes (ANSI escape sequences)
// =============================================================================

const ANSI = {
    reset: "\x1b[0m",
    bold: "\x1b[1m",
    dim: "\x1b[2m",
    italic: "\x1b[3m",
    underline: "\x1b[4m",

    // Foreground colors
    black: "\x1b[30m",
    red: "\x1b[31m",
    green: "\x1b[32m",
    yellow: "\x1b[33m",
    blue: "\x1b[34m",
    magenta: "\x1b[35m",
    cyan: "\x1b[36m",
    white: "\x1b[37m",

    // Bright foreground colors
    brightRed: "\x1b[91m",
    brightGreen: "\x1b[92m",
    brightYellow: "\x1b[93m",
    brightBlue: "\x1b[94m",
    brightMagenta: "\x1b[95m",
    brightCyan: "\x1b[96m",
    brightWhite: "\x1b[97m",
} as const;

// =============================================================================
// Run state indicators
// =============================================================================

const STATE_ICONS: Record<SessionRunState, { icon: string; color: string }> = {
    idle: { icon: "●", color: ANSI.green },
    streaming: { icon: "◉", color: ANSI.cyan },
    compacting: { icon: "⟳", color: ANSI.yellow },
    shutdown: { icon: "○", color: ANSI.dim },
};

// =============================================================================
// Configuration
// =============================================================================

export interface FooterConfig {
    /** Whether to use ANSI color codes (default: true) */
    useColors: boolean;
    /** Maximum width of the footer line (0 = no limit) */
    maxWidth: number;
    /** Which sections to show */
    sections: {
        state: boolean;
        provider: boolean;
        cost: boolean;
        receipts: boolean;
        turns: boolean;
        domain: boolean;
        context: boolean;
    };
    /** Separator between sections */
    separator: string;
}

const DEFAULT_FOOTER_CONFIG: FooterConfig = {
    useColors: true,
    maxWidth: 0,
    sections: {
        state: true,
        provider: true,
        cost: true,
        receipts: true,
        turns: true,
        domain: true,
        context: true,
    },
    separator: " │ ",
};

// =============================================================================
// FooterManager class
// =============================================================================

export class FooterManager {
    private config: FooterConfig;
    private lastStatus: FooterStatus | null = null;
    private lastRender: string = "";
    private updateCount: number = 0;
    private lastUpdateTime: number = 0;

    constructor(config?: Partial<FooterConfig>) {
        this.config = { ...DEFAULT_FOOTER_CONFIG, ...config };
        if (config?.sections) {
            this.config.sections = { ...DEFAULT_FOOTER_CONFIG.sections, ...config.sections };
        }
    }

    /**
     * Update the footer with new status data.
     * Called whenever the session state changes (cost update, receipt added, etc.)
     */
    update(status: FooterStatus): void {
        this.lastStatus = status;
        this.updateCount++;
        this.lastUpdateTime = Date.now();
    }

    /**
     * Render the footer status line.
     * Called by Pi's footer rendering loop.
     */
    render(status?: FooterStatus): string {
        const data = status ?? this.lastStatus;
        if (!data) {
            return this.colorize(ANSI.dim, "claude-code-bridge: awaiting session...");
        }

        const parts: string[] = [];

        // State indicator
        if (this.config.sections.state) {
            parts.push(this.renderState(data.runState));
        }

        // Provider / Model
        if (this.config.sections.provider) {
            parts.push(this.renderProvider(data.provider, data.model));
        }

        // Cost
        if (this.config.sections.cost) {
            parts.push(this.renderCost(data.costUsd));
        }

        // Receipts
        if (this.config.sections.receipts) {
            parts.push(this.renderReceipts(data.receiptCount));
        }

        // Turns
        if (this.config.sections.turns) {
            parts.push(this.renderTurns(data.turnCount));
        }

        // Active domain
        if (this.config.sections.domain && data.activeDomain) {
            parts.push(this.renderDomain(data.activeDomain));
        }

        // Context usage
        if (this.config.sections.context && data.contextPercent != null) {
            parts.push(this.renderContext(data.contextPercent));
        }

        const line = parts.join(this.config.separator);

        // Apply max width constraint
        if (this.config.maxWidth > 0 && line.length > this.config.maxWidth) {
            this.lastRender = line.slice(0, this.config.maxWidth - 1) + "…";
        } else {
            this.lastRender = line;
        }

        return this.lastRender;
    }

    /**
     * Get the last rendered footer string without re-rendering.
     */
    getLastRender(): string {
        return this.lastRender;
    }

    /**
     * Get the current status data.
     */
    getStatus(): FooterStatus | null {
        return this.lastStatus;
    }

    /**
     * Get footer manager statistics.
     */
    getStats(): {
        updateCount: number;
        lastUpdateTime: number;
        timeSinceLastUpdate: number;
    } {
        return {
            updateCount: this.updateCount,
            lastUpdateTime: this.lastUpdateTime,
            timeSinceLastUpdate: this.lastUpdateTime > 0
                ? Date.now() - this.lastUpdateTime
                : -1,
        };
    }

    /**
     * Update footer configuration at runtime.
     */
    configure(config: Partial<FooterConfig>): void {
        this.config = { ...this.config, ...config };
        if (config.sections) {
            this.config.sections = { ...this.config.sections, ...config.sections };
        }
    }

    /**
     * Reset the footer state.
     */
    reset(): void {
        this.lastStatus = null;
        this.lastRender = "";
        this.updateCount = 0;
        this.lastUpdateTime = 0;
    }

    /**
     * Render a compact single-line summary suitable for Pi's footer.
     */
    renderCompact(status?: FooterStatus): string {
        const data = status ?? this.lastStatus;
        if (!data) return "";

        const stateIcon = STATE_ICONS[data.runState]?.icon ?? "·";
        const cost = formatCostCompact(data.costUsd);
        const provider = this.shortenProvider(data.provider);
        const model = this.shortenModel(data.model);

        return `${stateIcon} ${provider}/${model} ${cost}`;
    }

    /**
     * Render a detailed multi-line footer (for /session or debug).
     */
    renderDetailed(status?: FooterStatus): string {
        const data = status ?? this.lastStatus;
        if (!data) return "(no status data available)";

        const lines: string[] = [];
        lines.push(`  State:    ${data.runState}`);
        lines.push(`  Provider: ${data.provider}`);
        lines.push(`  Model:    ${data.model}`);
        lines.push(`  Cost:     $${data.costUsd.toFixed(4)}`);
        lines.push(`  Receipts: ${data.receiptCount}`);
        lines.push(`  Turns:    ${data.turnCount}`);
        if (data.activeDomain) {
            lines.push(`  Domain:   ${data.activeDomain}`);
        }
        if (data.contextPercent != null) {
            lines.push(`  Context:  ${data.contextPercent.toFixed(1)}%`);
        }
        lines.push(`  Updates:  ${this.updateCount}`);

        return lines.join("\n");
    }

    // =========================================================================
    // Section renderers
    // =========================================================================

    private renderState(runState: SessionRunState): string {
        const { icon, color } = STATE_ICONS[runState] ?? { icon: "·", color: "" };
        return this.colorize(color, icon);
    }

    private renderProvider(provider: string, model: string): string {
        if (provider === "unknown" && model === "unknown") {
            return this.colorize(ANSI.dim, "no provider");
        }

        const shortProvider = this.shortenProvider(provider);
        const shortModel = this.shortenModel(model);
        const label = `${shortProvider}/${shortModel}`;
        return this.colorize(ANSI.bold, label);
    }

    private renderCost(costUsd: number): string {
        if (costUsd <= 0) {
            return this.colorize(ANSI.dim, "$0.00");
        }

        const formatted = formatCostCompact(costUsd);
        const color = costUsd < 0.10
            ? ANSI.green
            : costUsd < 1.00
                ? ANSI.yellow
                : costUsd < 5.00
                    ? ANSI.brightYellow
                    : ANSI.brightRed;

        return this.colorize(color, formatted);
    }

    private renderReceipts(count: number): string {
        const label = `${count} rcpt${count !== 1 ? "s" : ""}`;
        return this.colorize(ANSI.dim, label);
    }

    private renderTurns(count: number): string {
        const label = `${count} turn${count !== 1 ? "s" : ""}`;
        return this.colorize(ANSI.dim, label);
    }

    private renderDomain(domain: string): string {
        return this.colorize(ANSI.magenta, `◈ ${domain}`);
    }

    private renderContext(percent: number): string {
        const color = percent < 50
            ? ANSI.green
            : percent < 75
                ? ANSI.yellow
                : percent < 90
                    ? ANSI.brightYellow
                    : ANSI.brightRed;

        const bar = this.renderProgressBar(percent, 8);
        return this.colorize(color, `ctx ${bar} ${percent.toFixed(0)}%`);
    }

    // =========================================================================
    // Formatting helpers
    // =========================================================================

    private renderProgressBar(percent: number, width: number): string {
        const filled = Math.round((percent / 100) * width);
        const empty = width - filled;

        if (filled >= width) {
            return "█".repeat(width);
        }

        const fill = "█".repeat(Math.max(0, filled));
        const gap = "░".repeat(Math.max(0, empty));
        return `${fill}${gap}`;
    }

    private shortenProvider(provider: string): string {
        const shortenings: Record<string, string> = {
            anthropic: "anthropic",
            openai: "openai",
            openrouter: "or",
            google: "google",
            glm: "glm",
            moonshot: "moonshot",
            deepseek: "deepseek",
            unknown: "—",
        };
        return shortenings[provider.toLowerCase()] ?? provider.slice(0, 10);
    }

    private shortenModel(model: string): string {
        if (model === "unknown") return "—";

        // Common shortenings
        const shortenings: Record<string, string> = {
            "claude-sonnet-4-20250514": "sonnet-4",
            "claude-opus-4-20250514": "opus-4",
            "claude-3-5-sonnet-20241022": "sonnet-3.5",
            "claude-3-5-haiku-20241022": "haiku-3.5",
            "claude-3-opus-20240229": "opus-3",
            "gpt-4o": "gpt-4o",
            "gpt-4o-mini": "gpt-4o-mini",
            "gpt-4-turbo": "gpt-4-turbo",
            "glm-5.1": "glm-5.1",
            "glm-4-plus": "glm-4+",
            "glm-4": "glm-4",
            "glm-4-flash": "glm-4f",
            "gemini-2.0-flash": "gemini-2f",
            "gemini-2.0-flash-lite": "gemini-2fl",
            "gemini-1.5-pro": "gemini-1.5p",
            "gemini-1.5-flash": "gemini-1.5f",
            "moonshot-v1-8k": "kimi-8k",
            "moonshot-v1-32k": "kimi-32k",
            "moonshot-v1-128k": "kimi-128k",
            "kimi-latest": "kimi",
            "deepseek-chat": "ds-chat",
            "deepseek-reasoner": "ds-r1",
            "o1": "o1",
            "o1-mini": "o1-mini",
            "o3-mini": "o3-mini",
        };

        if (shortenings[model]) return shortenings[model];

        // If model name is long, truncate it
        if (model.length > 14) {
            return model.slice(0, 13) + "…";
        }

        return model;
    }

    private colorize(color: string, text: string): string {
        if (!this.config.useColors || !color) return text;
        return `${color}${text}${ANSI.reset}`;
    }
}

// =============================================================================
// Standalone formatting functions
// =============================================================================

/**
 * Format a cost value compactly for the footer.
 * Shows appropriate precision based on magnitude.
 */
export function formatCostCompact(costUsd: number): string {
    if (costUsd <= 0) return "$0.00";
    if (costUsd < 0.01) return `$${costUsd.toFixed(4)}`;
    if (costUsd < 1.00) return `$${costUsd.toFixed(3)}`;
    if (costUsd < 100.00) return `$${costUsd.toFixed(2)}`;
    return `$${costUsd.toFixed(0)}`;
}

/**
 * Format the footer as a simple string without ANSI codes.
 * Useful for logging or when the terminal doesn't support colors.
 */
export function formatFooterPlain(status: FooterStatus): string {
    const parts: string[] = [];

    parts.push(`[${status.runState}]`);
    parts.push(`${status.provider}/${status.model}`);
    parts.push(formatCostCompact(status.costUsd));
    parts.push(`${status.receiptCount} rcpts`);
    parts.push(`${status.turnCount} turns`);

    if (status.activeDomain) {
        parts.push(`◈ ${status.activeDomain}`);
    }

    if (status.contextPercent != null) {
        parts.push(`ctx ${status.contextPercent.toFixed(0)}%`);
    }

    return parts.join(" │ ");
}

/**
 * Build a minimal FooterStatus from partial data.
 * Fills in defaults for missing fields.
 */
export function buildFooterStatus(partial: Partial<FooterStatus>): FooterStatus {
    return {
        provider: partial.provider ?? "unknown",
        model: partial.model ?? "unknown",
        costUsd: partial.costUsd ?? 0,
        receiptCount: partial.receiptCount ?? 0,
        turnCount: partial.turnCount ?? 0,
        activeDomain: partial.activeDomain ?? null,
        runState: partial.runState ?? "idle",
        contextPercent: partial.contextPercent ?? null,
    };
}
