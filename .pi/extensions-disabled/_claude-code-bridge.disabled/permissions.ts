/**
 * Permission Gate for the claude-code-bridge extension.
 *
 * Implements Claude Code-style permission checks before tool execution.
 * Checks bash commands against destructive patterns, file writes against
 * protected paths, and blocks outright denied operations.
 *
 * The gate operates at the `tool_call` event level, returning a
 * ToolCallEventResult with `{ block: true, reason: "..." }` to prevent
 * execution, or allowing through after optional user confirmation.
 *
 * Usage:
 *   const gate = new PermissionGate(config);
 *   const result = gate.check("bash", { command: "rm -rf /" });
 *   // result.level === "block"
 */
import type {
        PermissionConfig,
        PermissionLevel,
        PermissionResult,
        PermissionRule,
} from "./types.js";
import { DEFAULT_CONFIG } from "./types.js";

// =============================================================================
// Default Rules Builder
// =============================================================================

function buildDefaultRules(config: PermissionConfig): PermissionRule[] {
        const rules: PermissionRule[] = [];

        // --- Always-blocked patterns (highest priority) ---
        for (const pattern of config.deniedPatterns) {
                rules.push({
                        name: "deny:" + pattern,
                        enabled: true,
                        pattern,
                        compiledPattern: safeCompileRegex(pattern),
                        action: "block",
                        description: "Denied pattern: " + pattern,
                        priority: 100,
                });
        }

        // --- Destructive commands (require confirmation) ---
        for (const pattern of config.destructivePatterns) {
                rules.push({
                        name: "destructive:" + pattern,
                        enabled: true,
                        pattern,
                        compiledPattern: safeCompileRegex(pattern),
                        action: "confirm",
                        description: "Destructive command: " + pattern,
                        priority: 50,
                });
        }

        // --- Protected paths (require confirmation for writes) ---
        for (const pattern of config.protectedPaths) {
                rules.push({
                        name: "protected_path:" + pattern,
                        enabled: true,
                        pattern,
                        compiledPattern: safeCompileRegex(pattern),
                        action: "confirm",
                        description: "Protected path: " + pattern,
                        priority: 30,
                });
        }

        // --- Tool-specific rules ---
        // These always-block patterns apply to bash commands
        rules.push({
                name: "bash:pipe_curl_sh",
                enabled: true,
                pattern: "curl\\s+.*\\|\\s*(ba)?sh",
                compiledPattern: /curl\s+.*\|\s*(ba)?sh/,
                action: "block",
                description: "Block piping curl output to shell",
                priority: 100,
        });

        rules.push({
                name: "bash:pipe_wget_sh",
                enabled: true,
                pattern: "wget\\s+.*\\|\\s*(ba)?sh",
                compiledPattern: /wget\s+.*\|\s*(ba)?sh/,
                action: "block",
                description: "Block piping wget output to shell",
                priority: 100,
        });

        rules.push({
                name: "bash:fork_bomb",
                enabled: true,
                pattern: ":\\(\\)\\{.*\\}",
                compiledPattern: /:\(\)\{.*\}/,
                action: "block",
                description: "Block fork bomb patterns",
                priority: 100,
        });

        rules.push({
                name: "bash:exec_subshell",
                enabled: true,
                pattern: "exec\\s+\\$\\(",
                compiledPattern: /exec\s+\$\(/,
                action: "block",
                description: "Block exec with command substitution",
                priority: 100,
        });

        rules.push({
                name: "bash:mkfs",
                enabled: true,
                pattern: "mkfs\\.",
                compiledPattern: /mkfs\./,
                action: "block",
                description: "Block filesystem format commands",
                priority: 100,
        });

        // These require confirmation for bash
        rules.push({
                name: "bash:rm_force",
                enabled: true,
                pattern: "rm\\s+(-[a-zA-Z]*f[a-zA-Z]*|--force)",
                compiledPattern: /rm\s+(-[a-zA-Z]*f[a-zA-Z]*|--force)/,
                action: "confirm",
                description: "Force deletion requires confirmation",
                priority: 50,
        });

        rules.push({
                name: "bash:rm_recursive",
                enabled: true,
                pattern: "rm\\s+-[a-zA-Z]*r[a-zA-Z]*",
                compiledPattern: /rm\s+-[a-zA-Z]*r[a-zA-Z]*/,
                action: "confirm",
                description: "Recursive deletion requires confirmation",
                priority: 50,
        });

        rules.push({
                name: "bash:sudo",
                enabled: true,
                pattern: "sudo\\s+",
                compiledPattern: /sudo\s+/,
                action: "confirm",
                description: "Sudo commands require confirmation",
                priority: 50,
        });

        rules.push({
                name: "bash:git_force_push",
                enabled: true,
                pattern: "git\\s+push\\s+.*--force",
                compiledPattern: /git\s+push\s+.*--force/,
                action: "confirm",
                description: "Force push requires confirmation",
                priority: 50,
        });

        rules.push({
                name: "bash:git_reset_hard",
                enabled: true,
                pattern: "git\\s+reset\\s+--hard",
                compiledPattern: /git\s+reset\s+--hard/,
                action: "confirm",
                description: "Hard reset requires confirmation",
                priority: 50,
        });

        rules.push({
                name: "bash:chmod_777",
                enabled: true,
                pattern: "chmod\\s+777",
                compiledPattern: /chmod\s+777/,
                action: "confirm",
                description: "chmod 777 requires confirmation",
                priority: 50,
        });

        rules.push({
                name: "bash:dd",
                enabled: true,
                pattern: "dd\\s+if=",
                compiledPattern: /dd\s+if=/,
                action: "confirm",
                description: "dd command requires confirmation",
                priority: 50,
        });

        rules.push({
                name: "bash:kill_9",
                enabled: true,
                pattern: "kill\\s+-9\\s+",
                compiledPattern: /kill\s+-9\s+/,
                action: "confirm",
                description: "kill -9 requires confirmation",
                priority: 40,
        });

        // Write/Edit: protected paths
        rules.push({
                name: "write:env_file",
                enabled: true,
                pattern: "\\.env",
                compiledPattern: /\.env/,
                action: "confirm",
                description: "Writing to .env files requires confirmation",
                priority: 30,
        });

        rules.push({
                name: "write:git_dir",
                enabled: true,
                pattern: "\\.git/",
                compiledPattern: /\.git\//,
                action: "confirm",
                description: "Writing to .git directory requires confirmation",
                priority: 30,
        });

        rules.push({
                name: "write:ssh_dir",
                enabled: true,
                pattern: "\\.ssh/",
                compiledPattern: /\.ssh\//,
                action: "confirm",
                description: "Writing to .ssh directory requires confirmation",
                priority: 30,
        });

        rules.push({
                name: "write:aws_dir",
                enabled: true,
                pattern: "\\.aws/",
                compiledPattern: /\.aws\//,
                action: "confirm",
                description: "Writing to .aws directory requires confirmation",
                priority: 30,
        });

        rules.push({
                name: "write:gnupg_dir",
                enabled: true,
                pattern: "\\.gnupg/",
                compiledPattern: /\.gnupg\//,
                action: "confirm",
                description:
                        "Writing to .gnupg directory requires confirmation",
                priority: 30,
        });

        rules.push({
                name: "write:production",
                enabled: true,
                pattern: "production",
                compiledPattern: /production/,
                action: "confirm",
                description:
                        "Writing to production paths requires confirmation",
                priority: 30,
        });

        rules.push({
                name: "write:credentials",
                enabled: true,
                pattern: "credentials",
                compiledPattern: /credentials/,
                action: "confirm",
                description:
                        "Writing to credentials files requires confirmation",
                priority: 30,
        });

        rules.push({
                name: "write:secrets",
                enabled: true,
                pattern: "secrets",
                compiledPattern: /secrets/,
                action: "confirm",
                description: "Writing to secrets files requires confirmation",
                priority: 30,
        });

        // SQL-like patterns (apply to content in any tool)
        rules.push({
                name: "sql:drop_table",
                enabled: true,
                pattern: "DROP\\s+TABLE",
                compiledPattern: /DROP\s+TABLE/i,
                action: "confirm",
                description: "DROP TABLE requires confirmation",
                priority: 60,
        });

        rules.push({
                name: "sql:truncate",
                enabled: true,
                pattern: "TRUNCATE\\s+",
                compiledPattern: /TRUNCATE\s+/i,
                action: "confirm",
                description: "TRUNCATE requires confirmation",
                priority: 60,
        });

        rules.push({
                name: "sql:delete_from",
                enabled: true,
                pattern: "DELETE\\s+FROM",
                compiledPattern: /DELETE\s+FROM/i,
                action: "confirm",
                description: "DELETE FROM requires confirmation",
                priority: 60,
        });

        return rules;
}

// =============================================================================
// Helpers
// =============================================================================

function safeCompileRegex(pattern: string): RegExp | null {
        try {
                return new RegExp(pattern, "i");
        } catch {
                return null;
        }
}

function isReadOnlyTool(toolName: string): boolean {
        const readOnlyTools = new Set([
                "read",
                "grep",
                "find",
                "ls",
                "dsl_query",
                "trace_dependency",
                "platform_code",
        ]);
        return readOnlyTools.has(toolName);
}

function isRuleRelevantToTool(rule: PermissionRule, toolName: string): boolean {
        const prefix = rule.name.split(":")[0];
        if (prefix === "bash" && toolName !== "bash") return false;
        if (prefix === "write" && toolName !== "write" && toolName !== "edit")
                return false;
        if (prefix === "edit" && toolName !== "edit") return false;
        if (prefix === "sql" && toolName !== "bash") return false;
        return true;
}

// =============================================================================
// Permission Gate Class
// =============================================================================

export class PermissionGate {
        private config: PermissionConfig;
        private rules: PermissionRule[];
        private customRules: PermissionRule[] = [];
        private decisionCache: Map<string, PermissionResult> = new Map();
        private sessionApprovals: Set<string> = new Set();
        private sessionDenials: Set<string> = new Set();

        private stats = {
                totalChecks: 0,
                allowed: 0,
                confirmed: 0,
                blocked: 0,
                autoApproved: 0,
        };

        constructor(config?: Partial<PermissionConfig>) {
                this.config = { ...DEFAULT_CONFIG.permissions, ...config };
                this.rules = buildDefaultRules(this.config);
        }

        // ---------------------------------------------------------------------------
        // Core Check
        // ---------------------------------------------------------------------------

        check(
                toolName: string,
                input: Record<string, unknown>,
        ): PermissionResult {
                this.stats.totalChecks++;

                // Gate disabled → allow everything
                if (!this.config.enabled) {
                        this.stats.allowed++;
                        return {
                                level: "allow",
                                reason: "Permission gate is disabled",
                                matchedRule: "gate_disabled",
                                matchedPattern: null,
                        };
                }

                // Auto-approve read-only tools
                if (
                        this.config.autoApproveReadOnly &&
                        isReadOnlyTool(toolName)
                ) {
                        this.stats.autoApproved++;
                        return {
                                level: "allow",
                                reason:
                                        "Auto-approved: " +
                                        toolName +
                                        " is a read-only tool",
                                matchedRule: "auto_approve_readonly",
                                matchedPattern: null,
                        };
                }

                // Extract the strings we need to check
                const targets = this.extractCheckTargets(toolName, input);

                // Check session approval cache
                for (const target of targets) {
                        const cacheKey = toolName + ":" + target;
                        if (this.sessionApprovals.has(cacheKey)) {
                                this.stats.allowed++;
                                return {
                                        level: "allow",
                                        reason:
                                                "Previously approved this session: " +
                                                cacheKey,
                                        matchedRule: "session_approval_cache",
                                        matchedPattern: null,
                                };
                        }
                        if (this.sessionDenials.has(cacheKey)) {
                                this.stats.blocked++;
                                return {
                                        level: "block",
                                        reason:
                                                "Previously denied this session: " +
                                                cacheKey,
                                        matchedRule: "session_denial_cache",
                                        matchedPattern: null,
                                };
                        }
                }

                // Check exact-input decision cache
                const inputKey = toolName + ":" + JSON.stringify(input);
                const cached = this.decisionCache.get(inputKey);
                if (cached) {
                        if (cached.level === "block") this.stats.blocked++;
                        else if (cached.level === "confirm")
                                this.stats.confirmed++;
                        else this.stats.allowed++;
                        return cached;
                }

                // Evaluate rules (highest priority first)
                const allRules = [...this.rules, ...this.customRules]
                        .filter((r) => r.enabled)
                        .sort((a, b) => b.priority - a.priority);

                for (const target of targets) {
                        for (const rule of allRules) {
                                if (!rule.compiledPattern) continue;
                                if (!isRuleRelevantToTool(rule, toolName))
                                        continue;

                                if (rule.compiledPattern.test(target)) {
                                        const result: PermissionResult = {
                                                level: rule.action,
                                                reason: rule.description,
                                                matchedRule: rule.name,
                                                matchedPattern: rule.pattern,
                                        };

                                        // Cache the decision
                                        this.decisionCache.set(
                                                inputKey,
                                                result,
                                        );

                                        if (result.level === "block")
                                                this.stats.blocked++;
                                        else if (result.level === "confirm")
                                                this.stats.confirmed++;
                                        else this.stats.allowed++;

                                        return result;
                                }
                        }
                }

                // No rule matched → allow
                this.stats.allowed++;
                return {
                        level: "allow",
                        reason: "No restrictive rules matched",
                        matchedRule: "default_allow",
                        matchedPattern: null,
                };
        }

        // ---------------------------------------------------------------------------
        // Target Extraction
        // ---------------------------------------------------------------------------

        private extractCheckTargets(
                toolName: string,
                input: Record<string, unknown>,
        ): string[] {
                const targets: string[] = [];

                switch (toolName) {
                        case "bash": {
                                const command = String(input.command || "");
                                if (command) {
                                        targets.push(command);
                                        // Also add individual pipe segments and base command
                                        for (const segment of command.split(
                                                /\|/,
                                        )) {
                                                targets.push(segment.trim());
                                        }
                                        const baseCmd = command
                                                .trim()
                                                .split(/\s+/)[0];
                                        if (baseCmd) targets.push(baseCmd);
                                }
                                break;
                        }
                        case "write": {
                                const filePath = String(input.path || "");
                                const content = String(input.content || "");
                                if (filePath) targets.push(filePath);
                                if (content.length > 0)
                                        targets.push(content.substring(0, 500));
                                break;
                        }
                        case "edit": {
                                const filePath = String(input.path || "");
                                if (filePath) targets.push(filePath);
                                const edits = input.edits;
                                if (Array.isArray(edits)) {
                                        for (const edit of edits) {
                                                if (edit.newText)
                                                        targets.push(
                                                                String(
                                                                        edit.newText,
                                                                ).substring(
                                                                        0,
                                                                        500,
                                                                ),
                                                        );
                                        }
                                }
                                break;
                        }
                        default: {
                                // Check all string values for custom tools
                                for (const value of Object.values(input)) {
                                        if (typeof value === "string") {
                                                targets.push(value);
                                        } else if (
                                                typeof value === "object" &&
                                                value !== null
                                        ) {
                                                targets.push(
                                                        JSON.stringify(
                                                                value,
                                                        ).substring(0, 500),
                                                );
                                        }
                                }
                                break;
                        }
                }

                return targets;
        }

        // ---------------------------------------------------------------------------
        // Quick Checks
        // ---------------------------------------------------------------------------

        isBashDestructive(command: string): boolean {
                return this.check("bash", { command }).level !== "allow";
        }

        isPathProtected(filePath: string): boolean {
                return (
                        this.check("write", { path: filePath }).level !==
                                "allow" ||
                        this.check("edit", { path: filePath }).level !== "allow"
                );
        }

        // ---------------------------------------------------------------------------
        // Session Approval Management
        // ---------------------------------------------------------------------------

        approveForSession(
                toolName: string,
                input: Record<string, unknown>,
                scope: "once" | "pattern" | "session" = "once",
        ): void {
                if (scope === "session") {
                        this.sessionApprovals.add(toolName + ":*");
                } else if (scope === "pattern") {
                        for (const target of this.extractCheckTargets(
                                toolName,
                                input,
                        )) {
                                this.sessionApprovals.add(
                                        toolName + ":" + target,
                                );
                        }
                }
                // Clear cached denial so it can be re-evaluated
                const inputKey = toolName + ":" + JSON.stringify(input);
                this.decisionCache.delete(inputKey);
        }

        denyForSession(
                toolName: string,
                input: Record<string, unknown>,
                scope: "once" | "session" = "once",
        ): void {
                if (scope === "session") {
                        for (const target of this.extractCheckTargets(
                                toolName,
                                input,
                        )) {
                                this.sessionDenials.add(
                                        toolName + ":" + target,
                                );
                        }
                }
        }

        isSessionApproved(
                toolName: string,
                input: Record<string, unknown>,
        ): boolean {
                if (this.sessionApprovals.has(toolName + ":*")) return true;
                for (const target of this.extractCheckTargets(
                        toolName,
                        input,
                )) {
                        if (this.sessionApprovals.has(toolName + ":" + target))
                                return true;
                }
                return false;
        }

        // ---------------------------------------------------------------------------
        // Custom Rules
        // ---------------------------------------------------------------------------

        addRule(rule: Omit<PermissionRule, "compiledPattern">): void {
                this.customRules.push({
                        ...rule,
                        compiledPattern: safeCompileRegex(rule.pattern),
                });
        }

        removeRule(name: string): boolean {
                const idx = this.customRules.findIndex((r) => r.name === name);
                if (idx !== -1) {
                        this.customRules.splice(idx, 1);
                        return true;
                }
                return false;
        }

        toggleRule(name: string, enabled: boolean): boolean {
                const rule =
                        this.rules.find((r) => r.name === name) ||
                        this.customRules.find((r) => r.name === name);
                if (rule) {
                        rule.enabled = enabled;
                        return true;
                }
                return false;
        }

        getRules(): PermissionRule[] {
                return [...this.rules, ...this.customRules];
        }

        getEnabledRules(): PermissionRule[] {
                return this.getRules().filter((r) => r.enabled);
        }

        // ---------------------------------------------------------------------------
        // Configuration
        // ---------------------------------------------------------------------------

        updateConfig(config: Partial<PermissionConfig>): void {
                this.config = { ...this.config, ...config };
                this.rules = buildDefaultRules(this.config);
                this.decisionCache.clear();
        }

        setEnabled(enabled: boolean): void {
                this.config.enabled = enabled;
        }

        isEnabled(): boolean {
                return this.config.enabled;
        }

        // ---------------------------------------------------------------------------
        // Statistics
        // ---------------------------------------------------------------------------

        getStats(): typeof this.stats & {
                sessionApprovals: number;
                sessionDenials: number;
                cacheSize: number;
        } {
                return {
                        ...this.stats,
                        sessionApprovals: this.sessionApprovals.size,
                        sessionDenials: this.sessionDenials.size,
                        cacheSize: this.decisionCache.size,
                };
        }

        reset(): void {
                this.sessionApprovals.clear();
                this.sessionDenials.clear();
                this.decisionCache.clear();
                this.stats = {
                        totalChecks: 0,
                        allowed: 0,
                        confirmed: 0,
                        blocked: 0,
                        autoApproved: 0,
                };
        }

        // ---------------------------------------------------------------------------
        // Formatting
        // ---------------------------------------------------------------------------

        formatReport(): string {
                const lines: string[] = [];
                const stats = this.getStats();

                lines.push(
                        "╔══════════════════════════════════════════════════════════╗",
                );
                lines.push(
                        "║               Permission Gate Status                     ║",
                );
                lines.push(
                        "╠══════════════════════════════════════════════════════════╣",
                );
                lines.push(
                        "║ Enabled:            " +
                                String(this.config.enabled).padEnd(36) +
                                " ║",
                );
                lines.push(
                        "║ Auto-approve read:  " +
                                String(this.config.autoApproveReadOnly).padEnd(
                                        36,
                                ) +
                                " ║",
                );
                lines.push(
                        "╠══════════════════════════════════════════════════════════╣",
                );
                lines.push(
                        "║ Checks                                                   ║",
                );
                lines.push(
                        "║   Total:            " +
                                String(stats.totalChecks).padEnd(36) +
                                " ║",
                );
                lines.push(
                        "║   Allowed:          " +
                                String(stats.allowed).padEnd(36) +
                                " ║",
                );
                lines.push(
                        "║   Auto-approved:    " +
                                String(stats.autoApproved).padEnd(36) +
                                " ║",
                );
                lines.push(
                        "║   Confirmed:        " +
                                String(stats.confirmed).padEnd(36) +
                                " ║",
                );
                lines.push(
                        "║   Blocked:          " +
                                String(stats.blocked).padEnd(36) +
                                " ║",
                );
                lines.push(
                        "║   Session OK:       " +
                                String(stats.sessionApprovals).padEnd(36) +
                                " ║",
                );
                lines.push(
                        "║   Session Denied:   " +
                                String(stats.sessionDenials).padEnd(36) +
                                " ║",
                );
                lines.push(
                        "║   Cache entries:    " +
                                String(stats.cacheSize).padEnd(36) +
                                " ║",
                );

                const enabledRules = this.getEnabledRules();
                lines.push(
                        "╠══════════════════════════════════════════════════════════╣",
                );
                lines.push(
                        "║ Active Rules: " +
                                String(enabledRules.length).padEnd(42) +
                                " ║",
                );
                lines.push(
                        "╠─────────────────────────────────────────────────────────╣",
                );

                const byAction = new Map<PermissionLevel, string[]>();
                for (const rule of enabledRules) {
                        const list = byAction.get(rule.action) || [];
                        list.push(rule.name);
                        byAction.set(rule.action, list);
                }

                const icons: Record<string, string> = {
                        block: "🚫",
                        confirm: "⚠️",
                        allow: "✅",
                };
                for (const [action, ruleNames] of byAction) {
                        const icon = icons[action] || "?";
                        lines.push(
                                "║ " +
                                        icon +
                                        " " +
                                        action.padEnd(10) +
                                        " (" +
                                        String(ruleNames.length).padStart(3) +
                                        " rules)" +
                                        " ".repeat(35) +
                                        "║",
                        );
                        for (const name of ruleNames.slice(0, 6)) {
                                lines.push(
                                        "║   " +
                                                name
                                                        .substring(0, 52)
                                                        .padEnd(52) +
                                                " ║",
                                );
                        }
                        if (ruleNames.length > 6) {
                                lines.push(
                                        "║   ... and " +
                                                (ruleNames.length - 6) +
                                                " more" +
                                                " ".repeat(40) +
                                                "║",
                                );
                        }
                }

                lines.push(
                        "╚══════════════════════════════════════════════════════════╝",
                );
                return lines.join("\n");
        }

        getFooterString(): string {
                if (!this.config.enabled) return "🔓 perms:off";
                if (this.stats.blocked > 0)
                        return "🛡️ " + this.stats.blocked + " blocked";
                if (this.stats.confirmed > 0)
                        return "⚠️ " + this.stats.confirmed + " confirmed";
                return "🛡️ perms:ok";
        }

        // ---------------------------------------------------------------------------
        // Serialization
        // ---------------------------------------------------------------------------

        serialize(): {
                sessionApprovals: string[];
                sessionDenials: string[];
                stats: typeof this.stats;
        } {
                return {
                        sessionApprovals: Array.from(this.sessionApprovals),
                        sessionDenials: Array.from(this.sessionDenials),
                        stats: { ...this.stats },
                };
        }

        restore(data: ReturnType<PermissionGate["serialize"]>): void {
                this.sessionApprovals = new Set(data.sessionApprovals);
                this.sessionDenials = new Set(data.sessionDenials);
                this.stats = { ...data.stats };
        }
}

// =============================================================================
// Quick-Check Helpers (no instantiation needed)
// =============================================================================

const DESTRUCTIVE_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
        {
                pattern: /\brm\s+(-[a-zA-Z]*f[a-zA-Z]*|--force)/i,
                reason: "Force file deletion (rm -f)",
        },
        {
                pattern: /\brm\s+-[a-zA-Z]*r[a-zA-Z]*/i,
                reason: "Recursive deletion (rm -r)",
        },
        { pattern: /\bsudo\s+/i, reason: "Elevated privileges (sudo)" },
        {
                pattern: /\bgit\s+push\s+.*--force/i,
                reason: "Force push to remote",
        },
        {
                pattern: /\bgit\s+reset\s+--hard/i,
                reason: "Hard reset (uncommitted changes will be lost)",
        },
        {
                pattern: /\bchmod\s+777/i,
                reason: "Overly permissive file mode (777)",
        },
        { pattern: /\bmkfs\./i, reason: "Filesystem format command" },
        { pattern: /\bdd\s+if=/i, reason: "Low-level disk copy (dd)" },
        { pattern: /\bkill\s+-9\s+/i, reason: "Force kill process (kill -9)" },
        {
                pattern: /\bDROP\s+TABLE\b/i,
                reason: "SQL DROP TABLE (irreversible)",
        },
        { pattern: /\bTRUNCATE\s+/i, reason: "SQL TRUNCATE (irreversible)" },
        {
                pattern: /\bDELETE\s+FROM\b/i,
                reason: "SQL DELETE FROM (data loss)",
        },
];

