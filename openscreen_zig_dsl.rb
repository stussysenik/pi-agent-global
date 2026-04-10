# frozen_string_literal: true

# =============================================================================
# OpenScreen-Zig DSL — Architectural Specification & Agent Knowledge Base
# =============================================================================
#
# This file serves as:
#   1. A human-readable architectural spec for openscreen-zig (Zig rewrite of OpenScreen)
#   2. An agent-parseable knowledge base so AI agents can reason about the codebase
#   3. An NLP DSL — prompt with natural language and it explains what to do
#   4. A dependency graph and component registry — single source of truth for what touches what
#
# DSL Vocabulary (portfolio-forever pattern):
#   depends_on         — what a component needs to function
#   edited_by          — what editor/mutation system modifies it
#   touches            — what else changes when this changes
#   renders_with       — which rendering components display this
#   ui_behavior        — overflow, content count, empty states
#   allocates_with     — Zig allocator strategy (gpa, arena, page_allocator, etc.)
#   comptime_generates — what is produced at comptime (Zig compile-time execution)
#   cross_compiles_to  — target platforms this component builds for
#
# Zig Concepts Used Throughout:
#   - Allocators: std.mem.Allocator, GeneralPurposeAllocator, ArenaAllocator
#   - Comptime: compile-time code execution, type generation
#   - @import: module import system
#   - @embedFile: compile-time file embedding
#   - build.zig: build configuration and cross-compilation
#   - Error sets: explicit error handling with try/catch
#   - Slices and sentinel-terminated pointers for C interop
# =============================================================================

require 'json'
require 'set'

# =============================================================================
# DSL Core — Registry, Graph Engine, and Query System
# =============================================================================

module OpenScreenZig
  # Global registry of all components and their relationships
  @registry = {}
  @dependency_graph = {}
  @reverse_dependencies = {}
  @nlp_index = {}

  # ---------------------------------------------------------------------------
  # Component: the fundamental unit of architecture
  # ---------------------------------------------------------------------------
  class Component
    attr_reader :name, :domain, :description, :properties

    def initialize(name, domain:, description: '')
      @name = name
      @domain = domain
      @description = description
      @properties = {
        depends_on: [],
        edited_by: [],
        touches: [],
        renders_with: [],
        ui_behavior: {},
        allocates_with: nil,
        comptime_generates: [],
        cross_compiles_to: [],
        zig_imports: [],
        error_set: [],
        platform_specific: false,
        platforms: [],
        nlp_keywords: [],
        file_path: nil,
        public_api: [],
        internal_state: []
      }
    end

    # --- DSL Vocabulary Methods ---

    def depends_on(*components)
      @properties[:depends_on] = components.flatten
    end

    def edited_by(*editors)
      @properties[:edited_by] = editors.flatten
    end

    def touches(*components)
      @properties[:touches] = components.flatten
    end

    def renders_with(*renderers)
      @properties[:renders_with] = renderers.flatten
    end

    def ui_behavior(overflow: nil, content_count: nil, empty_state: nil, **opts)
      @properties[:ui_behavior] = {
        overflow: overflow,
        content_count: content_count,
        empty_state: empty_state
      }.merge(opts)
    end

    def allocates_with(strategy)
      @properties[:allocates_with] = strategy
    end

    def comptime_generates(*artifacts)
      @properties[:comptime_generates] = artifacts.flatten
    end

    def cross_compiles_to(*targets)
      @properties[:cross_compiles_to] = targets.flatten
    end

    # --- Zig-Specific Properties ---

    def zig_imports(*imports)
      @properties[:zig_imports] = imports.flatten
    end

    def error_set(*errors)
      @properties[:error_set] = errors.flatten
    end

    def platform_specific(value = true)
      @properties[:platform_specific] = value
    end

    def platforms(*platforms)
      @properties[:platforms] = platforms.flatten
    end

    def nlp_keywords(*keywords)
      @properties[:nlp_keywords] = keywords.flatten
      # Register in global NLP index for semantic lookup
      keywords.flatten.each do |kw|
        OpenScreenZig.register_nlp_keyword(kw, self)
      end
    end

    def file_path(path)
      @properties[:file_path] = path
    end

    def public_api(*methods)
      @properties[:public_api] = methods.flatten
    end

    def internal_state(*fields)
      @properties[:internal_state] = fields.flatten
    end

    def to_h
      { name: @name, domain: @domain, description: @description, properties: @properties }
    end

    def summary
      lines = ["[#{@domain}] #{@name}"]
      lines << "  Description: #{@description}"
      lines << "  Depends on: #{@properties[:depends_on].join(', ')}" unless @properties[:depends_on].empty?
      lines << "  Touches: #{@properties[:touches].join(', ')}" unless @properties[:touches].empty?
      lines << "  Allocator: #{@properties[:allocates_with]}" if @properties[:allocates_with]
      lines << "  Platforms: #{@properties[:cross_compiles_to].join(', ')}" unless @properties[:cross_compiles_to].empty?
      lines.join("\n")
    end
  end

  # ---------------------------------------------------------------------------
  # Domain: a cluster of related components
  # ---------------------------------------------------------------------------
  class Domain
    attr_reader :name, :description, :components

    def initialize(name, description: '')
      @name = name
      @description = description
      @components = {}
    end

    def component(name, description: '', &block)
      comp = Component.new(name, domain: @name, description: description)
      comp.instance_eval(&block) if block_given?
      @components[name] = comp
      OpenScreenZig.register_component(comp)
      comp
    end

    def to_h
      {
        domain: @name,
        description: @description,
        components: @components.transform_values(&:to_h)
      }
    end
  end

  # ---------------------------------------------------------------------------
  # Class-level registry methods
  # ---------------------------------------------------------------------------
  def self.register_component(component)
    @registry[component.name] = component
    deps = component.properties[:depends_on]
    @dependency_graph[component.name] = deps
    # Build reverse dependency map
    deps.each do |dep|
      @reverse_dependencies[dep] ||= []
      @reverse_dependencies[dep] << component.name
    end
  end

  def self.register_nlp_keyword(keyword, component)
    @nlp_index[keyword.downcase] ||= []
    @nlp_index[keyword.downcase] << component.name
  end

  def self.registry
    @registry
  end

  def self.dependency_graph
    @dependency_graph
  end

  def self.reverse_dependencies
    @reverse_dependencies
  end

  def self.nlp_index
    @nlp_index
  end

  def self.set_domains(domains_hash)
    @domains = domains_hash
  end

  def self.domains
    @domains
  end

  # ---------------------------------------------------------------------------
  # NLP Query Interface
  # ---------------------------------------------------------------------------
  # Ask a natural-language question and get a structured answer.
  # Examples:
  #   "what do I need to change to add a new annotation type?"
  #   "which components handle video encoding?"
  #   "what does the capture pipeline depend on?"
  # ---------------------------------------------------------------------------
  def self.query(natural_language_query)
    tokens = natural_language_query.downcase.split(/\s+/)
    matched_components = Set.new

    tokens.each do |token|
      @nlp_index.each do |keyword, component_names|
        if token.include?(keyword) || keyword.include?(token)
          component_names.each { |cn| matched_components.add(cn) }
        end
      end
    end

    # Also try exact phrase matching for compound terms
    query_lower = natural_language_query.downcase
    @nlp_index.each do |keyword, component_names|
      if query_lower.include?(keyword)
        component_names.each { |cn| matched_components.add(cn) }
      end
    end

    results = matched_components.map { |cn| @registry[cn] }.compact

    {
      query: natural_language_query,
      matched_components: results.map(&:name),
      details: results.map(&:to_h),
      impact_analysis: analyze_impact(results.map(&:name))
    }
  end

  # ---------------------------------------------------------------------------
  # Dependency Tracing — trace the full dependency chain for a component
  # ---------------------------------------------------------------------------
  def self.trace_dependencies(component_name, depth: 5)
    key = component_name.to_sym
    return { error: "Component '#{component_name}' not found" } unless @registry[key]

    visited = Set.new
    chain = []

    traverse = lambda do |name, current_depth|
      return if current_depth > depth
      return if visited.include?(name)

      visited.add(name)
      comp = @registry[name.to_sym]
      if comp
        chain << {
          component: name,
          depth: current_depth,
          depends_on: comp.properties[:depends_on]
        }
        comp.properties[:depends_on].each { |dep| traverse.call(dep, current_depth + 1) }
      end
    end

    traverse.call(key, 0)
    { root: key, chain: chain, total_reachable: chain.length }
  end

  # ---------------------------------------------------------------------------
  # Change Impact Analysis — what breaks if you change a component
  # ---------------------------------------------------------------------------
  def self.analyze_impact(component_names)
    component_names = Array(component_names).map { |cn| cn.to_sym }
    impacted = Set.new

    component_names.each do |cn|
      # Direct reverse dependencies
      (@reverse_dependencies[cn] || []).each { |r| impacted.add(r) }
      # Touch relationships
      comp = @registry[cn]
      if comp
        comp.properties[:touches].each { |t| impacted.add(t) }
      end
    end

    # Second-order impact
    second_order = Set.new
    impacted.each do |imp|
      (@reverse_dependencies[imp] || []).each { |r| second_order.add(r) }
    end

    {
      changed: component_names,
      directly_impacted: impacted.to_a,
      second_order_impact: second_order.to_a,
      total_blast_radius: impacted.length + second_order.length
    }
  end

  # ---------------------------------------------------------------------------
  # Build Dependency Graph Export
  # ---------------------------------------------------------------------------
  def self.export_graph(format: :json)
    case format
    when :json
      {
        components: @registry.transform_values(&:to_h),
        dependency_graph: @dependency_graph,
        reverse_dependencies: @reverse_dependencies,
        nlp_index: @nlp_index
      }.to_json
    when :dot
      lines = ['digraph OpenScreenZig {', '  rankdir=LR;']
      @dependency_graph.each do |component, deps|
        deps.each do |dep|
          lines << "  \"#{dep}\" -> \"#{component}\";"
        end
      end
      lines << '}'
      lines.join("\n")
    end
  end
