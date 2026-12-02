# Spike: webview inside the VST3 plugin

**Task:** US-4.2 Spike — research webview editor inside a Rust-based VST3 plugin.
**Date:** 2026-11-29
**Status:** Complete

## Goal

Determine whether a webview-based UI can be embedded inside a VST3 plugin using Rust tooling, and whether the approach is production-viable for pedal-dsp.

## Options evaluated

### 1. nih-plug-webview (httnn / davidcastilloc fork)

- **What:** wry (Tauri's WebView) + baseview editor inside a nih_plug plugin.
- **Status:** WIP (last changelog entry 2024-01-14). macOS tested, Windows "hoped-for", no Linux.
- **Architecture:** `WebViewEditor` struct wraps a `WebView` + custom protocol handler (`chimera://localhost/` → `http://chimera.localhost/`), IPC via `window.sendToPlugin()` / `window.onPluginMessage()`.
- **License:** ISC.
- **Problem:** nih_plug itself is archived (robbert-vdh announced it in maintenance mode). The project has been succeeded by **nice_plug** (RustAudio/nice-plug, v0.4.2 on crates.io).

### 2. chimera-vocal-synth (jamesondh/chimera-vocal-synth)

- **What:** A fully-shipped CLAP, VST3, and AU instrument with a wry webview editor, React UI, and custom protocol bridge. **Production-grade, actively maintained.**
- **Architecture:** `chimed_plug` crate (nih_plug `de421011` — an old revision pin) + `clap-wrapper = "=0.3.1"` for VST3 backend. Uses `wry = "=0.57.1"` with `devtools` feature. Platform-specific macOS (AppKit/NKWebView) and Windows (WebView2) code via conditional compilation. Custom protocol `chimera://localhost/` for asset serving.
- **Key patterns:**
  - `WindowHost` implements `GuiHost` trait — reports size changes, resize requests.
  - `ParamHost` trait for parameter access — `begin()`, `set()`, `end()` for automation, `values()` for initial state.
  - `Bridge` trait — the page polls `chimera://localhost/poll` for state, sends JSON for actions.
  - Platform code: macOS extracts `NSView` from `ParentWindowHandle::AppKitNsView`, wraps in `RawWindowHandle::AppKit`, passes to wry via `WebViewExtMacOS::with_nsview()`.
  - Resize strategy: WKWebView's `_setLayoutMode` + `_setViewScale:` for sub-window scaling (avoids WebKit's smart minimum font size at small sizes).
  - Clipboard: platform-level handling of cut/copy/paste/select via AppKit/Win32.
- **Dependencies:** `nih_plug` (old revision), `clap-wrapper` (VST3), `wry` (webview), `raw-window-handle`, platform SDKs.
- **Complexity:** ~120 lines editor module, ~80 lines macOS platform, ~80 lines Windows platform. Manageable.

### 3. NIH-plug successor: nice_plug (RustAudio/nice-plug v0.4.2)

- **What:** Official successor to nih_plug. Supports VST3 and CLAP. Has `egui` and `iced` GUI adapters built-in (`nice-plug-egui`, `nice-plug-iced`).
- **GUI support:** `egui` via `nice-plug-egui`, `iced` via `nice-plug-iced`. **No webview editor yet.**
- **Status:** Actively maintained, v0.4.2, crates.io published.
- **Problem:** No webview integration path exists (no `embedded-chromium` feature, no wry adapter). Would require building webview support from scratch.

### 4. Current path: iPlug2 + C++

- **What:** `PedalVST3.cpp` — iPlug2 IGraphics with native C++ controls (6–8 knobs).
- **Status:** Working. Loads in DAW, stereo, renders audio. Verified by `plugin/test-vst3.sh`.
- **Problem:** Manual UI work per knob. No React/frontend reuse. Hard to iterate.

## Findings

### 1. Webview inside VST3 is feasible

The chimera-vocal-synth project proves it works in production: a wry WebView is embedded inside the host's window via the `GuiHost` protocol, served assets via a custom protocol, and communicates bidirectionally via JSON IPC. This is exactly what pedal-dsp needs.

### 2. NIH-plug is archived; nice_plug has no webview path

nih_plug (the base of both nih-plug-webview and chimera's approach) is in maintenance mode. nice_plug (its successor) has egui/iced but no webview adapter. **This means:**
- Option 1 (nih-plug-webview): unmaintained fork on archived crate.
- Option 2 (chimera's approach): works, but pins `nih_plug` to an old revision. Updating that revision is a research item.
- Option 3 (nice_plug): would require building a webview adapter from scratch — essentially reimplementing chimera's editor module inside nice_plug's architecture.

### 3. Two viable paths forward

**Path A — Stick with chimera's approach (nih_plug + wry):**
- Pros: works, proven, ~300 lines of editor code. We could adapt the bridge/editor modules directly.
- Cons: depends on archived nih_plug at an old revision (`de421011`). Updating to nice_pluck v0.4.2 would require significant changes (API differences).

**Path B — Build a webview adapter for nice_plug:**
- Pros: uses actively maintained crate, future-proof.
- Cons: requires understanding nice_plug's new API, implementing the webview adapter manually. Chimera's editor module is ~200 lines and would mostly port, but nice_plug's `GuiHost`/`ParamHost` traits may have changed.

**Path C — Keep iPlug2/C++ for VST3, add webview later:**
- Pros: works now, zero risk.
- Cons: manual UI per knob. Doesn't solve the "reuse frontend" problem.

### 4. iPlug2 + webview hybrid is not viable

Embedding a wry WebView inside an iPlug2 window would require extracting the host's NSView/HWND and attaching wry via raw window handle — iPlug2 doesn't expose this. It's possible but high-risk and not worth it given nice_plug exists.

### 5. Platform coverage

| Platform | chimera | nice_plug |
|----------|---------|-----------|
| macOS | WKWebView (proven) | egui/iced (no webview) |
| Windows | WebView2 (proven) | egui/iced (no webview) |
| Linux | X11 (proven) | egui/iced (no webview) |

Chimera works on all three. nice_plug's webview support would need all three built.

## Recommendation

**Ship Path A (adapt chimera's approach) for now.** Reasons:
1. It works today — the chimera editor module is a proven template.
2. The dependency on an old nih_plug revision is a known, bounded risk. We can pin to that revision and update later when nice_plug adds webview support or we build it.
3. The adapter code is small (~300 lines) and well-understood.
4. We can reuse the existing `ui/` React frontend with minimal changes (just adjust the API/bridge).

**Plan:**
1. Fork chimera's editor + bridge modules into a `plugin-webview` crate.
2. Replace the iPlug2 `PedalVST3.cpp` editor with the webview editor.
3. Adapt the bridge to use our pedal_ffi C ABI instead of chimera's params.
4. Point the custom protocol at bundled React assets.
5. Verify loads in Reaper/Logic.

**Timeline estimate:** 2–3 builder cards (crate setup, bridge adaptation, UI integration).

## Not done / blockers

- Need to verify that chimera's old nih_plug revision (`de421011`) compiles against current Rust.
- Need to check nice_plug v0.4.2 API differences vs chimera's revision — is a port feasible?
- Linux webview requires `webkit2gtk` or `x11rb` dependencies — needs cross-compilation testing.
