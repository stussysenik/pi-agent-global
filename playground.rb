#!/usr/bin/env ruby
# OpenScreen-Zig DSL Interactive Playground
# This gives you live access to the architecture knowledge base

puts "🎪 OpenScreen-Zig DSL Interactive Playground"
puts "=" * 50

# Load the DSL
require_relative 'openscreen_zig_dsl'

# Quick verification
puts "\n📊 DSL Status:"
puts "  Components: #{OpenScreenZig.registry.size}"
puts "  Domains: #{OpenScreenZig.domains.keys.join(', ')}"

# Let's explore interactively!
# Here are some examples to try:

puts "\n🎯 Quick Demo Queries:"
puts ""

# 1. Ask the DSL questions
examples = [
  "which components handle video encoding",
  "what do I need to change to add a new codec", 
  "how does audio stay in sync with video",
  "what are the platform-specific components"
]

examples.each_with_index do |query, i|
  puts "#{i+1}. \"#{query}\""
  result = OpenScreenZig.query(query)
  puts "   → #{result[:matched_components].join(', ') if result[:matched_components].any?}"
  puts ""
end

# 2. Dive deep into any component
puts "\n🔍 Deep Dive Examples:"
names = ['recording_engine', 'capture_pipeline', 'zoom_engine', 'platform_layer']

names.each_with_index do |name, i|
  puts "#{i+1}. #{name}:"
  comp = OpenScreenZig.registry[name.to_sym]
  next unless comp
  puts "   • Description: #{comp.description}" unless comp.description.empty?
  puts "   • File: #{comp.properties[:file_path]}" if comp.properties[:file_path]
  puts "   • Depends on: #{comp.properties[:depends_on].join(', ')}" if comp.properties[:depends_on].any?
  puts ""
end

# 3. Show the interactive REPL interface
puts "\n🖥️  Try these in Ruby REPL:"
puts ""
puts "# Start interactive session:"
puts "irb -r ./openscreen_zig_dsl -r ./playground"
puts ""
puts "# Then type these:"
puts "OpenScreenZig.query('what handles screen capture')"
puts "OpenScreenZig.explain('codec_manager')"
puts "OpenScreenZig.trace_dependencies('export_pipeline')"
puts "OpenScreenZig.analyze_impact(['recording_engine'], ['export_pipeline'])"
puts ""

# 4. Show the component relationships
puts "\n🔗 Architecture Graph Preview:")
puts "This DSL represents a flow like:"
puts "Project → Capture → Audio → Recording → Timeline → Export"
puts ""

# 5. Ready to use!
puts "💡 Ready to try it yourself!"
puts ""
puts "USAGE:"
puts "  Interactive: irb -r ./openscreen_zig_dsl -r ./playground"
puts "  File: ruby playground.rb"
puts "  Direct: ruby -r ./openscreen_zig_dsl -e \"puts OpenScreenZig.summary\""