end

# =============================================================================
# Domain 1: System Root
# =============================================================================
# The Zig application entry point, build system, and platform target definitions.
# This is the foundation — build.zig defines cross-compilation, module resolution,
# and the top-level dependency tree. Every other domain is reachable from here.
#
# Zig Concepts:
#   - build.zig: declarative build configuration using Zig's build system
#   - @import("root"): accessing the root source file
#   - Cross-compilation: native support for x86_64-windows, x86_64-macos, x86_64-linux
#   - Target triple resolution
# =============================================================================

system_root = OpenScreenZig::Domain.new('System Root',
  description: 'Zig application entry point, build system (build.zig), and platform targets'
)

system_root.component :build_zig,
  description: 'Build configuration — defines targets, optimizations, module imports, and link steps' do

  depends_on :zig_compiler, :platform_layer
  touches :all_modules
  allocates_with :build_runner_gpa
  comptime_generates :module_import_table, :c_header_bindings, :target_config
  cross_compiles_to :x86_64_macos, :aarch64_macos, :x86_64_windows, :x86_64_linux, :aarch64_ios, :aarch64_ios_sim
  zig_imports 'std', 'std.Build', 'std.Build.Step'
  public_api :build, :addExecutable, :addModule, :linkFramework, :linkSystemLibrary
  nlp_keywords 'build', 'zig build', 'compile', 'make', 'target', 'cross-compile', 'build.zig', 'ios', 'iphone', 'ipad'
  file_path 'build.zig'
end

system_root.component :main_entry,
  description: 'Application entry point — initializes allocators, starts the event loop, and orchestrates subsystem startup' do

  depends_on :build_zig, :platform_layer, :project_persistence, :capture_pipeline
  touches :all_subsystems
  allocates_with :general_purpose_allocator
  zig_imports 'std', '@import("platform.zig")', '@import("capture.zig")', '@import("audio.zig")'
  error_set :OutOfMemory, :SubsystemInitFailed, :PlatformUnsupported
  public_api :main
  nlp_keywords 'main', 'entry', 'startup', 'init', 'initialize', 'bootstrap', 'app start'
  file_path 'src/main.zig'
end

system_root.component :zig_compiler,
  description: 'Minimum Zig version requirement and compiler feature assumptions (comptime, async, etc.)' do

  comptime_generates :type_info, :builtin_functions
  nlp_keywords 'compiler', 'zig', 'version', 'comptime', 'compile-time'
  file_path 'build.zig.zon'
end

# =============================================================================
# Domain 2: Capture Pipeline
# =============================================================================
# Screen/window source selection — equivalent to Electron's desktopCapturer.
# Handles webcam capture and platform-specific APIs:
#   - macOS: CGWindowListCreate, CGWindowListCreateImage, SCDisplayStream
#   - Windows: DXGI Desktop Duplication, Windows.Graphics.Capture
#   - Linux: X11/XRandR, Wayland (xdg-desktop-capture-portal), PipeWire
#
# Zig Concepts:
#   - C interop via @cImport for platform APIs
#   - Sentinel-terminated pointers for C string passing
#   - Allocator-passing pattern for frame buffer management
# =============================================================================

capture_pipeline = OpenScreenZig::Domain.new('Capture Pipeline',
  description: 'Screen/window source selection, webcam capture, and platform-specific capture APIs'
)

capture_pipeline.component :capture_pipeline,
  description: 'Top-level capture orchestrator — manages source selection, frame acquisition, and frame dispatch' do

  depends_on :platform_layer, :frame_buffer_pool
  touches :recording_engine, :compositing_engine, :cursor_tracker
  allocates_with :arena_allocator
  zig_imports 'std', '@import("platform.zig")', '@import("frame_buffer.zig")'
  error_set :CaptureUnsupported, :PermissionDenied, :SourceNotFound
  public_api :start_capture, :stop_capture, :list_sources, :select_source, :get_frame
  internal_state :active_source, :frame_rate, :is_capturing
  nlp_keywords 'capture', 'screen', 'record', 'desktop', 'source', 'window capture', 'screen capture'
  file_path 'src/capture/capture.zig'
end

capture_pipeline.component :macos_capture,
  description: 'macOS-specific capture using CoreGraphics — CGWindowListCreateImage, SCDisplayStream for high-performance screen capture' do

  depends_on :capture_pipeline, :platform_layer
  allocates_with :general_purpose_allocator
  platform_specific true
  platforms :macos
  cross_compiles_to :x86_64_macos, :aarch64_macos
  zig_imports 'std', '@cImport(@cInclude("CoreGraphics/CoreGraphics.h"))',
              '@cImport(@cInclude("CoreMedia/CoreMedia.h"))',
              '@cImport(@cInclude("ScreenCaptureKit/ScreenCaptureKit.h"))'
  public_api :create_stream, :capture_frame, :release_stream
  error_set :CGError, :NoScreenRecordingPermission
  nlp_keywords 'macos', 'coregraphics', 'cgwindow', 'screencapturekit', 'scdisplaystream', 'quartz'
  file_path 'src/capture/macos_capture.zig'
end

capture_pipeline.component :windows_capture,
  description: 'Windows-specific capture using DXGI Desktop Duplication API and Windows.Graphics.Capture' do

  depends_on :capture_pipeline, :platform_layer
  allocates_with :general_purpose_allocator
  platform_specific true
  platforms :windows
  cross_compiles_to :x86_64_windows
  zig_imports 'std', '@cImport(@cInclude("dxgi.h"))', '@cImport(@cInclude("d3d11.h"))'
  public_api :duplicate_output, :acquire_next_frame, :release_frame
  error_set :DXGI_ERROR, :D3D11Error
  nlp_keywords 'windows', 'dxgi', 'desktop duplication', 'directx', 'd3d11', 'graphics capture'
  file_path 'src/capture/windows_capture.zig'
end

capture_pipeline.component :linux_capture,
  description: 'Linux-specific capture — X11 via XRandR for X11 sessions, PipeWire portal for Wayland sessions' do

  depends_on :capture_pipeline, :platform_layer
  allocates_with :general_purpose_allocator
  platform_specific true
  platforms :linux
  cross_compiles_to :x86_64_linux
  zig_imports 'std', '@cImport(@cInclude("X11/Xlib.h"))', '@cImport(@cInclude("X11/extensions/Xrandr.h"))',
              '@cImport(@cInclude("pipewire/pipewire.h"))'
  public_api :x11_capture_init, :wayland_capture_init, :get_frame_x11, :get_frame_wayland
  error_set :X11Error, :WaylandError, :PipeWireError
  nlp_keywords 'linux', 'x11', 'wayland', 'xrandr', 'pipewire', 'xdg', 'portal', 'screen capture linux'
  file_path 'src/capture/linux_capture.zig'
end

capture_pipeline.component :webcam_capture,
  description: 'Webcam/video device capture with format negotiation and frame extraction' do

  depends_on :capture_pipeline, :platform_layer
  allocates_with :arena_allocator
  zig_imports 'std'
  public_api :enumerate_devices, :open_device, :start_stream, :read_frame
  error_set :DeviceNotFound, :FormatNotSupported, :DeviceBusy
  nlp_keywords 'webcam', 'camera', 'video device', 'v4l2', 'avfoundation'
  file_path 'src/capture/webcam_capture.zig'
end