const ALWAYS_BLOCKED_PATTERNS: RegExp[] = [
        /curl\s+.*\|\s*(ba)?sh/i,
        /wget\s+.*\|\s*(ba)?sh/i,
        /:\(\)\{.*\}/,
        /exec\s+\$\(/i,
        /mkfs\./i,
];

const PROTECTED_PATH_PATTERNS: RegExp[] = [
        /\.env/i,
        /\.git\//i,
        /\.ssh\//i,
        /\.gnupg\//i,
        /\.aws\//i,
        /credentials/i,
        /secrets/i,
        /production/i,
];

export function quickCheck(
        toolName: string,
        input: Record<string, unknown>,
        config?: Partial<PermissionConfig>,
): PermissionResult {
        const gate = new PermissionGate(config);
        return gate.check(toolName, input);
}

export function isDestructiveCommand(command: string): boolean {
        return DESTRUCTIVE_PATTERNS.some((c) => c.pattern.test(command));
}

export function isProtectedPath(filePath: string): boolean {
        return PROTECTED_PATH_PATTERNS.some((p) => p.test(filePath));
}

export function isAlwaysBlocked(command: string): boolean {
        return ALWAYS_BLOCKED_PATTERNS.some((p) => p.test(command));
}

export function getDestructiveReason(command: string): string | null {
        for (const { pattern, reason } of DESTRUCTIVE_PATTERNS) {
                if (pattern.test(command)) return reason;
        }
        return null;
}

export function formatConfirmationMessage(
        toolName: string,
        input: Record<string, unknown>,
        result: PermissionResult,
): string {
        const lines: string[] = [];

        lines.push("⚠️  Permission Required");
        lines.push("");
        lines.push("Tool: " + toolName);
        lines.push("Rule: " + result.matchedRule);

        if (toolName === "bash") {
                lines.push("Command: " + (input.command || "(unknown)"));
        } else if (toolName === "write" || toolName === "edit") {
                lines.push("File: " + (input.path || "(unknown)"));
        }

        lines.push("");
        lines.push("Reason: " + result.reason);
        lines.push("");
        lines.push("Allow this action? (y/n/always)");

        return lines.join("\n");
}
