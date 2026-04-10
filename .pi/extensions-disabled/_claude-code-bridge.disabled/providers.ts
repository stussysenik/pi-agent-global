/**
 * providers.ts — Provider registration for the claude-code-bridge extension.
 *
 * Registers and manages multiple LLM providers:
 *   - GLM 5.1 / GLM-4 series via OpenRouter
 *   - Claude (Anthropic) via direct API or OpenRouter
 *   - GPT-4o / o1 / o3-mini via OpenAI or OpenRouter
 *   - Gemini 2.0 via Google AI or OpenRouter
 *   - Moonshot (Kimi) via direct API or OpenRouter
 *   - DeepSeek via direct API or OpenRouter
 *
 * Includes fallback routing, health checking, API key detection,
 * and provider status tracking for the footer status line.
 */
import type {
    ApiType,
    BridgeConfig,
    BridgeEvent,
    FallbackConfig,
    ProviderInfo,
    ProviderModelInfo,
    ProviderStatus,
    SessionMeta,
} from "./types";

// =============================================================================
// Context passed from index.ts
// =============================================================================

export interface ProviderContext {
    config: BridgeConfig;
    sessionMeta: SessionMeta;
    emitEvent: (event: BridgeEvent) => void;
}

// =============================================================================
// Provider definitions
// =============================================================================

interface ProviderDefinition {
    name: string;
    displayName: string;
    apiType: ApiType;
    baseUrl: string;
    envKey: string;
    models: ProviderModelInfo[];
    openRouterId?: string;
}

const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";