capture_pipeline.component :frame_buffer_pool,
  description: 'Lock-free ring buffer pool for captured frames — avoids allocation in the hot path' do

  depends_on :capture_pipeline
  allocates_with :page_allocator
  zig_imports 'std', 'std.atomic'
  comptime_generates :ring_buffer_type
  internal_state :buffers, :write_index, :read_index, :capacity
  public_api :acquire_buffer, :release_buffer, :next_frame
  nlp_keywords 'frame buffer', 'ring buffer', 'pool', 'double buffer', 'triple buffer'
  file_path 'src/capture/frame_buffer_pool.zig'
end

# =============================================================================
# Domain 3: Audio Pipeline
# =============================================================================
# Microphone and system audio capture, mixing, and synchronization.
# Platform-specific backends:
#   - macOS: CoreAudio, AUHAL (Audio Unit HAL)
#   - Windows: WASAPI (Windows Audio Session API)
#   - Linux: PulseAudio / PipeWire
#
# Zig Concepts:
#   - Real-time audio constraints require careful allocator choices
#   - C interop for all platform audio APIs
#   - Synchronization via std.Thread.Mutex and std.Thread.Condition
# =============================================================================

audio_pipeline = OpenScreenZig::Domain.new('Audio Pipeline',
  description: 'Microphone capture, system audio capture, audio mixing, and A/V synchronization'
)

audio_pipeline.component :audio_pipeline,
  description: 'Audio pipeline orchestrator — manages audio sources, mixing, and synchronization with video frames' do

  depends_on :platform_layer, :audio_mixer
  touches :recording_engine, :export_pipeline
  allocates_with :arena_allocator
  zig_imports 'std', '@import("platform/audio.zig")'
  public_api :start_audio_capture, :stop_audio_capture, :set_audio_source, :get_audio_levels
  error_set :AudioDeviceNotFound, :AudioFormatError, :BufferOverrun
  nlp_keywords 'audio', 'microphone', 'sound', 'mic', 'record audio', 'system audio'
  file_path 'src/audio/audio_pipeline.zig'
end

audio_pipeline.component :macos_audio,
  description: 'macOS CoreAudio backend — uses AUHAL for microphone capture and ScreenCaptureKit audio tap for system audio' do

  depends_on :audio_pipeline, :platform_layer
  allocates_with :general_purpose_allocator
  platform_specific true
  platforms :macos
  zig_imports 'std', '@cImport(@cInclude("CoreAudio/CoreAudio.h"))',
              '@cImport(@cInclude("AudioToolbox/AudioToolbox.h"))'
  public_api :create_audio_unit, :start_io, :stop_io, :get_buffer
  error_set :CoreAudioError, :AudioUnitError
  nlp_keywords 'coreaudio', 'auhal', 'macos audio', 'audio unit'
  file_path 'src/audio/macos_audio.zig'
end

audio_pipeline.component :windows_audio,
  description: 'Windows WASAPI backend — IAudioClient for microphone, loopback capture for system audio' do

  depends_on :audio_pipeline, :platform_layer
  allocates_with :general_purpose_allocator
  platform_specific true
  platforms :windows
  zig_imports 'std', '@cImport(@cInclude("audioclient.h"))', '@cImport(@cInclude("mmdeviceapi.h"))'
  public_api :create_audio_client, :start_loopback, :get_buffer
  error_set :WASAPIError, :COMError
  nlp_keywords 'wasapi', 'windows audio', 'loopback', 'audio client'
  file_path 'src/audio/windows_audio.zig'
end

audio_pipeline.component :linux_audio,
  description: 'Linux audio backend — PulseAudio for older systems, PipeWire for modern desktops' do

  depends_on :audio_pipeline, :platform_layer
  allocates_with :general_purpose_allocator
  platform_specific true
  platforms :linux
  zig_imports 'std', '@cImport(@cInclude("pulse/pulseaudio.h"))', '@cImport(@cInclude("pipewire/pipewire.h"))'
  public_api :pa_connect, :pw_connect, :stream_data
  error_set :PulseAudioError, :PipeWireError
  nlp_keywords 'pulseaudio', 'pipewire', 'linux audio', 'alsa'
  file_path 'src/audio/linux_audio.zig'
end

audio_pipeline.component :audio_mixer,
  description: 'Multi-source audio mixer — resamples, normalizes, and combines audio streams with precise timing' do

  depends_on :audio_pipeline
  allocates_with :arena_allocator
  zig_imports 'std', 'std.math'
  internal_state :sample_rate, :channels, :sources, :gain_levels
  public_api :add_source, :remove_source, :mix_frame, :set_gain
  nlp_keywords 'mixer', 'audio mixing', 'resample', 'normalize', 'gain', 'volume'
  file_path 'src/audio/audio_mixer.zig'
end

audio_pipeline.component :audio_sync,
  description: 'Audio-video synchronization module — aligns audio samples to video frame timestamps using PTS tracking' do

  depends_on :audio_pipeline, :recording_engine
  touches :export_pipeline
  zig_imports 'std'
  internal_state :video_pts, :audio_pts, :drift_threshold, :resample_ratio
  public_api :sync_audio_to_video, :get_sync_offset, :correct_drift
  nlp_keywords 'sync', 'synchronization', 'lip sync', 'av sync', 'timestamp', 'pts'
  file_path 'src/audio/audio_sync.zig'
end

# =============================================================================
# Domain 4: Recording Engine
# =============================================================================
# Video encoding (WebM/VP9, codec abstraction), session management,
# frame timing, and synchronization. The recording engine consumes frames
# from the capture pipeline and audio from the audio pipeline, encodes them,
# and produces output files.
#
# Zig Concepts:
#   - External C library linking for codec support (libvpx, libwebm)
#   - Allocator-passing for all encoding buffer allocations
#   - Comptime codec selection based on build configuration
# =============================================================================

recording_engine = OpenScreenZig::Domain.new('Recording Engine',
  description: 'Video encoding, session management, frame timing, and synchronization'
)

recording_engine.component :recording_engine,
  description: 'Core recording orchestrator — manages encoding sessions, frame ingestion, and output file generation' do

  depends_on :capture_pipeline, :audio_pipeline, :codec_manager, :session_manager
  touches :export_pipeline, :project_persistence
  allocates_with :general_purpose_allocator
  zig_imports 'std', '@import("codec.zig")', '@import("session.zig")'
  public_api :start_recording, :stop_recording, :pause_recording, :resume_recording
  error_set :EncodingFailed, :DiskFull, :SessionCorrupted
  nlp_keywords 'recording', 'record', 'encode', 'video', 'webm', 'vp9', 'session'
  file_path 'src/recording/recording_engine.zig'
end

recording_engine.component :codec_manager,
  description: 'Codec abstraction layer — provides a unified interface for VP9, H.264, and future codecs via comptime polymorphism' do

  depends_on :recording_engine
  allocates_with :arena_allocator
  comptime_generates :codec_vtable, :encoder_factory
  zig_imports 'std', '@cImport(@cInclude("vpx/vpx_encoder.h"))', '@cImport(@cInclude("vpx/vp8cx.h"))'
  public_api :create_encoder, :encode_frame, :flush_encoder, :destroy_encoder
  error_set :CodecNotSupported, :EncodingError
  nlp_keywords 'codec', 'encoder', 'vp9', 'vp8', 'h264', 'libvpx', 'video codec'
  file_path 'src/recording/codec_manager.zig'
end

recording_engine.component :session_manager,
  description: 'Recording session lifecycle manager — creates and maintains .session.json manifests with metadata, segments, and timestamps' do

  depends_on :recording_engine, :project_persistence
  allocates_with :general_purpose_allocator
  zig_imports 'std', 'std.json'
  touches :timeline_editor
  comptime_generates :session_json_schema
  public_api :create_session, :load_session, :save_session, :get_active_session
  internal_state :session_path, :segments, :start_time, :duration
  error_set :SessionNotFound, :SessionCorrupted, :InvalidManifest
  nlp_keywords 'session', 'manifest', 'recording session', 'session.json', 'lifecycle'
  file_path 'src/recording/session_manager.zig'
end

recording_engine.component :frame_timer,
  description: 'Frame timing and synchronization — generates presentation timestamps (PTS), manages frame rate control, and handles variable frame rate scenarios' do

  depends_on :recording_engine
  zig_imports 'std', 'std.time'
  internal_state :target_fps, :last_frame_time, :pts_counter, :frame_count
  public_api :should_capture_frame, :get_current_pts, :get_elapsed_time
  nlp_keywords 'frame rate', 'fps', 'timing', 'pts', 'timestamp', 'frame timer'
  file_path 'src/recording/frame_timer.zig'
end

