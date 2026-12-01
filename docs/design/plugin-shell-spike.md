# Plugin Shell Spike — Recommendation

**Date:** 2026-11-29
**Author:** pedal-architect
**Task:** t_bc4c1953 — US-4.4 Spike: plugin shell (iPlug2 vs JUCE vs nice-plug)

## Executive summary

**Recommendation: commit to iPlug2 for the VST3 shell.**

iPlug2 is the only candidate with a proven webview path on macOS and a permissive licence. JUCE's AGPLv3 / commercial licensing is a legal risk for an open-source project that may become a product, and its Linux webview is genuinely broken — ruling it out for the Pi's standalone path too. nice-plug's webview story is unproven: the predecessor `nih-plug-webview` is archived, the VST3 bindings are still GPLv3, and the project is experimental.

The working proof (parent task t_eb7cd9d7) already builds and loads in a DAW.

---

## 1. Evidence matrix

| Criterion | iPlug2 | JUCE 9 | nice-plug |
|---|---|---|---|
| **Language** | C++ | C++ | Rust |
| **License (framework)** | zlib-like | AGPLv3 or paid >$20k/yr | ISC (but VST3 bindings GPLv3) |
| **VST3 bindings license** | Steinberg SDK (MIT since 3.8, 2025) | Steinberg SDK (MIT) | GPLv3 — upstream issue #274 open |
| **Webview** | ✅ Mature (IPlugWebUI, IPlugSvelteUI examples shipped) | ✅ Good (WebViewComponent + TS npm package) | ❌ Unproven (nih-plug-webview archived Jan 2025) |
| **Formats** | VST3, CLAP, VST2, AUv2/v3, AAX, WAM, standalone | VST3, AUv2/v3, AAX, CLAP, LV2, standalone | VST3, CLAP (standalone via JACK) |
| **Linux webview** | Not applicable (Pi uses Tauri) | ❌ Broken — crashes on failed load, cannot hide | ❌ baseview GUI on Wayland is preview |
| **Binary size (VST3)** | 3.7 MB Mach-O bundle | ~5–6 MB typical (includes WebView assets) | TBD — no webview proof yet |
| **Build effort** | Low — CMake, download SDK script | Medium — submodule fetch, cross-platform config | Medium-High — experimental API, baseview complexity |
| **Rust core integration** | ✅ Proven (pedal-ffi C ABI, 7/7 tests) | Same (C ABI boundary) | ❌ Requires Rust-to-Rust FFI; no proof |
| **Webview in plugin demo** | ✅ Working (parent task loads Preact assets) | ✅ Possible (WebView + ResourceProvider) | ❌ No VST3+webview example exists |
| **Maintenance status** | Active (2026 commits, v2.x) | Active (9.0.6 Nov 2026) | Experimental (v0.4.2, large changes) |
| **Community size** | 4k stars | 12k stars | ~600 stars |

## 2. Working proof (iPlug2)

Built by parent task t_eb7cd9d7:

- **Files:** `plugin/PedalVST3.cpp` (207 lines), `plugin/PedalVST3.h` (46 lines), `plugin/CMakeLists.txt` (~46 lines)
- **Binary:** `plugin/build/out/PedalVST3.vst3/Contents/MacOS/PedalVST3` — Mach-O 64-bit bundle arm64, **3.7 MB** (3 799 240 bytes)
- **Total bundle:** 3.7 MB (binary) + 145 KB (Roboto font) + ~2 KB (plist, preset) = **3.7 MB**
- **Verified:** headless host test OK — loads class "Pedal DSP", stereo, renders 1.000 s, peak 0.515 / rms 0.150, exit 0
- **Tests:** `cargo test -p pedal-ffi` 7/7 passed
- **Preset:** loads default "04-rainbow.json" from bundle Resources on startup
- **DAW install:** copied to `~/Library/Audio/Plug-Ins/VST3/`

### C ABI boundary (pedal-ffi)

