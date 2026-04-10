# Pi Agent — openscreen-zig-dsl

> Architectural DSL agent for the openscreen-zig Zig rewrite project.

## Overview

This Pi agent understands the architecture of the [openscreen-zig](https://github.com/nickptar/openscreen-zig) project through its Ruby DSL specification. It can:

- **Trace dependencies** between components using the DSL vocabulary (`depends_on`, `touches`, `renders_with`, etc.)
- **Explain impact** — what changes when a component is modified
- **Guide development** — help developers add new features by identifying touch points
- **Generate Zig code** that follows the architectural patterns defined in the DSL
- **Update the DSL** when the architecture evolves
- **Answer natural language queries** about the codebase structure and data flow

The agent is powered by **GLM 5.1** and uses **Claude Code skills** for code generation, analysis, and refactoring. Global state is persisted in **Convex**.

---

## Prerequisites

| Requirement | Version | Notes |
|---|---|---|
| Node.js | ≥ 18.x | Required for MCP servers via `npx` |
| Ruby | ≥ 3.0 | Required to execute the DSL (`openscreen_zig_dsl.rb`) |
| Zig | ≥ 0.13.0 | Required to compile generated Zig code |
| Convex account | — | Free tier works; used for global state backend |

---

## Quick Start

### 1. Clone and enter the project

```bash
git clone https://github.com/nickptar/rb-openscreen-zig-dsl.git
cd rb-openscreen-zig-dsl
```

### 2. Configure environment variables

Copy the example environment file and fill in your credentials:

```bash
cp .env.example .env
```

Then edit `.env` with your actual values (see [Environment Variables](#environment-variables) below).

### 3. Install dependencies

```bash
# MCP server packages (invoked via npx, no global install needed)
# If you want to pre-install for faster cold starts:
npm install -g @modelcontextprotocol/server-filesystem \
               @modelcontextprotocol/server-brave-search \
               @modelcontextprotocol/server-github \
               @convex-dev/mcp-server \
               @modelcontextprotocol/server-fetch
```

### 4. Set up Convex

If you're using Convex for the first time:

```bash
npx convex dev
```

This will prompt you to create a new project or link to an existing one. The schema in `.pi/convex/schema.ts` will be deployed automatically.

### 5. Start the agent

```bash
pi start
# or, if using the CLI directly:
npx @anthropic/pi-agent --config .pi/agent.yaml
```

---

## Environment Variables

| Variable | Required | Description |
|---|---|---|
| `BRAVE_API_KEY` | Yes | Brave Search API key — used by the `brave-search` MCP server for web lookups (Zig docs, OpenScreen source) |
| `GITHUB_TOKEN` | Yes | GitHub personal access token — used by the `github` MCP server for repository access |
| `CONVEX_URL` | Yes | Convex deployment URL — used by the `convex` MCP server for global state backend |
| `GLM_API_KEY` | No | API key for GLM 5.1 model (if using a direct API; may not be needed if proxied through Pi) |
| `ANTHROPIC_API_KEY` | No | API key for Claude Code skills (if the skills layer calls Claude directly) |
| `PI_SESSION_ID` | No | Override the auto-generated session ID for agent sessions |
| `ZIG_GLOBAL_CACHE_DIR` | No | Override the Zig global cache directory (default: `~/.cache/zig`) |
| `LOG_LEVEL` | No | Logging verbosity: `debug`, `info`, `warn`, `error` (default: `info`) |

### Getting API Keys

- **Brave Search**: Sign up at [brave.com/search/api](https://brave.com/search/api/) — free tier available
- **GitHub Token**: Go to [github.com/settings/tokens](https://github.com/settings/tokens) — create a token with `repo` scope
- **Convex URL**: Run `npx convex dev` to create a project; the URL is printed in the output and saved to `.convex/`

---

## Configuration Files

| File | Purpose |
|---|---|
| `.pi/agent.yaml` | Main agent configuration — model, skills, prompts, DSL vocabulary |
| `.pi/mcp.json` | MCP server definitions and connection details |
| `.pi/skills.json` | Claude Code skill definitions — what the agent can do |
| `.pi/convex/schema.ts` | Convex database schema — tables for components, dependencies, sessions, etc. |

---

## How the DSL Works

The openscreen-zig project uses a Ruby DSL to declaratively define the architecture of a Zig rewrite of [OpenScreen](https://openscreen.com). The DSL lives in `openscreen_zig_dsl.rb` at the project root.

### DSL Vocabulary

| Keyword | Meaning | Example |
|---|---|---|
| `depends_on` | A requires B to function | `ScreenCapture depends_on AVFoundation` |
| `edited_by` | A can be modified by B | `CapturePipeline edited_by CaptureEditor` |
| `touches` | A reads or writes state owned by B | `AutoZoom touches ScreenCapture` |
| `renders_with` | A uses B for rendering output | `OverlayUI renders_with MetalRenderer` |
| `ui_behavior` | A has a UI interaction pattern | `ZoomSlider ui_behavior ContinuousRange` |
| `allocates_with` | A uses a specific Zig allocator | `CapturePipeline allocates_with ArenaAllocator` |
| `comptime_generates` | A produces comptime-generated code | `PlatformBridge comptime_generates DarwinBackend` |
| `cross_compiles_to` | A has platform-specific implementations | `WindowManager cross_compiles_to [macos, windows, linux]` |

### DSL Structure

```ruby
# Example from openscreen_zig_dsl.rb
OpenScreenZig::DSL.define do
  domain "CapturePipeline" do
    component "ScreenCapture" do
      description "Captures screen frames using platform-native APIs"
      source_file "src/capture/screen_capture.zig"
      depends_on "AVFoundation", "CoreGraphics"
      allocates_with "ArenaAllocator"
      cross_compiles_to "macos", "windows", "linux"
    end
  end
end
```

The agent parses this DSL and builds an in-memory dependency graph that it uses to answer queries and generate code.

---

## Available NLP Queries

You can ask the agent questions in natural language. Here are examples of supported query patterns:

### Architecture & Dependencies

- *"What components does `ScreenCapture` depend on?"*
- *"What touches `CapturePipeline`?"*
- *"Show me the dependency graph for the `ZoomEngine` domain"*
- *"What is the data flow for screen capture to overlay render?"*

### Impact Analysis

- *"What do I need to change to add a new video encoder?"*
- *"What breaks if I remove `CoreGraphics` from `ScreenCapture`?"*
- *"Which files are affected by modifying `AutoZoom`?"*

### Platform & Cross-Compilation

- *"Which platform-specific code is needed for Windows support?"*
- *"What components only exist on macOS?"*
- *"Generate the Linux implementation of `WindowManager`"*

### Code Generation

- *"Generate a new component `AudioMixer` in the `MediaPipeline` domain"*
- *"Create the Zig skeleton for a component that depends on `Renderer`"*
- *"Write the comptime switch for `PlatformBridge` across all platforms"*

### Debugging & Analysis

- *"Why does `OverlayUI` need `MetalRenderer`?"*
- *"Analyze the allocator usage in the capture pipeline"*
- *"Review the dependency structure for circular references"*

---

## Convex Integration

The agent uses [Convex](https://convex.dev) as its global state backend. All architectural knowledge extracted from the DSL is persisted in Convex tables.

### Tables

| Table | Purpose |
|---|---|
| `components` | Registry of all DSL-defined components with domain, source file, dependencies, and platform targets |
| `dependencies` | Directed edges in the dependency graph — `from`, `to`, and relationship type |
| `agentSessions` | Active and past agent sessions — tracks model, query count, and session context |
| `changeHistory` | Audit trail of all changes made to components — who, what, when |
| `queryLog` | Log of all NLP queries with detected intent and referenced components |
| `dslSnapshots` | Point-in-time snapshots of the full DSL state for versioning |
| `platformTargets` | Per-platform component mapping and cross-compilation configuration |
| `allocatorRegistry` | Zig allocator usage per component with memory strategy metadata |

### Syncing DSL → Convex

When the agent starts (or when the DSL file changes), the agent:

1. Parses `openscreen_zig_dsl.rb` using the Ruby runtime
2. Extracts all components, dependencies, and metadata
3. Writes to the `components` and `dependencies` tables in Convex
4. Creates a snapshot in `dslSnapshots`

This ensures the agent always has the latest architectural state available.

### Querying Convex Directly

You can query the Convex backend directly if needed:

```bash
npx convex run components:list
npx convex run dependencies:trace '{ "component": "ScreenCapture" }'
npx convex run agentSessions:active
```

---

## MCP Servers

The agent connects to several MCP (Model Context Protocol) servers for extended capabilities:

| Server | Purpose |
|---|---|
| `filesystem` | Read and write local files — the DSL, generated Zig code, configs |
| `brave-search` | Web search — look up Zig documentation, OpenScreen API references, library docs |
| `github` | GitHub API — interact with the openscreen-zig repository, open issues, create PRs |
| `convex` | Convex backend — query and mutate global state, run functions |
| `zig-docs` | Fetch and parse Zig standard library documentation |

All servers are defined in `.pi/mcp.json` and started automatically by the Pi agent runtime.

---

## Skills

The agent has the following Claude Code skills available (defined in `.pi/skills.json`):

| Skill | Description |
|---|---|
| `code_generation` | Generate Zig code following DSL-defined architectural patterns |
| `code_analysis` | Analyze existing Zig code against the DSL specification |
| `refactoring` | Refactor Zig code while maintaining DSL-defined dependencies |
| `dependency_tracing` | Trace component dependencies through the DSL graph |
| `nlp_query` | Answer natural language questions about the architecture |
| `platform_targeting` | Generate platform-specific code for macOS, Windows, Linux |
| `documentation` | Generate documentation from the DSL specification |
| `testing` | Generate Zig test stubs following the DSL's testing vocabulary |
| `migration` | Guide migration of components from the original OpenScreen codebase |

---

## Project Structure

```
rb-openscreen-zig-dsl/
├── .env.example              # Environment variable template
├── .pi/
│   ├── agent.yaml            # Main agent configuration
│   ├── mcp.json              # MCP server definitions
│   ├── skills.json           # Skill definitions
│   ├── convex/
│   │   └── schema.ts         # Convex database schema
│   └── README.md             # This file
├── openscreen_zig_dsl.rb     # The Ruby DSL specification
├── src/                      # Generated Zig source output
└── README.md                 # Project root README
```

---

## Troubleshooting

### MCP servers fail to start

Ensure you have Node.js ≥ 18 and `npx` is available. Try running the server command directly:

```bash
npx -y @modelcontextprotocol/server-filesystem .
```

### Convex connection errors

Verify your `CONVEX_URL` is correct and the deployment is active:

```bash
npx convex env
```

### DSL parsing errors

Ensure `openscreen_zig_dsl.rb` is valid Ruby and follows the DSL syntax. Run:

```bash
ruby -c openscreen_zig_dsl.rb
```

### Agent returns stale data

The agent caches DSL state. Force a re-sync:

```bash
pi sync --force
```

---

## License

This Pi agent configuration is part of the rb-openscreen-zig-dsl project. See the project root for license information.