# =============================================================================
# Domain 5: Zoom & Animation System
# =============================================================================
# Auto-zoom engine (detect regions of interest), manual zoom with adjustable
# depth/duration/position, motion blur for smooth pan/zoom, and easing functions
# (equivalent of GSAP). This system drives viewport transformations during
# recording and playback.
#
# Zig Concepts:
#   - Math operations using std.math for easing curves
#   - Comptime easing function generation (parametric curves)
#   - SIMD-accelerated interpolation where available
# =============================================================================

zoom_animation = OpenScreenZig::Domain.new('Zoom & Animation System',
  description: 'Auto-zoom engine, manual zoom, motion blur, easing functions — drives viewport transformations'
)

zoom_animation.component :zoom_engine,
  description: 'Zoom orchestration engine — manages auto-zoom detection, manual zoom commands, and zoom state interpolation' do

  depends_on :capture_pipeline, :easing_functions, :cursor_tracker
  touches :compositing_engine, :timeline_editor
  zig_imports 'std', 'std.math', '@import("easing.zig")'
  public_api :set_zoom_level, :auto_zoom, :get_current_zoom, :reset_zoom
  internal_state :current_zoom, :target_zoom, :zoom_center, :is_animating
  nlp_keywords 'zoom', 'magnify', 'scale', 'viewport', 'auto zoom', 'manual zoom'
  file_path 'src/zoom/zoom_engine.zig'
end

zoom_animation.component :auto_zoom_detector,
  description: 'Region-of-interest detector — analyzes frame content and cursor position to identify zoom targets automatically' do

  depends_on :zoom_engine, :cursor_tracker
  zig_imports 'std', 'std.math'
  internal_state :roi_bounds, :confidence, :cursor_weight, :content_weight
  public_api :detect_roi, :set_sensitivity, :get_suggested_zoom
  nlp_keywords 'auto zoom', 'region of interest', 'roi', 'detect', 'automatic', 'smart zoom'
  file_path 'src/zoom/auto_zoom_detector.zig'
end

zoom_animation.component :easing_functions,
  description: 'Easing function library — GSAP-equivalent easing curves generated at comptime for type-safe animation interpolation' do

  depends_on :zoom_engine
  comptime_generates :ease_in_out_cubic, :ease_in_out_quad, :ease_out_elastic,
                     :ease_in_back, :ease_out_bounce, :linear_interpolation
  zig_imports 'std', 'std.math'
  public_api :apply_easing, :interpolate, :get_easing_curve
  nlp_keywords 'easing', 'animation', 'curve', 'gsap', 'tween', 'interpolate', 'smooth', 'elastic'
  file_path 'src/zoom/easing_functions.zig'
end

zoom_animation.component :motion_blur,
  description: 'Motion blur renderer — applies directional blur during fast zoom/pan transitions for perceptual smoothness' do

  depends_on :zoom_engine, :compositing_engine
  touches :rendering_pipeline
  allocates_with :arena_allocator
  zig_imports 'std', 'std.math', 'std.simd'
  public_api :apply_motion_blur, :set_blur_intensity, :calculate_blur_vector
  nlp_keywords 'motion blur', 'blur', 'smooth', 'pan', 'transition', 'velocity blur'
  file_path 'src/zoom/motion_blur.zig'
end

zoom_animation.component :zoom_keyframes,
  description: 'Zoom keyframe system — defines zoom transitions at specific timeline positions with duration, easing, and depth parameters' do

  depends_on :zoom_engine, :timeline_editor
  edited_by :timeline_editor
  touches :project_persistence
  zig_imports 'std'
  internal_state :keyframes, :active_keyframe
  public_api :add_keyframe, :remove_keyframe, :interpolate_at_time, :get_keyframes
  nlp_keywords 'keyframe', 'zoom keyframe', 'animation point', 'zoom point', 'transition point'
  file_path 'src/zoom/zoom_keyframes.zig'
end

# =============================================================================
# Domain 6: Timeline & Editing
# =============================================================================
# Timeline editor — equivalent to dnd-timeline. Segment management, trimming,
# splitting, speed control per segment, and drag-and-drop reordering.
#
# Zig Concepts:
#   - ArrayList for dynamic segment storage
#   - Sort algorithms from std.sort
#   - JSON serialization for timeline state
# =============================================================================

timeline_editing = OpenScreenZig::Domain.new('Timeline & Editing',
  description: 'Timeline editor, segment management, trimming, splitting, speed control, and reordering'
)

timeline_editing.component :timeline_editor,
  description: 'Timeline editor core — manages an ordered list of segments with start/end times, handles trim/split/merge operations' do

  depends_on :session_manager, :recording_engine
  edited_by :user_interaction
  touches :export_pipeline, :project_persistence, :annotation_system
  allocates_with :general_purpose_allocator
  zig_imports 'std', 'std.sort', 'std.json'
  public_api :add_segment, :remove_segment, :split_segment, :trim_segment, :merge_segments, :reorder_segments
  error_set :InvalidSegment, :OverlappingSegments, :EmptyTimeline
  ui_behavior overflow: :scroll, content_count: :dynamic, empty_state: 'No segments — start recording to create content'
  nlp_keywords 'timeline', 'editor', 'segment', 'trim', 'split', 'merge', 'edit', 'clip', 'cut'
  file_path 'src/timeline/timeline_editor.zig'
end

timeline_editing.component :segment_model,
  description: 'Segment data model — represents a single timeline segment with start time, end time, speed multiplier, and metadata' do

  depends_on :timeline_editor
  zig_imports 'std'
  comptime_generates :segment_default_values
  internal_state :id, :start_time, :end_time, :speed, :label, :is_selected
  public_api :create, :duration, :overlaps, :clone
  nlp_keywords 'segment', 'clip', 'fragment', 'section', 'portion'
  file_path 'src/timeline/segment_model.zig'
end

timeline_editing.component :speed_control,
  description: 'Per-segment speed control — adjusts playback rate for individual segments with time-stretching awareness' do

  depends_on :timeline_editor, :segment_model
  touches :audio_sync, :export_pipeline
  zig_imports 'std', 'std.math'
  internal_state :speed_multiplier, :original_duration, :adjusted_duration
  public_api :set_speed, :get_speed, :calculate_adjusted_duration
  nlp_keywords 'speed', 'slow motion', 'fast forward', 'playback rate', 'time stretch', '2x', '0.5x'
  file_path 'src/timeline/speed_control.zig'
end

timeline_editing.component :drag_drop_handler,
  description: 'Drag-and-drop reorder handler — manages segment position changes with collision detection and gap resolution' do

  depends_on :timeline_editor
  edited_by :user_interaction
  touches :segment_model
  zig_imports 'std'
  public_api :begin_drag, :update_drag, :end_drag, :validate_drop
  nlp_keywords 'drag', 'drop', 'reorder', 'move', 'rearrange', 'position'
  file_path 'src/timeline/drag_drop_handler.zig'
end

# =============================================================================
# Domain 7: Annotations
# =============================================================================
# Text, arrow, and image overlay annotations with timing and duration.
# Annotations are layered on top of video content during compositing.
#
# Zig Concepts:
#   - Tagged unions for polymorphic annotation types
#   - @embedFile for built-in annotation assets (default arrow shapes, etc.)
#   - Comptime dispatch for annotation rendering
# =============================================================================

annotations = OpenScreenZig::Domain.new('Annotations',
  description: 'Text, arrow, and image overlay annotations with positioning and timing'
)

annotations.component :annotation_system,
  description: 'Annotation management system — CRUD operations for all annotation types with timeline-based visibility' do

  depends_on :timeline_editor, :compositing_engine
  edited_by :user_interaction
  touches :project_persistence, :rendering_pipeline
  allocates_with :general_purpose_allocator
  zig_imports 'std', 'std.json'
  public_api :add_annotation, :remove_annotation, :update_annotation, :get_visible_annotations
  error_set :AnnotationNotFound, :InvalidAnnotationData
  nlp_keywords 'annotation', 'overlay', 'mark', 'mark up', 'note', 'callout', 'label'
  file_path 'src/annotations/annotation_system.zig'
end

annotations.component :text_annotation,
  description: 'Text annotation — renders styled text at a position with optional background, border, font settings, and fade timing' do

  depends_on :annotation_system
  renders_with :compositing_engine
  zig_imports 'std', '@import("font.zig")'
  internal_state :text, :position, :font_size, :color, :background_color, :border, :fade_in, :fade_out
  public_api :set_text, :set_position, :set_style, :render
  nlp_keywords 'text', 'text annotation', 'caption', 'subtitle', 'label', 'typography', 'font'
  file_path 'src/annotations/text_annotation.zig'
end