const PROVIDER_DEFINITIONS: ProviderDefinition[] = [
    // ─── GLM (Zhipu AI) ──────────────────────────────────────────────────
    {
        name: "glm",
        displayName: "GLM (Zhipu AI)",
        apiType: "openrouter",
        baseUrl: OPENROUTER_BASE_URL,
        envKey: "OPENROUTER_API_KEY",
        openRouterId: "zhipu",
        models: [
            {
                id: "glm-5.1",
                name: "GLM 5.1",
                contextWindow: 128000,
                maxTokens: 16384,
                supportsReasoning: true,
                supportsImageInput: true,
                costPerMillion: { input: 0.80, output: 2.00, cacheRead: 0.40, cacheWrite: 0.80 },
            },
            {
                id: "glm-4-plus",
                name: "GLM-4 Plus",
                contextWindow: 128000,
                maxTokens: 4096,
                supportsReasoning: false,
                supportsImageInput: true,
                costPerMillion: { input: 2.50, output: 10.00, cacheRead: 1.25, cacheWrite: 2.50 },
            },
            {
                id: "glm-4",
                name: "GLM-4",
                contextWindow: 128000,
                maxTokens: 4096,
                supportsReasoning: false,
                supportsImageInput: true,
                costPerMillion: { input: 1.80, output: 6.00, cacheRead: 0.90, cacheWrite: 1.80 },
            },
            {
                id: "glm-4-flash",
                name: "GLM-4 Flash",
                contextWindow: 128000,
                maxTokens: 4096,
                supportsReasoning: false,
                supportsImageInput: true,
                costPerMillion: { input: 0.10, output: 0.10, cacheRead: 0.05, cacheWrite: 0.10 },
            },
        ],
    },

    // ─── Anthropic (Claude) ───────────────────────────────────────────────
    {
        name: "anthropic",
        displayName: "Anthropic (Claude)",
        apiType: "anthropic",
        baseUrl: "https://api.anthropic.com/v1",
        envKey: "ANTHROPIC_API_KEY",
        models: [
            {
                id: "claude-sonnet-4-20250514",
                name: "Claude Sonnet 4",
                contextWindow: 200000,
                maxTokens: 16384,
                supportsReasoning: true,
                supportsImageInput: true,
                costPerMillion: { input: 3.00, output: 15.00, cacheRead: 1.50, cacheWrite: 3.75 },
            },
            {
                id: "claude-opus-4-20250514",
                name: "Claude Opus 4",
                contextWindow: 200000,
                maxTokens: 16384,
                supportsReasoning: true,
                supportsImageInput: true,
                costPerMillion: { input: 15.00, output: 75.00, cacheRead: 7.50, cacheWrite: 18.75 },
            },
            {
                id: "claude-3-5-sonnet-20241022",
                name: "Claude 3.5 Sonnet",
                contextWindow: 200000,
                maxTokens: 8192,
                supportsReasoning: true,
                supportsImageInput: true,
                costPerMillion: { input: 3.00, output: 15.00, cacheRead: 1.50, cacheWrite: 3.75 },
            },
            {
                id: "claude-3-5-haiku-20241022",
                name: "Claude 3.5 Haiku",
                contextWindow: 200000,
                maxTokens: 8192,
                supportsReasoning: true,
                supportsImageInput: true,
                costPerMillion: { input: 0.80, output: 4.00, cacheRead: 0.40, cacheWrite: 1.00 },
            },
            {
                id: "claude-3-opus-20240229",
                name: "Claude 3 Opus",
                contextWindow: 200000,
                maxTokens: 4096,
                supportsReasoning: true,
                supportsImageInput: true,
                costPerMillion: { input: 15.00, output: 75.00, cacheRead: 7.50, cacheWrite: 18.75 },
            },
        ],
    },

    // ─── OpenAI (GPT) ─────────────────────────────────────────────────────
    {
        name: "openai",
        displayName: "OpenAI (GPT)",
        apiType: "openai",
        baseUrl: "https://api.openai.com/v1",
        envKey: "OPENAI_API_KEY",
        models: [
            {
                id: "gpt-4o",
                name: "GPT-4o",
                contextWindow: 128000,
                maxTokens: 16384,
                supportsReasoning: false,
                supportsImageInput: true,
                costPerMillion: { input: 2.50, output: 10.00, cacheRead: 1.25, cacheWrite: 2.50 },
            },
            {
                id: "gpt-4o-mini",
                name: "GPT-4o Mini",
                contextWindow: 128000,
                maxTokens: 16384,
                supportsReasoning: false,
                supportsImageInput: true,
                costPerMillion: { input: 0.15, output: 0.60, cacheRead: 0.075, cacheWrite: 0.15 },
            },
            {
                id: "gpt-4-turbo",
                name: "GPT-4 Turbo",
                contextWindow: 128000,
                maxTokens: 4096,
                supportsReasoning: false,
                supportsImageInput: true,
                costPerMillion: { input: 10.00, output: 30.00, cacheRead: 5.00, cacheWrite: 10.00 },
            },
            {
                id: "o1",
                name: "o1",
                contextWindow: 200000,
                maxTokens: 100000,
                supportsReasoning: true,
                supportsImageInput: true,
                costPerMillion: { input: 15.00, output: 60.00, cacheRead: 7.50, cacheWrite: 15.00 },
            },
            {
                id: "o1-mini",
                name: "o1-mini",
                contextWindow: 128000,
                maxTokens: 65536,
                supportsReasoning: true,
                supportsImageInput: false,
                costPerMillion: { input: 3.00, output: 12.00, cacheRead: 1.50, cacheWrite: 3.00 },
            },
            {
                id: "o3-mini",
                name: "o3-mini",
                contextWindow: 200000,
                maxTokens: 100000,
                supportsReasoning: true,
                supportsImageInput: true,
                costPerMillion: { input: 1.10, output: 4.40, cacheRead: 0.55, cacheWrite: 1.10 },
            },
        ],
    },

    // ─── Google (Gemini) ──────────────────────────────────────────────────
    {
        name: "google",
        displayName: "Google (Gemini)",
        apiType: "google",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        envKey: "GOOGLE_API_KEY",
        models: [
            {
                id: "gemini-2.0-flash",
                name: "Gemini 2.0 Flash",
                contextWindow: 1048576,
                maxTokens: 8192,
                supportsReasoning: true,
                supportsImageInput: true,
                costPerMillion: { input: 0.10, output: 0.40, cacheRead: 0.025, cacheWrite: 0.10 },
            },
            {
                id: "gemini-2.0-flash-lite",
                name: "Gemini 2.0 Flash Lite",
                contextWindow: 1048576,
                maxTokens: 8192,
                supportsReasoning: false,
                supportsImageInput: true,
                costPerMillion: { input: 0.075, output: 0.30, cacheRead: 0.01875, cacheWrite: 0.075 },
            },
            {
                id: "gemini-1.5-pro",
                name: "Gemini 1.5 Pro",
                contextWindow: 2097152,
                maxTokens: 8192,
                supportsReasoning: false,
                supportsImageInput: true,
                costPerMillion: { input: 1.25, output: 5.00, cacheRead: 0.3125, cacheWrite: 1.25 },
            },
            {
                id: "gemini-1.5-flash",
                name: "Gemini 1.5 Flash",
                contextWindow: 1048576,
                maxTokens: 8192,
                supportsReasoning: false,
                supportsImageInput: true,
                costPerMillion: { input: 0.075, output: 0.30, cacheRead: 0.01875, cacheWrite: 0.075 },
            },
        ],
    },

    // ─── Moonshot (Kimi) ──────────────────────────────────────────────────
    {
        name: "moonshot",
        displayName: "Moonshot (Kimi)",
        apiType: "openai",
        baseUrl: "https://api.moonshot.cn/v1",
        envKey: "MOONSHOT_API_KEY",
        models: [
            {
                id: "moonshot-v1-8k",
                name: "Moonshot v1 8K",
                contextWindow: 8192,
                maxTokens: 4096,
                supportsReasoning: false,
                supportsImageInput: false,
                costPerMillion: { input: 1.00, output: 1.00, cacheRead: 0.50, cacheWrite: 1.00 },
            },
            {
                id: "moonshot-v1-32k",
                name: "Moonshot v1 32K",
                contextWindow: 32768,
                maxTokens: 4096,
                supportsReasoning: false,
                supportsImageInput: false,
                costPerMillion: { input: 1.00, output: 1.00, cacheRead: 0.50, cacheWrite: 1.00 },
            },
            {
                id: "moonshot-v1-128k",
                name: "Moonshot v1 128K",
                contextWindow: 131072,
                maxTokens: 4096,
                supportsReasoning: false,
                supportsImageInput: false,
                costPerMillion: { input: 1.00, output: 1.00, cacheRead: 0.50, cacheWrite: 1.00 },
            },
            {
                id: "kimi-latest",
                name: "Kimi Latest",
                contextWindow: 131072,
                maxTokens: 8192,
                supportsReasoning: true,
                supportsImageInput: true,
                costPerMillion: { input: 1.50, output: 1.50, cacheRead: 0.75, cacheWrite: 1.50 },
            },
        ],
    },

    // ─── DeepSeek ─────────────────────────────────────────────────────────
    {
        name: "deepseek",
        displayName: "DeepSeek",
        apiType: "openai",
        baseUrl: "https://api.deepseek.com/v1",
        envKey: "DEEPSEEK_API_KEY",
        models: [
            {
                id: "deepseek-chat",
                name: "DeepSeek Chat",
                contextWindow: 65536,
                maxTokens: 8192,
                supportsReasoning: false,
                supportsImageInput: false,
                costPerMillion: { input: 0.27, output: 1.10, cacheRead: 0.07, cacheWrite: 0.27 },
            },
            {
                id: "deepseek-reasoner",
                name: "DeepSeek Reasoner",
                contextWindow: 65536,
                maxTokens: 8192,
                supportsReasoning: true,
                supportsImageInput: false,
                costPerMillion: { input: 0.55, output: 2.19, cacheRead: 0.14, cacheWrite: 0.55 },
            },
        ],
    },

    // ─── OpenRouter (meta-provider) ───────────────────────────────────────
    {
        name: "openrouter",
        displayName: "OpenRouter",
        apiType: "openrouter",
        baseUrl: OPENROUTER_BASE_URL,
        envKey: "OPENROUTER_API_KEY",
        models: [], // Dynamic — proxies all providers above
    },
];

