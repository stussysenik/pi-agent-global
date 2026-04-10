# Zig Code Generation
Use this skill when the user wants to generate, scaffold, or implement Zig code for the openscreen-zig project.

## Steps
1. Read `openscreen_zig_dsl.rb` and find the relevant component(s)
2. Check the component's `depends_on`, `allocates_with`, `cross_compiles_to`, and `comptime_generates`
3. Check which platforms are needed (macOS, Windows, Linux)
4. Generate idiomatic Zig code with:
   - Explicit allocator parameters (never hidden allocations)
   - Proper error unions matching the component's error set
   - Platform-specific code using comptime `@hasDecl` or build options
   - Correct `@import` paths based on the dependency graph
5. Add corresponding tests following Zig test conventions
6. Update the DSL if new components or relationships are introduced