annotations.component :arrow_annotation,
  description: 'Arrow annotation — renders directional arrows between two points with configurable head size, color, and thickness' do

  depends_on :annotation_system
  renders_with :compositing_engine
  zig_imports 'std', 'std.math'
  internal_state :start_point, :end_point, :head_size, :color, :thickness, :style
  public_api :set_points, :set_style, :render
  nlp_keywords 'arrow', 'arrow annotation', 'pointer', 'direction', 'line', 'connect'
  file_path 'src/annotations/arrow_annotation.zig'
end

annotations.component :image_annotation,
  description: 'Image overlay annotation — embeds images (PNG/JPEG/WebP) at positions with scaling, opacity, and timing controls' do

  depends_on :annotation_system
  renders_with :compositing_engine
  allocates_with :general_purpose_allocator
  zig_imports 'std', '@embedFile', '@import("image_loader.zig")'
  internal_state :image_path, :position, :scale, :opacity, :rotation
  public_api :load_image, :set_position, :set_opacity, :render
  error_set :ImageLoadFailed, :UnsupportedFormat
  nlp_keywords 'image', 'image annotation', 'overlay image', 'watermark', 'logo', 'stamp', 'picture'
  file_path 'src/annotations/image_annotation.zig'
end

annotations.component :annotation_timing,
  description: 'Annotation timing controller — manages when annotations appear/disappear relative to the timeline' do

  depends_on :annotation_system, :timeline_editor
  touches :all_annotation_types
  zig_imports 'std'
  internal_state :start_time, :end_time, :duration, :transition_type
  public_api :set_timing, :is_visible_at, :get_transition_progress
  nlp_keywords 'timing', 'duration', 'visibility', 'appear', 'disappear', 'fade', 'show', 'hide'
  file_path 'src/annotations/annotation_timing.zig'
end

# =============================================================================
# Domain 8: Compositing & Backgrounds
# =============================================================================
# GPU-accelerated compositing (equivalent of PixiJS), wallpapers, solid colors,
# gradients, custom backgrounds, padding, and aspect ratio handling.
#
# Zig Concepts:
#   - GPU shader compilation at comptime where possible
#   - Zig's OpenGL/Vulkan bindings for cross-platform GPU access
#   - Arena allocators for per-frame compositing allocations
# =============================================================================

compositing = OpenScreenZig::Domain.new('Compositing & Backgrounds',
  description: 'GPU-accelerated compositing, backgrounds, wallpapers, gradients, padding, and aspect ratio handling'
)

compositing.component :compositing_engine,
  description: 'GPU-accelerated compositing engine — layers video frames, annotations, backgrounds, and cursor into a final output frame' do

  depends_on :capture_pipeline, :annotation_system, :cursor_renderer, :background_system
  touches :export_pipeline, :rendering_pipeline
  allocates_with :arena_allocator
  comptime_generates :shader_programs, :blend_mode_dispatch
  zig_imports 'std', 'std.math', '@import("gl.zig")', '@import("shader.zig")'
  public_api :composite_frame, :add_layer, :remove_layer, :set_blend_mode
  error_set :ShaderCompileFailed, :GPUError, :FramebufferError
  nlp_keywords 'compositing', 'composite', 'layer', 'blend', 'gpu', 'render', 'merge', 'overlay'
  file_path 'src/compositing/compositing_engine.zig'
end

compositing.component :background_system,
  description: 'Background provider — manages wallpapers, solid colors, gradients, and custom background images' do

  depends_on :compositing_engine
  edited_by :user_interaction
  allocates_with :general_purpose_allocator
  zig_imports 'std', 'std.json'
  public_api :set_wallpaper, :set_solid_color, :set_gradient, :set_custom_image, :get_current
  internal_state :background_type, :color_primary, :color_secondary, :gradient_angle, :image_path
  nlp_keywords 'background', 'wallpaper', 'color', 'gradient', 'solid color', 'desktop', 'image background'
  file_path 'src/compositing/background_system.zig'
end

compositing.component :padding_handler,
  description: 'Padding and aspect ratio handler — adds letterboxing/pillarboxing and adjusts content positioning' do

  depends_on :compositing_engine
  zig_imports 'std', 'std.math'
  internal_state :padding_top, :padding_right, :padding_bottom, :padding_left, :aspect_ratio
  public_api :set_padding, :set_aspect_ratio, :calculate_layout
  nlp_keywords 'padding', 'aspect ratio', 'letterbox', 'pillarbox', 'margin', 'inset', '16:9', '4:3'
  file_path 'src/compositing/padding_handler.zig'
end

compositing.component :shader_compiler,
  description: 'Comptime GLSL shader compiler — validates and optimizes shaders during build, embeds them as bytecode' do

  depends_on :compositing_engine
  comptime_generates :vertex_shader_bytecode, :fragment_shader_bytecode, :gradient_shader
  zig_imports 'std', '@embedFile'
  nlp_keywords 'shader', 'gpu', 'glsl', 'vertex', 'fragment', 'program', 'compile', 'shader compiler'
  file_path 'src/compositing/shader_compiler.zig'
end

# =============================================================================
# Domain 9: Export Pipeline
# =============================================================================
# MP4 muxing (equivalent of mp4box), GIF export, resolution/aspect ratio
# options, file dialogs, and export progress tracking.
#
# Zig Concepts:
#   - C library linking for mp4box/FFmpeg integration
#   - Progress reporting via channels (std.Thread.Channel)
#   - Comptime output format selection
# =============================================================================

export_pipeline = OpenScreenZig::Domain.new('Export Pipeline',
  description: 'MP4 muxing, GIF export, resolution options, file dialogs, and export progress tracking'
)

export_pipeline.component :export_pipeline,
  description: 'Export orchestrator — manages the full export workflow from timeline to final output file with progress tracking' do

  depends_on :recording_engine, :timeline_editor, :codec_manager
  touches :project_persistence
  allocates_with :general_purpose_allocator
  zig_imports 'std', 'std.Thread', 'std.Thread.Channel'
  public_api :export_mp4, :export_gif, :export_webm, :cancel_export, :get_progress
  error_set :ExportFailed, :MuxingError, :CodecError, :DiskFull
  nlp_keywords 'export', 'render', 'output', 'mp4', 'gif', 'webm', 'mux', 'save as', 'produce'
  file_path 'src/export/export_pipeline.zig'
end

export_pipeline.component :mp4_muxer,
  description: 'MP4 muxer — wraps libmp4box/FFmpeg for MP4 container creation with H.264 or VP9 video and AAC audio tracks' do

  depends_on :export_pipeline
  allocates_with :general_purpose_allocator
  zig_imports 'std', '@cImport(@cInclude("libavformat/avformat.h"))',
              '@cImport(@cInclude("libavcodec/avcodec.h"))'
  public_api :create_muxer, :add_video_track, :add_audio_track, :write_packet, :finalize
  error_set :MuxingError, :TrackError, :ContainerError
  nlp_keywords 'mp4', 'mux', 'muxer', 'container', 'mp4box', 'ffmpeg', 'libav', 'h264', 'aac'
  file_path 'src/export/mp4_muxer.zig'
end

export_pipeline.component :gif_exporter,
  description: 'GIF exporter — converts video segments to animated GIF with color quantization and frame rate reduction' do

  depends_on :export_pipeline
  allocates_with :arena_allocator
  zig_imports 'std', 'std.math'
  public_api :export_gif, :set_color_palette, :set_frame_delay, :set_dither_mode
  error_set :QuantizationError, :FrameTooLarge
  nlp_keywords 'gif', 'animated gif', 'export gif', 'color palette', 'quantize', 'dither'
  file_path 'src/export/gif_exporter.zig'
end

export_pipeline.component :export_progress,
  description: 'Export progress tracker — reports frame-by-frame progress via thread-safe channel to the UI layer' do

  depends_on :export_pipeline
  zig_imports 'std', 'std.Thread', 'std.Thread.Channel', 'std.atomic'
  internal_state :total_frames, :frames_processed, :current_stage, :is_cancelled
  public_api :start_tracking, :update_progress, :cancel, :get_status
  nlp_keywords 'progress', 'export progress', 'status', 'percentage', 'cancel', 'tracking'
  file_path 'src/export/export_progress.zig'
end

export_pipeline.component :file_dialog,
  description: 'Native file dialog integration — platform-specific save/open dialogs with filter support' do

  depends_on :export_pipeline, :platform_layer
  platform_specific true
  platforms :macos, :windows, :linux
  zig_imports 'std'
  public_api :show_save_dialog, :show_open_dialog, :show_export_dialog
  nlp_keywords 'file dialog', 'save dialog', 'open dialog', 'browse', 'file picker', 'save as'
  file_path 'src/export/file_dialog.zig'
end