// =============================================================================
// Provider registry
// =============================================================================

class ProviderRegistry {
    private providers: Map<string, ProviderInfo> = new Map();
    private fallbackConfig: FallbackConfig;
    private sessionMeta: SessionMeta;
    private emitEvent: (event: BridgeEvent) => void;

    constructor(
        fallbackConfig: FallbackConfig,
        sessionMeta: SessionMeta,
        emitEvent: (event: BridgeEvent) => void
    ) {
        this.fallbackConfig = fallbackConfig;
        this.sessionMeta = sessionMeta;
        this.emitEvent = emitEvent;
    }

    /** Register a provider from its definition */
    register(def: ProviderDefinition): void {
        const hasApiKey = this.checkApiKey(def.envKey);
        const status: ProviderStatus = hasApiKey ? "available" : "no_key";

        const info: ProviderInfo = {
            name: def.name,
            displayName: def.displayName,
            apiType: def.apiType,
            baseUrl: def.baseUrl,
            hasApiKey,
            status,
            models: def.models.map((m) => ({ ...m })),
            lastError: null,
            successCount: 0,
            failureCount: 0,
            isActive: false,
        };

        this.providers.set(def.name, info);
    }

    /** Get provider info by name */
    get(name: string): ProviderInfo | undefined {
        return this.providers.get(name);
    }

