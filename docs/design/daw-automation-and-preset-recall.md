# US-4.3 DAW Automation and Preset Recall

## Goal

DAW automation of block parameters (knobs, switches) and preset recall, so
that **automating a knob from the DAW changes the sound** and saving a preset
in the DAW restores the full rig state.

## Constraints

- **VST3 (iPlug2) uses in-process C ABI** via `NativeBridge` — only the
  transport differs from WebSocket. No socket overhead, zero RTT.
- **Snapshot, not deltas**: full rig state after every mutation; client ignores
  out-of-order `rev`.
- **VST3 automation range**: 0…1 normalised, mapped to the block's real range
  via `min + norm * (max - min)` at compile time.
- **No IPC changes** for VST3 — it works in-process with zero RTT.
- Preset files stay JSON in `resources/presets/` (same format as IPC
  `loadPreset`).

## Current State (before this work)

### FFI (`ffi/src/lib.rs`) — 15 functions

| Function | Direction | Purpose |
|---|---|---|
| `pedal_core_new` | host → core | Create core with sample_rate, max_block |
| `pedal_core_free` | host → core | Destroy core |
| `pedal_core_last_error` | core → host | Get error string |
| `pedal_core_load_preset` | host → core | Load preset from JSON text |
| `pedal_core_load_preset_file` | host → core | Load preset from file path |
| `pedal_core_set_sample_rate` | host → core | Change sample rate, recompile preset |
| `pedal_core_set_param_norm` | host → core | Set param from VST3 normalised value (0..1) |
| `pedal_core_set_param_real` | host → core | Set param from real value (dB, Hz, ms, …) |
| `pedal_core_get_param_norm` | core → host | Read normalised param value |
| `pedal_core_get_param_real` | core → host | Read real param value |
| `pedal_core_set_bypass` | host → core | Bypass a node |
| `pedal_core_process` | host → core | Process one audio block |
| `pedal_core_reset` | host → core | Clear node and delay state |
| `pedal_core_latency` | core → host | Algorithmic latency in samples |
| `pedal_core_foreach_node` | core → host | Enumerate nodes |
| `pedal_core_foreach_param` | core → host | Enumerate params with normalised values |

### VST3 params (`PedalVST3.cpp`) — 8 hardcoded

| VST3 idx | FFI call | Purpose | Real range | Default |
|---|---|---|---|---|
| 0 | `get_param_real("dist", "drive")` | Distortion drive | -12…24 dB | 0.0 |
| 1 | `get_param_real("tone", "treble")` | Tone stack treble | -20…20 dB | 0.0 |
| 2 | `get_param_real("tone", "bass")` | Tone stack bass | -20…20 dB | 0.0 |
| 3 | `get_param_real("tone", "mid")` | Tone stack mid | -20…20 dB | 0.0 |
| 4 | `get_param_real("time", "delay_time")` | Delay time | 0…2000 ms | 500.0 |
| 5 | `get_param_real("time", "delay_feedback")` | Delay feedback | 0…100 % | 0.0 |
| 6 | `get_param_real("time", "delay_mix")` | Delay wet/dry | 0…100 % | 50.0 |
| 7 | `get_param_real("fx", "reverb_mix")` | Reverb wet/dry | 0…100 % | 50.0 |

**Problem**: These are hardcoded node/path pairs that never change regardless of
the loaded preset. When you swap presets, the parameter names change (e.g., a
pitch preset has no distortion node), and the DAW still automates the 8 old
params, now pointing to wrong or missing nodes.

## Design

### Part A: Parameter Index → Block Parameter Mapping

**Solution**: Add to the FFI dynamic parameter indexing so iPlug2 can query the
loaded preset for its actual parameter names at runtime.

```rust
// ffi/src/lib.rs — NEW

/// Number of VST3 parameters (= count of all params across all nodes).
#[no_mangle]
pub extern "C" fn pedal_core_get_param_count(core: *mut PedalCore) -> u32;

/// Fill out_node/out_param for VST3 index. Returns PEDAL_OK or PEDAL_ERR.
#[no_mangle]
pub extern "C" fn pedal_core_get_param_path(
    core: *mut PedalCore,
    idx: u32,
    out_node: *mut c_char,
    out_param: *mut c_char,
) -> i32;

/// Set param by VST3 index from normalised value. Resolves node/param from
/// the index mapping table.
#[no_mangle]
pub extern "C" fn pedal_core_set_param_by_index(
    core: *mut PedalCore,
    idx: u32,
    norm: f32,
) -> i32;
```

The VST3 wrapper (PedalVST3.cpp) uses these to build a dynamic mapping table:
for each loaded preset, iterate nodes and their params via
`pedal_core_foreach_param`, assign indices 0–N, and use `SetParamNormalized(idx,
norm)` which converts to real range automatically.

### Part B: VST3 State Chunks for Preset Recall

**Solution**: Store preset JSON + parameter values in the `PedalCore` (already
done — `preset: Option<String>`). iPlug2 handles VST3 state serialization
automatically for `IEditController::getState()` / `setState()`. On
`loadPreset()`, the wrapper calls `pedal_core_load_preset()` followed by
`pedal_core_reset()`.

**Audio state**: Delay lines, ring buffers, reverb tails are **not**
serialised in MVP. When the DAW recalls a preset, these are reset. Acceptable
because preset recalls typically happen when the DAW is in a fresh position.

### Part C: iPlug2 Integration