# =============================================================================
# Domain 10: Cursor Telemetry
# =============================================================================
# 10Hz cursor position sampling, normalized coordinates, cursor replay,
# click event capture. Provides data for the zoom engine and compositing.
#
# Zig Concepts:
#   - Platform-specific cursor APIs via @cImport
#   - Fixed-size ring buffer for cursor history
#   - Atomic operations for thread-safe cursor state
# =============================================================================

cursor_telemetry = OpenScreenZig::Domain.new('Cursor Telemetry',
  description: 'Cursor position sampling, click capture, normalized coordinates, and cursor replay rendering'
)

cursor_telemetry.component :cursor_tracker,
  description: 'Cursor telemetry sampler — captures cursor position at 10Hz with normalized coordinates and click events' do

  depends_on :platform_layer
  touches :auto_zoom_detector, :cursor_renderer
  zig_imports 'std', 'std.atomic', 'std.time'
  internal_state :position, :is_clicked, :sample_rate, :history_buffer
  public_api :start_tracking, :stop_tracking, :get_position, :get_click_events
  error_set :TrackingFailed
  nlp_keywords 'cursor', 'mouse', 'pointer', 'track', 'position', 'click', 'telemetry', 'sample'
  file_path 'src/cursor/cursor_tracker.zig'
end

cursor_telemetry.component :cursor_renderer,
  description: 'Cursor replay renderer — draws a synthetic cursor at recorded positions during playback and export' do

  depends_on :cursor_tracker, :compositing_engine
  renders_with :compositing_engine
  zig_imports 'std', 'std.math', '@embedFile'
  comptime_generates :cursor_sprite_data
  internal_state :cursor_image, :scale, :hotspot_offset, :click_effect_radius
  public_api :render_cursor, :render_click_effect, :set_cursor_style
  nlp_keywords 'cursor render', 'cursor sprite', 'cursor draw', 'pointer render', 'mouse render'
  file_path 'src/cursor/cursor_renderer.zig'
end

cursor_telemetry.component :click_detector,
  description: 'Click event detector — captures mouse-down and mouse-up events with position, duration, and button info' do

  depends_on :cursor_tracker
  zig_imports 'std', 'std.atomic'
  internal_state :click_buffer, :debounce_time, :buttons_watched
  public_api :poll_clicks, :get_click_at_time, :clear_history
  nlp_keywords 'click', 'mouse click', 'mouse down', 'mouse up', 'button press', 'tap'
  file_path 'src/cursor/click_detector.zig'
end

# =============================================================================
# Domain 11: Project Persistence
# =============================================================================
# .openscreen file format (JSON-based), save/load, unsaved changes detection,
# project metadata, versioning, and auto-save.
#
# Zig Concepts:
#   - std.json for serialization/deserialization
#   - File watching via OS APIs
#   - Atomic file writes (write-to-temp then rename) for corruption safety
#   - @embedFile for the JSON schema used in validation
# =============================================================================

project_persistence = OpenScreenZig::Domain.new('Project Persistence',
  description: '.openscreen file format, save/load, unsaved changes detection, project metadata, and auto-save'
)

project_persistence.component :project_persistence,
  description: 'Project persistence manager — handles the .openscreen file format, coordinates save/load, and detects unsaved changes' do

  depends_on :platform_layer, :session_manager
  touches :all_stateful_components
  allocates_with :general_purpose_allocator
  zig_imports 'std', 'std.json', 'std.fs', '@embedFile'
  public_api :create_project, :open_project, :save_project, :close_project, :has_unsaved_changes
  error_set :FileNotFound, :CorruptedProject, :VersionMismatch, :SaveFailed
  nlp_keywords 'project', 'save', 'load', 'open', 'persistence', 'file', 'openscreen', 'auto save'
  file_path 'src/persistence/project_persistence.zig'
end

project_persistence.component :project_model,
  description: 'Project data model — root structure of an .openscreen file with metadata, timeline, annotations, and settings' do

  depends_on :project_persistence
  comptime_generates :project_json_schema
  zig_imports 'std', 'std.json'
  internal_state :version, :name, :created_at, :modified_at, :timeline_state, :annotations, :settings
  public_api :deserialize, :serialize, :validate_schema
  nlp_keywords 'project model', 'data model', 'project structure', 'schema', 'format', 'json schema'
  file_path 'src/persistence/project_model.zig'
end

project_persistence.component :auto_saver,
  description: 'Auto-save daemon — periodically persists project state with change detection to avoid unnecessary writes' do

  depends_on :project_persistence
  zig_imports 'std', 'std.Thread', 'std.time'
  internal_state :save_interval_ms, :last_save_time, :has_changes, :backup_path
  public_api :start_auto_save, :stop_auto_save, :force_save
  nlp_keywords 'auto save', 'autosave', 'backup', 'periodic save', 'change detection'
  file_path 'src/persistence/auto_saver.zig'
end

project_persistence.component :change_tracker,
  description: 'Unsaved changes detector — uses dirty flags and hash comparison to determine if the project has been modified since last save' do

  depends_on :project_persistence
  zig_imports 'std', 'std.crypto.hash'
  internal_state :dirty_flags, :last_saved_hash, :tracked_components
  public_api :mark_dirty, :mark_clean, :is_dirty, :get_dirty_components
  nlp_keywords 'unsaved', 'dirty', 'modified', 'changed', 'change tracking', 'save status'
  file_path 'src/persistence/change_tracker.zig'
end

# =============================================================================
# Domain 12: Platform Layer
# =============================================================================
# Platform abstraction — macOS (Screen Recording permission, Microphone permission,
# CoreGraphics, CoreAudio), Windows (DXGI, WASAPI, Graphics Capture API),
# Linux (X11/RANDR, Wayland, PipeWire, PulseAudio).
# IPC equivalent via Zig's threading and channels.
#
# Zig Concepts:
#   - comptime platform selection via std.Target
#   - @cImport for all platform-specific C headers
#   - build.zig conditional compilation with build options
#   - std.Thread and std.Thread.Channel for concurrency
#   - std.os for low-level OS abstractions
# =============================================================================

platform_layer = OpenScreenZig::Domain.new('Platform Layer',
  description: 'Platform abstraction, permissions, OS APIs, threading, and IPC via Zig channels'
)

platform_layer.component :platform_layer,
  description: 'Platform abstraction layer — provides a unified API for platform-specific operations, detected at comptime' do

  comptime_generates :platform_module, :platform_config
  zig_imports 'std', 'std.Target', 'std.os'
  public_api :get_platform, :is_macos, :is_windows, :is_linux, :get_os_version
  nlp_keywords 'platform', 'os', 'operating system', 'macos', 'windows', 'linux', 'platform abstraction'
  file_path 'src/platform/platform.zig'
end

platform_layer.component :macos_platform,
  description: 'macOS platform implementation — Screen Recording permission, Microphone permission, CoreGraphics integration, CoreAudio routing' do

  depends_on :platform_layer
  platform_specific true
  platforms :macos
  cross_compiles_to :x86_64_macos, :aarch64_macos
  zig_imports 'std',
    '@cImport(@cInclude("CoreGraphics/CoreGraphics.h"))',
    '@cImport(@cInclude("CoreAudio/CoreAudio.h"))',
    '@cImport(@cInclude("Foundation/Foundation.h"))',
    '@cImport(@cInclude("AppKit/AppKit.h"))'
  public_api :check_screen_recording_permission, :request_screen_recording_permission,
             :check_microphone_permission, :request_microphone_permission,
             :get_display_bounds, :get_window_list
  error_set :PermissionDenied, :FrameworkError
  nlp_keywords 'macos', 'permission', 'screen recording permission', 'microphone permission',
               'coregraphics', 'coreaudio', 'appkit', 'foundation', 'catalina', 'ventura', 'sonoma'
  file_path 'src/platform/macos_platform.zig'
end

platform_layer.component :windows_platform,
  description: 'Windows platform implementation — DXGI adapter enumeration, WASAPI device routing, Graphics Capture API permission handling' do

  depends_on :platform_layer
  platform_specific true
  platforms :windows
  cross_compiles_to :x86_64_windows
  zig_imports 'std',
    '@cImport(@cInclude("windows.h"))',
    '@cImport(@cInclude("dxgi.h"))',
    '@cImport(@cInclude("mmdeviceapi.h"))',
    '@cImport(@cInclude("objbase.h"))'
  public_api :check_graphics_capture_access, :request_access,
             :enumerate_dxgi_adapters, :enumerate_audio_endpoints
  error_set :COMError, :DXGIError, :AccessDenied
  nlp_keywords 'windows', 'dxgi', 'wasapi', 'com', 'graphics capture', 'permission windows',
               'directx', 'windows 10', 'windows 11'
  file_path 'src/platform/windows_platform.zig'
end