    /** Get all registered providers */
    getAll(): ProviderInfo[] {
        return Array.from(this.providers.values());
    }

    /** Get only available providers (have API key and no errors) */
    getAvailable(): ProviderInfo[] {
        return this.getAll().filter((p) => p.status === "available");
    }

    /** Set the active provider */
    setActive(name: string): boolean {
        // Deactivate all
        this.providers.forEach((p) => {
            p.isActive = false;
        });

        const provider = this.providers.get(name);
        if (!provider) return false;

        provider.isActive = true;
        this.sessionMeta.activeProvider = provider.name;

        // Set the active model to the first available model if not set
        if (this.sessionMeta.activeModel === "unknown" && provider.models.length > 0) {
            this.sessionMeta.activeModel = provider.models[0].id;
        }

        this.emitEvent({
            type: "provider_status_changed",
            provider,
        });

        return true;
    }

    /** Set the active model */
    setActiveModel(modelId: string): boolean {
        for (const provider of this.providers.values()) {
            const model = provider.models.find((m) => m.id === modelId);
            if (model) {
                this.sessionMeta.activeModel = model.id;
                if (!provider.isActive) {
                    this.setActive(provider.name);
                }
                return true;
            }
        }

        // Try to find via OpenRouter model ID pattern (e.g., "zhipu/glm-5.1")
        if (modelId.includes("/")) {
            const [providerPrefix, ...rest] = modelId.split("/");
            const modelName = rest.join("/");

            for (const provider of this.providers.values()) {
                if (provider.name === providerPrefix || provider.openRouterId === providerPrefix) {
                    const model = provider.models.find((m) => m.id === modelName);
                    if (model) {
                        this.sessionMeta.activeModel = model.id;
                        if (!provider.isActive) {
                            this.setActive(provider.name);
                        }
                        return true;
                    }
                }
            }
        }

        return false;
    }

    /** Get the active provider */
    getActive(): ProviderInfo | undefined {
        return this.getAll().find((p) => p.isActive);
    }

    /** Record a successful request */
    recordSuccess(providerName: string): void {
        const provider = this.providers.get(providerName);
        if (provider) {
            provider.successCount++;
            if (provider.status === "error" || provider.status === "rate_limited") {
                provider.status = "available";
                provider.lastError = null;
                this.emitEvent({
                    type: "provider_status_changed",
                    provider,
                });
            }
        }
    }

    /** Record a failed request */
    recordFailure(providerName: string, error: string, statusCode?: number): void {
        const provider = this.providers.get(providerName);
        if (provider) {
            provider.failureCount++;
            provider.lastError = error;

            if (statusCode === 429) {
                provider.status = "rate_limited";
            } else if (statusCode && statusCode >= 500) {
                provider.status = "error";
            } else if (statusCode && statusCode >= 400) {
                provider.status = "error";
            }

            this.emitEvent({
                type: "provider_status_changed",
                provider,
            });
        }
    }

    /** Try the next fallback provider */
    getNextFallback(excludeProvider?: string): ProviderInfo | null {
        if (!this.fallbackConfig.enabled) return null;

        const fallbackNames = this.fallbackConfig.providers;
        for (const name of fallbackNames) {
            if (name === excludeProvider) continue;
            const provider = this.providers.get(name);
            if (provider && provider.hasApiKey && provider.status === "available") {
                return provider;
            }
        }

        // If no explicit fallback configured, try any available provider
        const available = this.getAvailable().filter((p) => p.name !== excludeProvider);
        return available.length > 0 ? available[0] : null;
    }