```cpp
// In PedalVST3.cpp (iPlug2)

// On init:
core_ = pedal_core_new(sample_rate, block_size);

// On preset load (from DAW state or explicit loadPreset):
const char* json = loaded_json;  // from VST3 state or explicit loadPreset()
pedal_core_load_preset(core_, json);
pedal_core_reset(core_);
update_param_mapping();  // repopulate g_param_map after preset load

// On SetParamNormalized(idx, val) [iPlug2 callback]:
pedal_core_set_param_by_index(core_, (uint32_t)idx, val);

// On getParamNormalized(idx) [iPlug2 callback]:
float val;
pedal_core_get_param_norm(core_, node, param, &val);
return val;

// On audio callback:
pedal_core_process(core_, input_ptr, output_ptr, n_frames, 1);

// On deinit:
pedal_core_free(core_);
```

iPlug2 calls `SetParamNormalized()` before every audio block when a parameter is
automated. The DAW's automation curve is baked into the host's parameter
snapshot. **No extra code needed for automation** — just expose parameters
correctly.

### Part D: Parameter Mapping Table

After each preset load, repopulate the mapping table from the new preset:

```cpp
// In PedalVST3.cpp

struct ParamMapping {
  const char* node;
  const char* param;
};

// Updated at loadPreset time, not compile-time
ParamMapping g_param_map[kMaxParams] = {};
int g_param_count = 0;

void update_param_mapping() {
  // Call pedal_core_foreach_node for each node,
  // pedal_core_foreach_param for each param,
  // build g_param_map[].node[]/g_param_map[].param[]
}
```

## Implementation Plan

### Step 1: FFI — Dynamic parameter indexing

**Files changed**: `ffi/src/lib.rs`, `ffi/include/pedal_ffi.h`

Add to `PedalCore`:

```rust
pub struct PedalCore {
    // ... existing fields ...
    param_paths: Vec<(String, String)>, // (node, param) per VST3 index
}
```

On `load_preset()`: iterate all nodes and their params via
`pedal_core_foreach_param` (already exists, calls callback per (node, param,
norm)), populate `param_paths` in executor order.

Add FFI functions: `pedal_core_get_param_count`,
`pedal_core_get_param_path`, `pedal_core_set_param_by_index`.

**Acceptance**: `cargo test -p pedal-ffi` passes with dynamic mapping test:
load preset, get_param_count returns correct N, get_param_path(0) returns
first node/param.

### Step 2: VST3 — Dynamic parameter declarations

**Files changed**: `plugin/PedalVST3.cpp`, `plugin/PedalVST3.h`

Replace hardcoded `ON_PARAM` / hardcoded `get_param_*(...)->Value()` with
dynamic lookup from `g_param_map[]`.

```cpp
// In iPlug2 IEditController::getParameterInfo():
tresult PLUGIN_CALL getParameterInfo(int32_t index, Vst::ParameterInfo& info) {
  if (index >= g_param_count) return Vst::kArgumentIndexOutOfRange;
  
  // Read the param's spec to get its real range
  float norm_val;
  pedal_core_get_param_norm(core_, g_param_map[index].node,
                            g_param_map[index].param, &norm_val);
  
  // Use existing spec lookup to get title, min, max, default
  // ... (reuse existing spec registry) ...
  
  info.title = strdup(param_name);
  info.valueMin = 0.0;
  info.valueMax = 1.0;
  info.flags = Vst::ParameterInfo::Flags::kIsNormalized;
  return kResultTrue;
}
```

**Acceptance**: VST3 loads in DAW with correct param names, values reflect
real presets. Switching presets updates param names.

### Step 3: Preset recall via VST3 state

**Files changed**: `plugin/PedalVST3.cpp`, `plugin/PedalVST3.h`

Override `getState()` / `setState()` to persist the preset JSON via iPlug2's
internal state mechanism. iPlug2's `mState` (a `Sptr<IBstream>`) is
automatically serialised by the VST3 host when saving a project.

On `setState()`: call `pedal_core_load_preset()` and `pedal_core_reset()`.

**Acceptance**: DAW saves project → reloads project → preset + params restored.

### Step 4: Test — VST3 host automation verification

**Files changed**: `plugin/tests/vst3_host.mm`

Extend the headless test to:
1. Load a preset
2. Set several parameters via `SetParamNormalized()`
3. Verify audio changes reflect the param values (peak meter changes when gain
   changes)
4. Save/restore state
5. Verify param values are restored

**Acceptance**: `./vst3_host test-vst3.bin` passes with automation
verification.

## Try It

After implementation:

1. Build the VST3: `cd plugin && ./build.sh`
2. Open a DAW (Logic, Ableton, etc.) and insert PedalVST3 as an FX.
3. Load a preset — the DAW should show the correct parameter names and values.
4. Map a DAW track parameter to "drive" → move the fader → the sound should
   change.
5. Save the project → reload → the preset and all parameters should be
   restored.

## Not Done / Known Limits

- **Dynamic parameter count**: MVP may still use a fixed count if iPlug2's
  dynamic param registration is more involved. The FFI layer supports full
  dynamic count.
- **Audio state preservation**: Delay lines and reverb tails are zeroed on
  preset recall. Acceptable for MVP.
- **WebSocket engine ↔ VST3 sync**: The engine and VST3 share the same
  `PedalCore`, so no IPC is needed for state sync. If run separately (engine on
  WebSocket, VST3 in a different DAW instance), there is no cross-process state
  sync. Later feature.
- **Expression pedal mapping**: No expression pedal → parameter mapping yet.
