import { defineSchema, defineTable } from "convex/server";
import v from "convex/values";

// =============================================================================
// Convex Schema for openscreen-zig-dsl Global State Backend
// =============================================================================
// This schema defines the tables used by the Pi agent framework to track
// components, dependencies, agent sessions, change history, and more for
// the openscreen-zig architectural DSL.
// =============================================================================

export default defineSchema({
  // ---------------------------------------------------------------------------
  // Component Registry
  // ---------------------------------------------------------------------------
  // Every DSL component is tracked here. A component is any architectural unit
  // defined in the Ruby DSL (openscreen_zig_dsl.rb), such as CapturePipeline,
  // ZoomEngine, Renderer, etc.
  // ---------------------------------------------------------------------------
  components: defineTable({
    domain: v.string(),
    name: v.string(),
    description: v.string(),
    sourceFile: v.optional(v.string()),
    zigModule: v.optional(v.string()),
    dependencies: v.array(v.string()),
    touches: v.array(v.string()),
    rendersWith: v.optional(v.array(v.string())),
    editedBy: v.optional(v.array(v.string())),
    allocators: v.optional(v.array(v.string())),
    platforms: v.array(v.string()),
    comptimeGenerates: v.optional(v.array(v.string())),
    crossCompilesTo: v.optional(v.array(v.string())),
    uiBehavior: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    dslLine: v.optional(v.number()),
    dslFile: v.optional(v.string()),
    status: v.optional(
      v.union(
        v.literal("active"),
        v.literal("deprecated"),
        v.literal("planned"),
        v.literal("experimental")
      )
    ),
    version: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_domain", ["domain"])
    .index("by_name", ["name"])
    .index("by_source_file", ["sourceFile"])
    .index("by_platform", ["platforms"])
    .index("by_status", ["status"])
    .searchIndex("search_name_description", {
      searchField: "description",
      filterFields: ["domain", "name"],
    }),

  // ---------------------------------------------------------------------------
  // Dependency Graph Edges
  // ---------------------------------------------------------------------------
  // Tracks all dependency relationships between components as typed edges.
  // Types include: depends_on, touches, renders_with, edited_by,
  // allocates_with, comptime_generates, cross_compiles_to
  // ---------------------------------------------------------------------------
  dependencies: defineTable({
    from: v.string(),
    to: v.string(),
    type: v.union(
      v.literal("depends_on"),
      v.literal("touches"),
      v.literal("renders_with"),
      v.literal("edited_by"),
      v.literal("allocates_with"),
      v.literal("comptime_generates"),
      v.literal("cross_compiles_to"),
      v.literal("ui_behavior")
    ),
    description: v.string(),
    bidirectional: v.optional(v.boolean()),
    strength: v.optional(
      v.union(
        v.literal("hard"),
        v.literal("soft"),
        v.literal("optional")
      )
    ),
    metadata: v.optional(
      v.object({
        since: v.optional(v.string()),
        reason: v.optional(v.string()),
        platform: v.optional(v.string()),
        zigVersion: v.optional(v.string()),
      })
    ),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_from", ["from"])
    .index("by_to", ["to"])
    .index("by_type", ["type"])
    .index("by_from_and_type", ["from", "type"])
    .index("by_to_and_type", ["to", "type"])
    .index("by_from_to", ["from", "to"]),

  // ---------------------------------------------------------------------------
  // Agent Sessions
  // ---------------------------------------------------------------------------
  // Tracks each Pi agent session, including the model used, query count,
  // and accumulated context about the current conversation.
  // ---------------------------------------------------------------------------
  agentSessions: defineTable({
    sessionId: v.string(),
    model: v.string(),
    startedAt: v.number(),
    lastActiveAt: v.number(),
    queryCount: v.number(),
    status: v.optional(
      v.union(
        v.literal("active"),
        v.literal("idle"),
        v.literal("terminated"),
        v.literal("error")
      )
    ),
    context: v.optional(v.string()),
    contextComponents: v.optional(v.array(v.string())),
    skills: v.optional(v.array(v.string())),
    mcpServersUsed: v.optional(v.array(v.string())),
    totalTokensUsed: v.optional(v.number()),
    errors: v.optional(
      v.array(
        v.object({
          message: v.string(),
          code: v.optional(v.string()),
          timestamp: v.number(),
        })
      )
    ),
    metadata: v.optional(
      v.object({
        hostname: v.optional(v.string()),
        platform: v.optional(v.string()),
        nodeVersion: v.optional(v.string()),
        zigVersion: v.optional(v.string()),
      })
    ),
  })
    .index("by_session", ["sessionId"])
    .index("by_model", ["model"])
    .index("by_status", ["status"])
    .index("by_last_active", ["lastActiveAt"]),

  // ---------------------------------------------------------------------------
  // Change History (Audit Trail)
  // ---------------------------------------------------------------------------
  // Every modification to the DSL or generated Zig code is logged here
  // for traceability and rollback capability.
  // ---------------------------------------------------------------------------
  changeHistory: defineTable({
    component: v.string(),
    changeType: v.union(
      v.literal("added"),
      v.literal("modified"),
      v.literal("removed"),
      v.literal("renamed"),
      v.literal("deprecated"),
      v.literal("reverted")
    ),
    description: v.string(),
    timestamp: v.number(),
    agentSession: v.optional(v.string()),
    previousState: v.optional(v.string()),
    newState: v.optional(v.string()),
    diff: v.optional(v.string()),
    affectedFiles: v.optional(v.array(v.string())),
    affectedDependencies: v.optional(v.array(v.string())),
    approvedBy: v.optional(v.string()),
    metadata: v.optional(
      v.object({
        skill: v.optional(v.string()),
        trigger: v.optional(v.string()),
        automated: v.optional(v.boolean()),
        rollbackId: v.optional(v.string()),
      })
    ),
  })
    .index("by_component", ["component"])
    .index("by_timestamp", ["timestamp"])
    .index("by_change_type", ["changeType"])
    .index("by_agent_session", ["agentSession"])
    .index("by_component_and_timestamp", ["component", "timestamp"]),

  // ---------------------------------------------------------------------------
  // NLP Query Log
  // ---------------------------------------------------------------------------
  // Logs every natural language query made to the agent, including the
  // detected intent, referenced components, and the generated response.
  // ---------------------------------------------------------------------------
  queryLog: defineTable({
    query: v.string(),
    intent: v.optional(
      v.union(
        v.literal("dependency_trace"),
        v.literal("impact_analysis"),
        v.literal("code_generation"),
        v.literal("architecture_explanation"),
        v.literal("platform_targeting"),
        v.literal("data_flow"),
        v.literal("component_search"),
        v.literal("general_question"),
        v.literal("dsl_update")
      )
    ),
    componentsReferenced: v.array(v.string()),
    response: v.optional(v.string()),
    timestamp: v.number(),
    agentSession: v.optional(v.string()),
    confidence: v.optional(v.number()),
    responseTimeMs: v.optional(v.number()),
    tokensUsed: v.optional(v.number()),
    followUpQueries: v.optional(v.array(v.id("queryLog"))),
    metadata: v.optional(
      v.object({
        skillTriggered: v.optional(v.string()),
        mcpServersAccessed: v.optional(v.array(v.string())),
        filesAccessed: v.optional(v.array(v.string())),
      })
    ),
  })
    .index("by_timestamp", ["timestamp"])
    .index("by_intent", ["intent"])
    .index("by_session", ["agentSession"])
    .searchIndex("search_query", {
      searchField: "query",
      filterFields: ["intent"],
    }),

  // ---------------------------------------------------------------------------
  // DSL Snapshots
  // ---------------------------------------------------------------------------
  // Stores point-in-time snapshots of the entire DSL definition file,
  // allowing full reconstruction of the architecture at any point in history.
  // ---------------------------------------------------------------------------
  dslSnapshots: defineTable({
    label: v.optional(v.string()),
    dslContent: v.string(),
    hash: v.string(),
    sourceFile: v.string(),
    componentCount: v.number(),
    dependencyCount: v.number(),
    timestamp: v.number(),
    agentSession: v.optional(v.string()),
    triggerReason: v.optional(
      v.union(
        v.literal("manual"),
        v.literal("file_change"),
        v.literal("agent_action"),
        v.literal("scheduled")
      )
    ),
    diffFromPrevious: v.optional(v.string()),
  })
    .index("by_hash", ["hash"])
    .index("by_timestamp", ["timestamp"])
    .index("by_source_file", ["sourceFile"]),

  // ---------------------------------------------------------------------------
  // Platform Targets
  // ---------------------------------------------------------------------------
  // Tracks platform-specific configuration, build targets, and
  // cross-compilation settings.
  // ---------------------------------------------------------------------------
  platformTargets: defineTable({
    name: v.string(),
    zigTarget: v.string(),
    os: v.union(
      v.literal("macos"),
      v.literal("windows"),
      v.literal("linux"),
      v.literal("freebsd"),
      v.literal("wasi")
    ),
    arch: v.union(
      v.literal("x86_64"),
      v.literal("aarch64"),
      v.literal("arm"),
      v.literal("riscv64"),
      v.literal("wasm32")
    ),
    abi: v.optional(v.string()),
    enabled: v.boolean(),
    components: v.array(v.string()),
    buildConfig: v.optional(v.string()),
    crossCompileFrom: v.optional(v.array(v.string())),
    notes: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_name", ["name"])
    .index("by_os", ["os"])
    .index("by_arch", ["arch"])
    .index("by_zig_target", ["zigTarget"]),

  // ---------------------------------------------------------------------------
  // MCP Server Registry
  // ---------------------------------------------------------------------------
  // Tracks MCP server availability, health, and usage statistics.
  // ---------------------------------------------------------------------------
  mcpServers: defineTable({
    name: v.string(),
    command: v.string(),
    args: v.optional(v.array(v.string())),
    description: v.optional(v.string()),
    enabled: v.boolean(),
    lastHealthCheck: v.optional(v.number()),
    status: v.optional(
      v.union(
        v.literal("healthy"),
        v.literal("degraded"),
        v.literal("down"),
        v.literal("unknown")
      )
    ),
    totalCalls: v.optional(v.number()),
    totalErrors: v.optional(v.number()),
    avgResponseTimeMs: v.optional(v.number()),
    capabilities: v.optional(v.array(v.string())),
    updatedAt: v.number(),
  })
    .index("by_name", ["name"])
    .index("by_status", ["status"]),
});