    /** Health check — verify all providers with keys are reachable */
    async healthCheck(): Promise<Map<string, { ok: boolean; latencyMs: number; error?: string }>> {
        const results = new Map<string, { ok: boolean; latencyMs: number; error?: string }>();

        for (const [name, provider] of this.providers.entries()) {
            if (!provider.hasApiKey) {
                results.set(name, { ok: false, latencyMs: 0, error: "No API key" });
                continue;
            }

            const start = Date.now();
            try {
                const ok = await this.pingProvider(provider);
                const latencyMs = Date.now() - start;
                results.set(name, { ok, latencyMs });

                if (!ok) {
                    provider.status = "error";
                    provider.lastError = "Health check failed";
                } else {
                    if (provider.status === "error") {
                        provider.status = "available";
                        provider.lastError = null;
                    }
                }
            } catch (err) {
                const latencyMs = Date.now() - start;
                const error = err instanceof Error ? err.message : String(err);
                results.set(name, { ok: false, latencyMs, error });
                provider.status = "error";
                provider.lastError = error;
            }

            this.emitEvent({
                type: "provider_status_changed",
                provider,
            });
        }

        return results;
    }

    /** Format provider status report */
    formatReport(): string {
        const lines: string[] = [];
        const providers = this.getAll();

        lines.push("╔═══════════════════════════════════════════════════════╗");
        lines.push("║             Provider Status                          ║");
        lines.push("╚═══════════════════════════════════════════════════════╝");
        lines.push("");

        for (const provider of providers) {
            const statusIcon = provider.status === "available" ? "✓"
                : provider.status === "no_key" ? "○"
                : provider.status === "rate_limited" ? "⚠"
                : provider.status === "error" ? "✗"
                : "—";

            const active = provider.isActive ? " ◄ ACTIVE" : "";
            const keyStatus = provider.hasApiKey ? "key ✓" : "no key";
            const successRate = provider.successCount + provider.failureCount > 0
                ? ` ${(provider.successCount / (provider.successCount + provider.failureCount) * 100).toFixed(0)}%`
                : "";

            lines.push(`  ${statusIcon} ${provider.displayName}`);
            lines.push(`    Status: ${provider.status}${active}`);
            lines.push(`    API: ${keyStatus}  Success: ${provider.successCount}${successRate}  Failures: ${provider.failureCount}`);
            lines.push(`    Base URL: ${provider.baseUrl}`);

            if (provider.lastError) {
                lines.push(`    Last error: ${provider.lastError}`);
            }

            if (provider.models.length > 0) {
                lines.push(`    Models: ${provider.models.length}`);
                for (const model of provider.models.slice(0, 3)) {
                    const cost = `$${model.costPerMillion.input}/$${model.costPerMillion.output} per M tokens`;
                    lines.push(`      - ${model.name} (${model.contextWindow.toLocaleString()} ctx, ${cost})`);
                }
                if (provider.models.length > 3) {
                    lines.push(`      ... and ${provider.models.length - 3} more`);
                }
            }

            lines.push("");
        }

        // Fallback config
        lines.push("  ── Fallback Configuration ──────────────────────────");
        lines.push(`  Enabled: ${this.fallbackConfig.enabled}`);
        lines.push(`  Max retries: ${this.fallbackConfig.maxRetries}`);
        if (this.fallbackConfig.providers.length > 0) {
            lines.push(`  Fallback order: ${this.fallbackConfig.providers.join(" → ")}`);
        } else {
            lines.push("  Fallback order: (none configured — uses any available)");
        }
        lines.push("");

        return lines.join("\n");
    }

    /** Get a compact status string for the footer */
    getFooterString(): string {
        const active = this.getActive();
        if (!active) return "No active provider";

        const meta = this.sessionMeta;
        const cost = meta.totalCostUsd > 0 ? ` $${meta.totalCostUsd.toFixed(4)}` : "";
        return `${active.displayName}/${meta.activeModel}${cost}`;
    }

    // ── Private helpers ──

    private checkApiKey(envKey: string): boolean {
        // Check if the env var is set and non-empty
        const value = process.env[envKey];
        return typeof value === "string" && value.length > 0 && !value.startsWith("your-");
    }

