#!/bin/bash
# Setup script for Pi agent with LM Studio
# Run this once to configure Pi for the openscreen-zig-dsl project

PI_DIR="$HOME/.pi/agent"
mkdir -p "$PI_DIR"

# Create models.json for LM Studio (OpenAI-compatible API)
cat > "$PI_DIR/models.json" << 'MODELS'
{
  "customModels": [
    {
      "id": "lmstudio-local",
      "name": "LM Studio (Local)",
      "provider": "openai",
      "modelName": "local-model",
      "baseUrl": "http://localhost:1234/v1",
      "toolSupport": true,
      "contextWindow": 128000,
      "maxOutputTokens": 8192,
      "thinking": false
    }
  ]
}
MODELS

# Create global settings
cat > "$PI_DIR/settings.json" << 'SETTINGS'
{
  "thinking": "medium",
  "tools": ["read", "bash", "edit", "write", "grep", "find", "ls"]
}
SETTINGS

# Create global AGENTS.md
cat > "$PI_DIR/AGENTS.md" << 'AGENTS'
# Global Pi Agent Instructions

- Follow Zig best practices: explicit allocators, error unions, comptime where appropriate
- Use the Ruby DSL as the source of truth for architecture
- Always run `zig fmt` on generated Zig code
- Prefer platform-agnostic code with platform-specific implementations in separate files
AGENTS

echo "✅ Pi agent global config created at $PI_DIR"
echo ""
echo "Next steps:"
echo "  1. Start LM Studio and load a model"
echo "     - Download a model from LM Studio hub (e.g., Qwen, Llama)"
echo "     - Click 'Start Server' in LM Studio (default port 1234)"
echo ""
echo "  2. Run pi with LM Studio:"
echo "     cd $(pwd)"
echo "     pi --model lmstudio-local"
echo ""
echo "  Or use Claude (default):"
echo "     export ANTHROPIC_API_KEY=sk-ant-..."
echo "     pi"