platform_layer.component :linux_platform,
  description: 'Linux platform implementation — X11/RANDR display detection, Wayland portal access, PipeWire/PulseAudio device routing' do

  depends_on :platform_layer
  platform_specific true
  platforms :linux
  cross_compiles_to :x86_64_linux
  zig_imports 'std',
    '@cImport(@cInclude("X11/Xlib.h"))',
    '@cImport(@cInclude("X11/extensions/Xrandr.h"))',
    '@cImport(@cInclude("pipewire/pipewire.h"))',
    '@cImport(@cInclude("pulse/pulseaudio.h"))'
  public_api :detect_display_server, :enumerate_x11_outputs, :enumerate_pipewire_nodes
  error_set :X11Error, :WaylandError, :DBusError
  nlp_keywords 'linux', 'x11', 'wayland', 'randr', 'pipewire', 'pulseaudio',
               'dbus', 'xdg portal', 'display server', 'session type'
  file_path 'src/platform/linux_platform.zig'
end

platform_layer.component :thread_pool,
  description: 'Thread pool and concurrency runtime — manages worker threads for parallel tasks with Zig Channel-based message passing' do

  depends_on :platform_layer
  allocates_with :general_purpose_allocator
  zig_imports 'std', 'std.Thread', 'std.Thread.Channel', 'std.atomic'
  comptime_generates :worker_thread_fn
  internal_state :workers, :task_queue, :active_count, :max_threads
  public_api :submit_task, :await_completion, :set_max_threads, :get_active_count
  nlp_keywords 'thread', 'thread pool', 'concurrency', 'parallel', 'worker', 'async', 'channel', 'message queue'
  file_path 'src/platform/thread_pool.zig'
end

platform_layer.component :ipc_channel,
  description: "IPC channel — Zig's thread-safe Channel implementation for inter-subsystem communication, replacing Electron IPC" do

  depends_on :platform_layer, :thread_pool
  zig_imports 'std', 'std.Thread', 'std.Thread.Channel'
  public_api :send_message, :receive_message, :subscribe, :publish
  nlp_keywords 'ipc', 'channel', 'message', 'inter-process', 'communication', 'event', 'bus', 'publish', 'subscribe'
  file_path 'src/platform/ipc_channel.zig'
end

# =============================================================================
# Domain 13: NLP/Agent Interface
# =============================================================================
# Semantic query layer, dependency tracing, component relationship map,
# and change impact analysis. This is the meta-domain — it provides
# the reasoning layer that AI agents use to understand and modify the codebase.
#
# This domain is implemented by the Ruby DSL itself — the methods below
# provide the natural language query interface.
# =============================================================================

module NLPAgentInterface
  # -----------------------------------------------------------------------
  # Semantic Query Catalog — pre-built queries and their expected answers
  # -----------------------------------------------------------------------
  #
  # These serve as both documentation and test cases for the NLP interface.
  # Each entry maps a natural language question pattern to the components
  # and relationships that answer it.
  #
  QUERY_CATALOG = {
    # --- Capture & Recording ---
    'how do I add a new capture source?' => {
      components: %i[capture_pipeline platform_layer frame_buffer_pool],
      steps: [
        '1. Define a new platform-specific capture module in src/capture/',
        '2. Implement the CaptureSource interface (start_capture, stop_capture, get_frame)',
        '3. Register the source in capture_pipeline.list_sources()',
        '4. Add build.zig entries for any new C library dependencies',
        '5. Add comptime platform detection in build.zig'
      ]
    },

    'what do I need to change to add a new annotation type?' => {
      components: %i[annotation_system compositing_engine project_model],
      steps: [
        '1. Create a new annotation module (e.g., shape_annotation.zig) in src/annotations/',
        '2. Add the annotation type to the AnnotationType tagged union in annotation_system.zig',
        '3. Implement the render() method that the compositing_engine calls',
        '4. Add serialization/deserialization in the annotation_system for the new type',
        '5. Update project_model.zig schema version and add migration if needed',
        '6. Update compositing_engine.zig dispatch table (comptime-generated) for the new type'
      ]
    },

    'how does video get from screen capture to export?' => {
      components: %i[capture_pipeline frame_buffer_pool recording_engine codec_manager export_pipeline mp4_muxer],
      flow: 'capture_pipeline → frame_buffer_pool → recording_engine → codec_manager → export_pipeline → mp4_muxer → file',
      description: 'Captured frames flow through a ring buffer pool into the recording engine, which feeds them to the codec manager for encoding. The export pipeline then muxes the encoded stream into the output container format.'
    },

    'which components are platform-specific?' => {
      components: %i[macos_capture windows_capture linux_capture macos_audio windows_audio linux_audio
                     macos_platform windows_platform linux_platform file_dialog],
      description: 'Platform-specific components are detected at comptime via std.Target and only compiled for their target platform. Each implements the same abstract interface.'
    },

    'what happens when the user changes the zoom level?' => {
      components: %i[zoom_engine easing_functions compositing_engine auto_zoom_detector zoom_keyframes timeline_editor],
      flow: 'zoom_engine → easing_functions → compositing_engine → output frame',
      description: 'The zoom engine receives the new zoom target, interpolates using the selected easing function, updates the compositing engine viewport transform, and creates a keyframe on the timeline if recording.'
    },

    'how do I add a new export format?' => {
      components: %i[export_pipeline codec_manager project_model],
      steps: [
        '1. Create a new exporter module (e.g., avi_exporter.zig) in src/export/',
        '2. Implement the Exporter interface (export, cancel, get_progress)',
        '3. Register the format in export_pipeline with comptime format selection',
        '4. Add any C library dependencies to build.zig',
        '5. Update the UI to expose the new format option'
      ]
    },

    'what allocators are used and why?' => {
      description: 'GeneralPurposeAllocator (gpa) is used for long-lived allocations (sessions, projects, large buffers). ArenaAllocator is used for per-frame and per-operation allocations where everything is freed at once. PageAllocator is used for the frame buffer pool ring buffer. The build runner uses its own GPA for build-time allocations.'
    },

    'how does audio stay in sync with video?' => {
      components: %i[audio_sync frame_timer recording_engine],
      description: 'The frame timer generates presentation timestamps (PTS) for each video frame. The audio_sync module tracks audio PTS and calculates drift. If drift exceeds a threshold, audio samples are resampled (time-stretched or compressed) to realign with the video timeline.'
    },

    'what is the .openscreen file format?' => {
      components: %i[project_model project_persistence session_manager],
      description: 'The .openscreen file is a JSON document containing: project metadata (name, version, timestamps), timeline state (segments with speed/trim), annotations (positioned, timed), zoom keyframes, cursor telemetry data, audio/video settings, and export configuration. Schema validation uses a comptime-generated schema from @embedFile.'
    },

    'how do permissions work across platforms?' => {
      components: %i[macos_platform windows_platform linux_platform],
      description: 'macOS requires Screen Recording and Microphone permissions via system dialogs (TCC). Windows requires Graphics Capture access consent. Linux typically needs X11 or Wayland portal permissions but has fewer restrictions. All permission checks are abstracted through the platform layer.'
    }
  }.freeze

  # -----------------------------------------------------------------------
  # Component Relationship Map
  # -----------------------------------------------------------------------
  # A simplified view of which domains depend on which other domains.
  # This is useful for understanding the high-level architecture.
  #
  DOMAIN_RELATIONSHIPS = {
    'System Root'        => { depends_on: [],                    provides_to: %w[All] },
    'Capture Pipeline'   => { depends_on: %w[Platform Layer],   provides_to: %w[Recording Engine Compositing Cursor Telemetry] },
    'Audio Pipeline'     => { depends_on: %w[Platform Layer],   provides_to: %w[Recording Engine Export Pipeline] },
    'Recording Engine'   => { depends_on: %w[Capture Pipeline Audio Pipeline], provides_to: %w[Timeline & Editing Export Pipeline] },
    'Zoom & Animation'   => { depends_on: %w[Capture Pipeline Cursor Telemetry], provides_to: %w[Compositing Timeline & Editing] },
    'Timeline & Editing' => { depends_on: %w[Recording Engine], provides_to: %w[Export Pipeline Annotations Project Persistence] },
    'Annotations'        => { depends_on: %w[Timeline & Editing Compositing], provides_to: %w[Export Pipeline Project Persistence] },
    'Compositing'        => { depends_on: %w[Capture Pipeline Annotations Cursor Telemetry], provides_to: %w[Export Pipeline] },
    'Export Pipeline'    => { depends_on: %w[Recording Engine Timeline & Editing Compositing], provides_to: [] },
    'Cursor Telemetry'   => { depends_on: %w[Platform Layer],   provides_to: %w[Zoom & Animation Compositing] },
    'Project Persistence'=> { depends_on: %w[Platform Layer],   provides_to: %w[All Stateful Components] },
    'Platform Layer'     => { depends_on: [],                    provides_to: %w[All Platform-Dependent Components] },
    'NLP/Agent Interface'=> { depends_on: %w[All Domains],      provides_to: %w[Developer Agent] }
  }.freeze

  # -----------------------------------------------------------------------
  # Helper: explain a component in natural language
  # -----------------------------------------------------------------------
  def self.explain(component_name)
    comp = OpenScreenZig.registry[component_name.to_sym]
    return "Component '#{component_name}' not found in registry." unless comp

    lines = []
    lines << "== #{component_name} =="
    lines << "Domain: #{comp.domain}"
    lines << "Description: #{comp.description}"
    lines << ""
    lines << "Dependencies: #{comp.properties[:depends_on].join(', ')}" unless comp.properties[:depends_on].empty?
    lines << "Touches: #{comp.properties[:touches].join(', ')}" unless comp.properties[:touches].empty?
    lines << "Edited by: #{comp.properties[:edited_by].join(', ')}" unless comp.properties[:edited_by].empty?
    lines << "Renders with: #{comp.properties[:renders_with].join(', ')}" unless comp.properties[:renders_with].empty?
    lines << ""
    lines << "Allocator: #{comp.properties[:allocates_with]}" if comp.properties[:allocates_with]
    lines << "Platform-specific: #{comp.properties[:platform_specific]}"
    lines << "Platforms: #{comp.properties[:platforms].join(', ')}" if comp.properties[:platform_specific]
    lines << "Cross-compiles to: #{comp.properties[:cross_compiles_to].join(', ')}" unless comp.properties[:cross_compiles_to].empty?
    lines << ""
    lines << "Zig imports: #{comp.properties[:zig_imports].join(', ')}" unless comp.properties[:zig_imports].empty?
    lines << "Comptime generates: #{comp.properties[:comptime_generates].join(', ')}" unless comp.properties[:comptime_generates].empty?
    lines << "Error set: #{comp.properties[:error_set].join(', ')}" unless comp.properties[:error_set].empty?
    lines << ""
    lines << "Public API: #{comp.properties[:public_api].join(', ')}" unless comp.properties[:public_api].empty?
    lines << "File: #{comp.properties[:file_path]}" if comp.properties[:file_path]

    # Dependency trace
    trace = OpenScreenZig.trace_dependencies(component_name.to_sym)
    lines << ""
    lines << "Full dependency chain (#{trace[:total_reachable]} components reachable):"
    trace[:chain].each do |entry|
      indent = '  ' * entry[:depth]
      lines << "#{indent}→ #{entry[:component]}"
    end

    # Impact analysis
    impact = OpenScreenZig.analyze_impact([component_name.to_sym])
    lines << ""
    lines << "Change impact:"
    lines << "  Directly impacts: #{impact[:directly_impacted].join(', ')}"
    lines << "  Second-order impact: #{impact[:second_order_impact].join(', ')}"
    lines << "  Total blast radius: #{impact[:total_blast_radius]} components"

    lines.join("\n")
  end

  # -----------------------------------------------------------------------
  # Helper: answer a question from the query catalog
  # -----------------------------------------------------------------------
  def self.answer(question)
    # Try exact match first
    catalog_match = QUERY_CATALOG[question.downcase]
    if catalog_match
      return format_catalog_answer(question, catalog_match)
    end

    # Fall back to keyword-based query
    result = OpenScreenZig.query(question)
    return "No matching components found for: '#{question}'" if result[:matched_components].empty?

    lines = ["Answering: '#{question}'"]
    lines << "Matched components: #{result[:matched_components].join(', ')}"
    lines << ""
    result[:details].each do |detail|
      props = detail[:properties]
      lines << "  #{detail[:name]} (#{detail[:domain]}): #{detail[:description]}"
      lines << "    Depends on: #{props[:depends_on].join(', ')}" unless props[:depends_on].empty?
      lines << "    File: #{props[:file_path]}" if props[:file_path]
    end
    lines << ""
    lines << "Impact analysis: #{result[:impact_analysis][:total_blast_radius]} components affected"

    lines.join("\n")
  end

  def self.format_catalog_answer(question, catalog_entry)
    lines = ["Answering: '#{question}'"]
    if catalog_entry[:description]
      lines << ""
      lines << catalog_entry[:description]
    end
    if catalog_entry[:components]
      lines << ""
      lines << "Relevant components: #{catalog_entry[:components].join(', ')}"
    end
    if catalog_entry[:steps]
      lines << ""
      lines << "Steps:"
      catalog_entry[:steps].each { |s| lines << "  #{s}" }
    end
    if catalog_entry[:flow]
      lines << ""
      lines << "Data flow: #{catalog_entry[:flow]}"
    end
    lines.join("\n")
  end