    private async pingProvider(provider: ProviderInfo): Promise<boolean> {
        // Lightweight health check — try to hit the models endpoint
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 5000);

        try {
            let url: string;
            const headers: Record<string, string> = {};

            switch (provider.apiType) {
                case "openai":
                case "openrouter":
                    url = `${provider.baseUrl}/models`;
                    headers["Authorization"] = `Bearer ${process.env[provider.name === "openrouter" ? "OPENROUTER_API_KEY" : "OPENAI_API_KEY"] ?? ""}`;
                    break;
                case "anthropic":
                    // Anthropic doesn't have a public /models endpoint we can easily ping
                    // Just check that the key looks valid
                    return provider.hasApiKey;
                case "google":
                    url = `${provider.baseUrl}/models?key=${process.env.GOOGLE_API_KEY ?? ""}`;
                    break;
                default:
                    return provider.hasApiKey;
            }

            const response = await fetch(url, {
                method: "GET",
                headers,
                signal: controller.signal,
            });

            return response.ok;
        } catch {
            return false;
        } finally {
            clearTimeout(timeout);
        }
    }
}

// =============================================================================
// OpenRouter model ID resolution
// =============================================================================

/**
 * Build the OpenRouter model ID from a provider name and model ID.
 * Example: ("glm", "glm-5.1") → "zhipu/glm-5.1"
 */
function toOpenRouterModelId(providerName: string, modelId: string): string {
    const def = PROVIDER_DEFINITIONS.find((d) => d.name === providerName);
    const prefix = def?.openRouterId ?? providerName;
    return `${prefix}/${modelId}`;
}

/**
 * Parse an OpenRouter model ID into provider and model.
 * Example: "zhipu/glm-5.1" → { provider: "glm", model: "glm-5.1" }
 */
function parseOpenRouterModelId(openRouterId: string): { provider: string; model: string } | null {
    const slashIdx = openRouterId.indexOf("/");
    if (slashIdx < 0) return null;

    const prefix = openRouterId.slice(0, slashIdx);
    const model = openRouterId.slice(slashIdx + 1);

    // Resolve the prefix back to a provider name
    const def = PROVIDER_DEFINITIONS.find((d) => d.openRouterId === prefix || d.name === prefix);
    if (!def) return null;

    return { provider: def.name, model };
}

// =============================================================================
// Pi model configuration generator
// =============================================================================

/**
 * Generate a Pi-compatible models.json entry for a given provider.
 * This can be used to populate ~/.pi/agent/models.json programmatically.
 */
function generateModelsConfig(): Record<string, unknown> {
    const models: Record<string, unknown> = {};

    for (const def of PROVIDER_DEFINITIONS) {
        if (def.models.length === 0) continue;

        for (const model of def.models) {
            const openRouterId = toOpenRouterModelId(def.name, model.id);

            models[model.id] = {
                provider: def.apiType === "openrouter" ? "openrouter" : def.name,
                model: def.apiType === "openrouter" ? openRouterId : model.id,
                displayName: model.name,
                contextWindow: model.contextWindow,
                maxTokens: model.maxTokens,
                supportsReasoning: model.supportsReasoning,
                supportsImageInput: model.supportsImageInput,
                baseUrl: def.apiType === "openrouter" ? undefined : def.baseUrl,
                envKey: def.envKey,
            };
        }
    }

    return models;
}

/**
 * Generate the default ~/.pi/agent/models.json content.
 */
