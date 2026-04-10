# Platform Target
Use this skill when the user needs platform-specific implementation for macOS, Windows, or Linux.

## Steps
1. Read `openscreen_zig_dsl.rb` and find the component's `cross_compiles_to` property
2. Identify which platform APIs are needed:
   - macOS: CoreGraphics, CoreAudio, AVFoundation, ScreenCaptureKit
   - Windows: DXGI, WASAPI, Graphics Capture API, DirectShow
   - Linux: X11/RANDR, Wayland, PipeWire, PulseAudio, ALSA
3. Generate platform-specific Zig code using comptime switches or build.zig options
4. Ensure proper C interop with `@cImport` for system libraries
5. Add platform-specific tests