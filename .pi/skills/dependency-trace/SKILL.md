# Dependency Trace

Use this skill when the user wants to understand what components are affected by a change, or what a component depends on.

## Steps

1. Read `openscreen_zig_dsl.rb`
2. Identify the starting component
3. For forward dependencies: follow `depends_on` recursively
4. For reverse dependencies: follow `touches` and `edited_by`
5. For data flow: follow `renders_with` and the recording pipeline
6. Present the result as a tree or graph showing the dependency chain
7. Highlight critical paths and platform-specific branches