function generateDefaultModelsJson(): string {
    const config = {
        "glm-5.1": {
            provider: "openrouter",
            model: "zhipu/glm-5.1",
            displayName: "GLM 5.1 (OpenRouter)",
            contextWindow: 128000,
            maxTokens: 16384,
            supportsReasoning: true,
            supportsImageInput: true,
        },
        "claude-sonnet-4": {
            provider: "anthropic",
            model: "claude-sonnet-4-20250514",
            displayName: "Claude Sonnet 4",
            contextWindow: 200000,
            maxTokens: 16384,
            supportsReasoning: true,
            supportsImageInput: true,
        },
        "gpt-4o": {
            provider: "openai",
            model: "gpt-4o",
            displayName: "GPT-4o",
            contextWindow: 128000,
            maxTokens: 16384,
            supportsReasoning: false,
            supportsImageInput: true,
        },
        "gemini-2.0-flash": {
            provider: "google",
            model: "gemini-2.0-flash",
            displayName: "Gemini 2.0 Flash",
            contextWindow: 1048576,
            maxTokens: 8192,
            supportsReasoning: true,
            supportsImageInput: true,
        },
        "deepseek-reasoner": {
            provider: "openrouter",
            model: "deepseek/deepseek-reasoner",
            displayName: "DeepSeek Reasoner (OpenRouter)",
            contextWindow: 65536,
            maxTokens: 8192,
            supportsReasoning: true,
            supportsImageInput: false,
        },
        "kimi-latest": {
            provider: "openrouter",
            model: "moonshotai/kimi-latest",
            displayName: "Kimi Latest (OpenRouter)",
            contextWindow: 131072,
            maxTokens: 8192,
            supportsReasoning: true,
            supportsImageInput: true,
        },
    };

    return JSON.stringify(config, null, 2);
}

// =============================================================================
// Registration
// =============================================================================