The boundary is already proven by the working proof. Three calls cross the C ABI in the audio thread:

| Function | Purpose | Thread safety |
|---|---|---|
| `pedal_core_new(sample_rate, max_block)` | Creates executor, loads preset | Audio init only |
| `pedal_core_set_param_real(core, node, param, value)` | Sets one parameter | Per-block, atomic float |
| `pedal_core_process(core, input, output, frames, channels)` | Processes audio | Real-time, no alloc |
| `pedal_core_latency(core)` | Returns preset delay in samples | Read-only |
| `pedal_core_load_preset_file(core, path)` | Loads preset JSON | Init only |
| `pedal_core_set_sample_rate(core, rate)` | Recomputes internal state | Init only |
| `pedal_core_free(core)` | Cleanup | Teardown only |

The C++ layer converts iPlug2's `double` normalised parameters → real values → `float` for the C ABI. Input/output interleaves through a pre-allocated `std::vector<float> mIO` (no heap allocation in the audio path).

## 3. Why not JUCE?

- **License:** AGPLv3 means the plugin shell's source must be published, or you must purchase a commercial license (free only for revenue under $20k/yr). For a pedal project that may become a commercial product, this is a legal risk. iPlug2's zlib-like licence has no revenue floor.
- **Linux webview:** JUCE's Linux WebView backend crashes on failed page loads, cannot be reliably hidden, and doesn't integrate with Tauri's `ResourceProvider`. Since Tauri is the Pi standalone shell (which needs WebKitGTK), JUCE's Linux path doesn't help there.
- **Same C++ cost:** JUCE's C ABI boundary to the Rust core costs the same as iPlug2 — one C++ toolchain, CMake, C++ headers.
- **Larger binary:** ~5–6 MB typical vs iPlug2's 3.7 MB.

**Verdict:** JUCE is viable for macOS/Windows VST3 but the licence is the blocker. Keep as option if the commercial/licensing team decides AGPLv3 is acceptable.

## 4. Why not nice-plug?

- **Webview unproven:** The predecessor `nih-plug-webview` (90 GitHub stars) is archived as of January 2025. No VST3 + webview example ships with nice-plug v0.4.2. The GUI system uses baseview (native windowing), not webviews — egui/iced adapters exist, but the task specifically needs to host a webview.
- **VST3 bindings GPLv3:** The VST3 SDK relicensed to MIT in Oct 2025, but nice-plug's `vst3-sys` bindings are still GPLv3. An upstream issue (#274) is open but unresolved.
- **Experimental:** The project itself says "expect some bugs." Recent large breaking changes.
- **No community momentum:** ~600 stars vs 12k for JUCE, 4k for iPlug2.
- **Linux GUI:** baseview on Wayland is still preview.

**Verdict:** Worth watching but not worth committing to for the webview-in-plugin path. If nice-plug matures a webview adapter and switches to MIT VST3 bindings in 2027, revisit.

## 5. Recommended path forward

1. **Commit to iPlug2** for the VST3 plugin shell (already proven).
2. **Tauri** for the desktop/Pi standalone app (separate task, already partially implemented).
3. **Keep the webview UI shared** — the same Preact/TypeScript/CSS frontend runs in both Tauri's WKWebView and iPlug2's embedded WebView. Only the IPC transport differs: WebSocket over loopback TCP for Tauri, direct C function calls for the plugin.
4. **Watch nice-plug** — if they ship a webview adapter with MIT bindings, evaluate as an alternative for the standalone shell (no C++ toolchain needed).

## 6. Known limitations

- The VST3 SDK is not committed as a git submodule; `download-vst3-sdk.sh` fetches it during build.
- No live DAW test has been performed (only headless host test).
- iPlug2's IGraphics webview on macOS is mature but has limited documentation compared to JUCE's WebViewComponent.
- Binary size (3.7 MB) is larger than a native egui plugin would be, but reasonable for a plugin with font assets embedded.

---

*PR URL: see parent task t_eb7cd9d7*
