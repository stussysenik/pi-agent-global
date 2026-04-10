# DSL Query
Use this skill when the user asks about the architecture, dependencies, or component relationships of the openscreen-zig project.

## Steps
1. Read `openscreen_zig_dsl.rb` to understand the current DSL state
2. Identify which domain(s) and component(s) the query relates to
3. Trace dependencies using the depends_on, touches, and renders_with relationships
4. Provide a clear answer with the relevant dependency chain
5. If code generation is needed, follow the Zig patterns defined in the component's `allocates_with` and `comptime_generates` properties