/**
 * Register providers with the Pi runtime.
 *
 * This creates a ProviderRegistry, populates it from PROVIDER_DEFINITIONS,
 * and optionally registers a custom Pi provider if the API supports it.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function registerProviders(pi: any, ctx: any, providerCtx: ProviderContext): void {
    const registry = new ProviderRegistry(
        providerCtx.config.fallback,
        providerCtx.sessionMeta,
        providerCtx.emitEvent
    );

    // Register all provider definitions
    for (const def of PROVIDER_DEFINITIONS) {
        registry.register(def);
    }

    // Auto-activate the best available provider
    const available = registry.getAvailable();
    if (available.length > 0) {
        // Prefer GLM via OpenRouter, then Anthropic, then anything else
        const preferred = available.find((p) => p.name === "glm") ??
            available.find((p) => p.name === "anthropic") ??
            available[0];
        registry.setActive(preferred.name);
        console.log(`[claude-code-bridge] Active provider: ${preferred.displayName} (${available.length} providers available)`);
    } else {
        console.warn(
            "[claude-code-bridge] No API keys configured. Set one of:\n" +
            "  OPENROUTER_API_KEY, ANTHROPIC_API_KEY, OPENAI_API_KEY,\n" +
            "  GOOGLE_API_KEY, MOONSHOT_API_KEY, or DEEPSEEK_API_KEY"
        );
    }

    // Log available providers
    for (const provider of registry.getAll()) {
        const keyStatus = provider.hasApiKey ? "✓ key" : "✗ no key";
        const modelCount = provider.models.length;
        console.log(
            `  ${provider.displayName}: ${keyStatus}, ${modelCount} model(s), status: ${provider.status}`
        );
    }

    // Try to register as a Pi provider if the API supports it
    if (typeof pi.registerProvider === "function") {
        // Register OpenRouter as a unified provider
        const openRouterKey = process.env.OPENROUTER_API_KEY;
        if (openRouterKey) {
            pi.registerProvider({
                name: "openrouter-glm",
                apiType: "openai",  // OpenRouter is OpenAI-compatible
                baseUrl: OPENROUTER_BASE_URL,
                apiKey: openRouterKey,
                models: PROVIDER_DEFINITIONS.find((d) => d.name === "glm")?.models.map((m) => ({
                    id: toOpenRouterModelId("glm", m.id),
                    name: m.name,
                    contextWindow: m.contextWindow,
                    maxTokens: m.maxTokens,
                })) ?? [],
            });
            console.log("[claude-code-bridge] Registered OpenRouter provider with Pi");
        }

        // Register Anthropic directly if key is available
        const anthropicKey = process.env.ANTHROPIC_API_KEY;
        if (anthropicKey) {
            const anthropicDef = PROVIDER_DEFINITIONS.find((d) => d.name === "anthropic");
            pi.registerProvider({
                name: "anthropic",
                apiType: "anthropic",
                baseUrl: anthropicDef?.baseUrl ?? "https://api.anthropic.com/v1",
                apiKey: anthropicKey,
                models: anthropicDef?.models.map((m) => ({
                    id: m.id,
                    name: m.name,
                    contextWindow: m.contextWindow,
                    maxTokens: m.maxTokens,
                })) ?? [],
            });
            console.log("[claude-code-bridge] Registered Anthropic provider with Pi");
        }

        // Register DeepSeek directly if key is available
        const deepseekKey = process.env.DEEPSEEK_API_KEY;
        if (deepseekKey) {
            const deepseekDef = PROVIDER_DEFINITIONS.find((d) => d.name === "deepseek");
            pi.registerProvider({
                name: "deepseek",
                apiType: "openai",
                baseUrl: deepseekDef?.baseUrl ?? "https://api.deepseek.com/v1",
                apiKey: deepseekKey,
                models: deepseekDef?.models.map((m) => ({
                    id: m.id,
                    name: m.name,
                    contextWindow: m.contextWindow,
                    maxTokens: m.maxTokens,
                })) ?? [],
            });
            console.log("[claude-code-bridge] Registered DeepSeek provider with Pi");
        }
    }

    // Register a /providers command if Pi supports it
    if (typeof pi.registerCommand === "function") {
        pi.registerCommand("providers", "Show provider status and available models", async () => {
            return registry.formatReport();
        });

        pi.registerCommand("models", "List available models across all providers", async () => {
            const lines: string[] = [];
            lines.push("╔═══════════════════════════════════════════════════════╗");
            lines.push("║              Available Models                        ║");
            lines.push("╚═══════════════════════════════════════════════════════╝");
            lines.push("");

            for (const provider of registry.getAll()) {
                if (provider.models.length === 0) continue;
                const status = provider.hasApiKey ? "✓" : "✗";
                lines.push(`  ${status} ${provider.displayName}`);
                for (const model of provider.models) {
                    const active = provider.isActive && providerCtx.sessionMeta.activeModel === model.id
                        ? " ◄ ACTIVE"
                        : "";
                    const reasoning = model.supportsReasoning ? " 🧠" : "";
                    const vision = model.supportsImageInput ? " 👁" : "";
                    const cost = `$${model.costPerMillion.input}/$${model.costPerMillion.output}`;
                    lines.push(
                        `    ${model.id.padEnd(36)} ${model.contextWindow.toLocaleString().padStart(10)} ctx  ${cost.padStart(20)}/M${reasoning}${vision}${active}`
                    );
                }
                lines.push("");
            }

            return lines.join("\n");
        });

        pi.registerCommand("switch", "Switch to a different provider or model", async (args: string) => {
            const identifier = args.trim();
            if (!identifier) {
                return "Usage: /switch <provider-name|model-id>\nExample: /switch glm\nExample: /switch claude-sonnet-4-20250514";
            }

            // Try as provider name first
            const provider = registry.get(identifier);
            if (provider && provider.hasApiKey) {
                registry.setActive(identifier);
                if (provider.models.length > 0) {
                    providerCtx.sessionMeta.activeModel = provider.models[0].id;
                }
                return `Switched to ${provider.displayName}`;
            }

            // Try as model ID
            if (registry.setActiveModel(identifier)) {
                const active = registry.getActive();
                return `Switched to model ${identifier} via ${active?.displayName ?? "unknown"}`;
            }

            return `Unknown provider or model: "${identifier}". Use /providers or /models to see options.`;
        });

        console.log("[claude-code-bridge] Registered commands: /providers, /models, /switch");
    }

    // Run background health check (non-blocking)
    setTimeout(async () => {
        console.log("[claude-code-bridge] Running provider health checks...");
        const results = await registry.healthCheck();
        for (const [name, result] of results.entries()) {
            const status = result.ok ? "✓" : "✗";
            const latency = result.latencyMs > 0 ? ` (${result.latencyMs}ms)` : "";
            const error = result.error ? ` — ${result.error}` : "";
            console.log(`  ${status} ${name}${latency}${error}`);
        }
    }, 2000);

    console.log("[claude-code-bridge] Provider registration complete.");
}

// =============================================================================
// Exports
// =============================================================================

export {
    ProviderRegistry,
    PROVIDER_DEFINITIONS,
    OPENROUTER_BASE_URL,
    toOpenRouterModelId,
    parseOpenRouterModelId,
    generateModelsConfig,
    generateDefaultModelsJson,
};
