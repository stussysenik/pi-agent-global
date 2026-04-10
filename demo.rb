#!/usr/bin/env ruby
require_relative 'openscreen_zig_dsl'

puts "🎮 OpenScreen-Zig DSL Demo - Live Interactive"
puts "=" * 45

# Quick live examples
puts "\n✅ LIVE DSL ACCESS:"

puts "\n📊 Total components: #{OpenScreenZig.registry.size}"

# Show some actual queries
query = "what handles screen capture"
result = OpenScreenZig.query(query)
puts "\n🔍 '#{query}'":
puts "   → #{result[:matched_components].join(', ')}"

query2 = "how do I add video encoding"
result2 = OpenScreenZig.query(query2)  
puts "\n🔍 '#{query2}':"
puts "   → #{result2[:matched_components].join(', ')}"

puts "\n🎯 AVAILABLE COMPONENTS:"
OpenScreenZig.domains.each do |name, domain|
  puts "  #{name}: #{domain.components.size} components"
end

puts "\n🎯 TO TRY IN IRB:"
puts "irb -r ./openscreen_zig_dsl"
puts "OpenScreenZig.query('what handles video')"
puts "OpenScreenZig.explain('recording_engine')"
puts "OpenScreenZig.trace_dependencies('export_pipeline')"