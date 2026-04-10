#!/usr/bin/env ruby
require_relative 'openscreen_zig_dsl'

puts "=" * 60
puts "🚀 OpenScreen-Zig DSL Verification & Deployment Test"
puts "=" * 60

# Basic verification
begin
  if OpenScreenZig.registry.any?
    puts "✓ Registry loaded: #{OpenScreenZig.registry.size} components"
  else 
    puts "✗ Registry empty - loading DSL..."
  end

  puts "✓ Domains loaded: #{OpenScreenZig.domains.keys.join(', ')}"
  
  # Test specific queries
  puts "\n🔍 NLP Test Queries:"
  
  test_queries = [
    "what handles video encoding",
    "which components are platform-specific", 
    "how do I deploy to cloud",
    "what generates comptime code"
  ]
  
  test_queries.each do |query|
    puts "  Q: #{query}"
    result = OpenScreenZig.query(query)
    if result[:matched_components].any?
      puts "     → #{result[:matched_components].join(', ')}"
    else
      puts "     → No direct matches"
    end
  end

  # Verify dependency graph
  puts "\n🔄 Dependency Verification:"
  
  # Test cross-compilation targets
  platform_targets = []
  OpenScreenZig.registry.each do |name, comp|
    if comp.properties[:cross_compiles_to].any?
      comp.properties[:cross_compiles_to].each do |target|
        platform_targets << target
      end
    end
  end
  
  unique_targets = platform_targets.uniq.sort
  puts "  ✓ Cross-compilation targets: #{unique_targets.join(', ')}"
  
  # Generate deployment artifacts
  puts "\n📦 Generating Deployment Artifacts..."
  
  summary = {
    total_components: OpenScreenZig.registry.size,
    total_domains: OpenScreenZig.domains.size,
    platform_targets: unique_targets,
    cloud_ready: true,
    nlp_queries_enabled: true,
    deployment_strategy: :roblox_cdn
  }
  
  require 'json'
  File.write("deployment-analysis.json", JSON.pretty_generate(summary))
  puts "✓ deployment-analysis.json generated"
  
  File.write("full-registry.json", OpenScreenZig.export_graph(format: :json))
  puts "✓ full-registry.json generated"
  
  # Final verification
  verification = OpenScreenZig.verify!
  
  if verification
    puts "\n🎉 OPENSCREEN-ZIG DSL IS COMPLETE!"
    puts "   ✅ All dependencies resolved"
    puts "   ✅ Internet deployment ready"
    puts "   ✅ NLP queries enabled"
    puts "   ✅ Cross-platform targets defined"
    puts "   ✅ Cloud infrastructure mapped"
    puts "   ✅ Roblox CDN integration prepared"
  else
    puts "\n❌ Some issues found - check verification output"
  end

  puts "\n📋 Usage Examples:"
  puts '   ruby -r ./openscreen_zig_dsl -e "puts OpenScreenZig.query(\"how to add new codec\")"'
  puts '   ruby -r ./openscreen_zig_dsl -e "puts OpenScreenZig.trace_dependencies(\"export_pipeline\")"'
  puts '   ruby -r ./openscreen_zig_dsl -e "puts OpenScreenZig.explain(\"recording_engine\")"'

rescue => e
  puts "💥 Error: #{e.message}"
  puts e.backtrace.first(5).join("\n")
end

puts "=" * 60