end

# =============================================================================
# DSL Registration — wire all domains into the global registry
# =============================================================================
# This section instantiates all domains and their components into the
# OpenScreenZig registry so they can be queried, traced, and analyzed.
# =============================================================================

OpenScreenZig.set_domains(
  'System Root'          => system_root,
  'Capture Pipeline'    => capture_pipeline,
  'Audio Pipeline'      => audio_pipeline,
  'Recording Engine'    => recording_engine,
  'Zoom & Animation'    => zoom_animation,
  'Timeline & Editing'  => timeline_editing,
  'Annotations'         => annotations,
  'Compositing'         => compositing,
  'Export Pipeline'     => export_pipeline,
  'Cursor Telemetry'    => cursor_telemetry,
  'Project Persistence' => project_persistence,
  'Platform Layer'      => platform_layer
)

# -------------------------------------------------------------------------
# Summary: print a full architectural overview
# -------------------------------------------------------------------------
def OpenScreenZig.summary
    lines = []
    lines << '=' * 72
    lines << 'OpenScreen-Zig Architecture Summary'
    lines << '=' * 72
    lines << ''
    lines << "Domains: #{@domains.keys.length}"
    lines << "Components: #{@registry.keys.length}"
    lines << "NLP keywords indexed: #{@nlp_index.keys.length}"
    lines << ''

    @domains.each do |domain_name, domain|
      lines << '-' * 72
      lines << "#{domain_name} — #{domain.description}"
      lines << '-' * 72
      domain.components.each_value do |comp|
        lines << "  #{comp.name}"
        lines << "    #{comp.description}"
        unless comp.properties[:depends_on].empty?
          lines << "    depends_on: #{comp.properties[:depends_on].join(', ')}"
        end
        unless comp.properties[:touches].empty?
          lines << "    touches: #{comp.properties[:touches].join(', ')}"
        end
        lines << "    allocator: #{comp.properties[:allocates_with]}" if comp.properties[:allocates_with]
        lines << "    file: #{comp.properties[:file_path]}" if comp.properties[:file_path]
      end
      lines << ''
    end

    lines.join("\n")
  end

# -------------------------------------------------------------------------
# Verify: check the integrity of the dependency graph
# -------------------------------------------------------------------------
def OpenScreenZig.verify!
  # Aggregate/wildcard references that are intentional and not real components
  skip_refs = Set.new(%i[
    all_modules all_subsystems all_annotation_types all_stateful_components
    rendering_pipeline user_interaction
  ])

  errors = []
  @registry.each do |name, comp|
    comp.properties[:depends_on].each do |dep|
      next if skip_refs.include?(dep)
      unless @registry[dep.to_sym]
        errors << "#{name} depends on '#{dep}' which is not registered"
      end
    end
    comp.properties[:touches].each do |t|
      next if skip_refs.include?(t)
      unless @registry[t.to_sym]
        errors << "#{name} touches '#{t}' which is not registered"
      end
    end
  end
  if errors.empty?
    puts '✓ All dependencies and touch relationships resolve correctly.'
    true
  else
    puts '✗ Dependency graph errors:'
    errors.each { |e| puts "  - #{e}" }
    false
  end
end

# =============================================================================
# Export as module
# =============================================================================
# Usage examples:
#
#   # Query the architecture
#   puts OpenScreenZig.summary
#
#   # Trace dependencies
#   puts OpenScreenZig.trace_dependencies('capture_pipeline')
#
#   # Analyze change impact
#   puts OpenScreenZig.analyze_impact(['recording_engine'])
#
#   # Natural language query
#   puts OpenScreenZig.query('what handles video encoding?')
#
#   # NLP Agent interface
#   puts NLPAgentInterface.answer('what do I need to change to add a new annotation type?')
#   puts NLPAgentInterface.explain('capture_pipeline')
#
#   # Export graph
#   File.write('architecture.json', OpenScreenZig.export_graph(format: :json))
#   File.write('architecture.dot', OpenScreenZig.export_graph(format: :dot))
#
#   # Verify integrity
#   OpenScreenZig.verify!
# =============================================================================
