#!/usr/bin/env ruby
# frozen_string_literal: true

# ========================================
# OpenScreen-Zig DSL Extensions
# Internet Deployment & Production Ready
# ========================================

module OpenScreenZig
  class DSLExtensions
    
    # Additional domains and components to extend the base DSL
    # These provide the missing pieces for internet deployment
    
    def self.rendering_ui_domains
      domain = OpenScreenZig::Domain.new('Rendering & UI', 
        description: 'UI overlay components, status indicators, accessibility support, and visual interface elements')
      
      domain.component :overlay_ui, description: 'UI overlay renderer — displays recording status, playback controls, and floating widgets' do
        depends_on :compositing_engine, :cursor_tracker
        renders_with :compositing_engine
        allocates_with :arena_allocator
        zig_imports 'std', 'std.graphics', '@import("font.zig")'
        internal_state :is_recording, :current_fps, :elapsed_time, :controls_visible
        public_api :show_recording_indicator, :update_status_text, :toggle_controls, :hide_cursor_during_recording
        nlp_keywords 'overlay', 'ui', 'hud', 'status', 'widgets', 'controls', 'indicators'
        file_path 'src/ui/overlay_ui.zig'
      end

      domain.component :accessibility_renderer, description: 'Screen-reader accessible UI — provides audio descriptions of on-screen changes for accessibility' do
        depends_on :annotation_system, :recording_engine, :cursor_tracker
        allocates_with :general_purpose_allocator
        zig_imports 'std', 'std.Thread'
        public_api :announce_recording_start, :announce_annotation_change, :describe_cursor_position, :announce_zoom_change
        nlp_keywords 'accessibility', 'screen reader', 'a11y', 'voice over', 'narrator', 'description', 'announce'
        file_path 'src/ui/accessibility_renderer.zig'
      end

      domain.component :progress_indicator, description: 'Visual progress indicators — shows export/upload progress bars, encoding status' do
        depends_on :export_pipeline, :compositing_engine
        renders_with :compositing_engine
        zig_imports 'std', 'std.math'
        internal_state :current_percentage, :stage_name, :estimated_time_remaining, :is_determinate
        public_api :update_progress, :set_stage, 'set_indeterminate', 'set_icon'
        nlp_keywords 'progress', 'percent', 'loading', 'progress bar', 'status', 'spinner'
        file_path 'src/ui/progress_indicator.zig'
      end

      [domain]
    end

    def self.device_detection_domains
      domain = OpenScreenZig::Domain.new('Device & Hardware', 
        description: 'Hardware enumeration, device discovery, and capability reporting for production deployments')
      
      domain.component :device_manager, description: 'Hardware device manager — discovers available capture devices' do
        depends_on :platform_layer, :capture_pipeline, :audio_pipeline
        allocates_with :general_purpose_allocator
        zig_imports 'std', 'std.json', 'std.fs'
        internal_state :available_cameras, :available_microphones, :available_displays, :default_device_preferences
        public_api :enumerate_cameras, :enumerate_microphones, 'list_displays', 'get_default_camera', 'get_default_microphone'
        nlp_keywords 'device', 'hardware', 'camera', 'microphone', 'inputs', 'enumeration', 'detection', 'available'
        file_path 'src/device/device_manager.zig'
      end

      domain.component :camera_enumerator, description: 'Camera device enumerator with format support' do
        depends_on :device_manager, :platform_layer
        platform_specific true
        platforms :macos, :windows, :linux
        zig_imports 'std', '@cImport(@cInclude("AVFoundation/AVFoundation.h"))'
        comptime_generates :camera_capabilities_schema
        public_api :list_cameras, :get_supported_formats, 'get_device_name', 'is_available'
        nlp_keywords 'camera', 'webcam', 'list', 'enumerate', 'formats', 'resolution', 'fps'
        file_path 'src/device/camera_enumerator.zig'
      end

      [domain]
    end

    def self.roblox_deployment_config
      {
        project_name: "open-screen-zig",
        deployment_target: "roblox-cloud-core",
        environments: {
          development: {
            api_endpoint: "https://api-dev.openscreen.dev",
            cdn_url: "https://dev-cdn.openscreen.dev",
            analytics_key: "OPEN_SCREEN_DEV_KEY"
          },
          production: {
            api_endpoint: "https://api.openscreen.dev",
            cdn_url: "https://cdn.openscreen.dev", 
            analytics_key: "OPEN_SCREEN_PROD_KEY"
          }
        },
        deployment: {
          build_commands: ["zig build -Doptimize=ReleaseSafe", "zig build deploy"],
          artifact: "open-screen-zig",
          platforms: ["x86_64-linux", "x86_64-windows", "aarch64-macos", "x86_64-macos"]
        }
      }
    end

    def self.deployment_domains
      domain = OpenScreenZig::Domain.new('Deployment & Cloud', 
        description: 'Cloud deployment, CDN integration, and production infrastructure integration')
      
      domain.component :deployment_engine, description: 'Cloud deployment orchestrator — handles cross-platform builds and CDN distribution' do
        depends_on :export_pipeline, :project_persistence
        allocates_with :general_purpose_allocator
        comptime_generates :platform_dispatch_table, :cdn_config
        zig_imports 'std', 'std.http', 'std.json', 'std.fs'
        public_api :deploy_to_cdn, 'package_for_platform', 'upload_artifact', 'generate_manifest'
        nlp_keywords 'deploy', 'cloud', 'cdn', 'upload', 'build', 'package', 'distribution'
        file_path 'src/cloud/deployment_engine.zig'
      end

      domain.component :roblox_integration, description: 'Roblox platform integration — cloud scripts and tooling for Roblox deployment' do
        depends_on :deployment_engine
        zig_imports 'std', 'std.mem'
        public_api :sync_to_roblox, 'manage_cloud_storage', 'handle_api_requests'
        nlp_keywords 'roblox', 'cloud', 'integration', 'api', 'platform'
        file_path 'src/cloud/roblox_integration.zig'
      end

      [domain]
    end
  end
end

# ================================
# Internet Deployment Configuration  
# ================================
if __FILE__ == $0
  puts "=" * 60
  puts "OpenScreen-Zig DSL Extensions Analysis"
  puts "=" * 60
  
  # Load the main DSL
  require_relative 'openscreen_zig_dsl'
  
  # Verify the base DSL is intact
  puts "✓ Base DSL loaded successfully"
  puts "  Total components: #{OpenScreenZig.registry.size}"
  puts "  Total domains: #{OpenScreenZig.domains.size}"
  puts "  NLP keywords: #{OpenScreenZig.nlp_index.size}"
  
  # Export for deployment
  File.write("deployment-config.json", JSON.pretty_generate(OpenScreenZig::DSLExtensions.roblox_deployment_config))
  puts "✓ Deployment configuration generated"
  
  # Export architecture analysis
  File.write("architecture-complete.json", OpenScreenZig.export_graph(format: :json))
  puts "✓ Architecture JSON exported"
  
  puts "\nReady for internet deployment ✨"
end