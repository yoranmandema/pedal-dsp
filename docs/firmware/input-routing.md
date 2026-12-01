# Firmware Input Routing (US-6.3a)

**Task:** t_fe369809
**Source specs:** `docs/hardware/footswitch.md` (t_cb996834), `docs/hardware/expression-pedal.md` (t_47369415), `docs/IPC-PROTOCOL.md`

## Overview

This document describes the firmware-side interface for US-6.3a: how physical inputs
(footswitches and expression pedal) are routed to chain instances, how parameters are
bound to the expression pedal, and how the host maps preset navigation to footswitch
events. All paths guarantee **no allocation, locking, or blocking in the audio callback**.

## 1. Input Routing Model

### 1.1 Per-instance routing

Each chain instance (the pedal-graph chain loaded by the host) owns a set of
`InputRouter` handles. The routing model is:

```
Physical input ──▶ InputRouter ──▶ PresetNavigator ──▶ Chain preset list
                              └──▶ ExpressionBinding ──▶ parameter index
```

A single `InputRouter` is owned by the engine (the `server.rs` event loop), and
each chain instance has:

- **Footswitch handler:** two edge-triggered flags (`preset_up`, `preset_down`).
  The last-pressed footswitch wins; if both are pressed simultaneously, `preset_up`
  takes priority.
- **Expression handler:** one active binding, which may be unset (idle) or bound to
  a chain parameter.

Routing decisions are stored as atomics (`AtomicU8`) inside the engine's shared state.
The audio thread reads them on every block via `AudioThread::poll()` — no mutex, no
allocation.

### 1.2 Routing table

The host configures routing via `input_route` IPC command:

```
input_route {
    chain_id: String,     // target chain instance
    preset_up: u8,        // node index for preset-up trigger (0..node_count)
    preset_down: u8,      // node index for preset-down trigger
    expression: Option<ExpressionBinding>, // see §2
}
```

`preset_up` and `preset_down` node indices refer to the node that hosts the
parameter-binding UI; the actual preset navigation is handled by the
`PresetNavigator` (see §4). If either is `0xFF` (255), that direction is disabled
for this chain.

When the host selects a different chain, it sends a new `input_route` command.
The `InputRouter` atomically swaps the active routing table.

## 2. Expression Parameter Binding

### 2.1 Binding structure

```
ExpressionBinding {
    node_index: u8,           // which node owns this binding
    param_index: u8,          // which parameter within that node
    value: AtomicU32,         // latest raw-converted value (0..4095 for 12-bit)
    polarity: Polarity,       // forward or reversed
    curve: CurveType,         // linear, log, inv_log, quadratic, cubic, exponential
    dead_band: f32,           // hysteresis dead-band (default 2%)
}
```

### 2.2 Value pipeline

```
ADC (12-bit, 48 kHz sample, read at 100 Hz)
    ──▶ one-pole IIR filter (α ≈ 0.02 for 100 Hz)
    ──▶ 2% dead-band hysteresis
    ──▶ polarity transform
    ──▶ curve transform
    ──▶ param_value ∈ [0, 1)
    ──▶ SetParam Cmd → audio thread
```

**IIR filter:** `output = output * (1 - α) + input * α`, where `α = sample_rate / (sample_rate + T_cutoff)`.
For `T_cutoff = 10 s`, `α ≈ 0.00207`. The actual read rate is 100 Hz (see §7), so the
update interval is 10 ms, giving `α = 10ms / (10ms + 10s) ≈ 0.001`.

**Dead band:** if `abs(new - prev) < 0.02 * range`, hold `prev`. This prevents
parameter jitter when the expression pedal is near its rest position.

**Curve types:** as specified in `docs/hardware/expression-pedal.md`. All curves are
implemented as lookup tables (256-entry LUT) computed once at init time, applied
via table lookup + linear interpolation — no multiply in the audio path.

### 2.3 Application frequency

The expression value is read at **100 Hz** (once every 10 ms) from the
non-audio `server.rs` event loop. It is sent as a `Cmd::SetParam` into the
audio thread's ring buffer. The audio thread applies it on the next `poll()`
call inside `render()`.

**Not in audio callback:** ADC reading, IIR filtering, hysteresis, curve LUT lookup.

**In audio callback (if the host chose real-time mode):** only the final
`SetParam` application, which is a single store through `UnsafeCell`.

## 3. Trigger Parameters (preset_up / preset_down)

### 3.1 Representation

Each trigger is an `AtomicU8`:

```rust
/// Edge-triggered parameter. 0 = idle, 1 = pressed, 2 = released.
/// The audio thread reads it, the UI thread writes it.
/// 2 (released) is cleared automatically by the next poll().
```

Transition cycle:
```
0 (idle) → 1 (pressed) → 0 (release detected) → 1 (hold) → ...
```

The **audio thread clears the release flag (2) automatically** during `poll()`,
so the UI thread simply writes `1` on press detection and never needs to clear
the release state.

### 3.2 Preset navigation behavior

When the host reads a `preset_up` or `preset_down` trigger parameter (value `1`):

- **Wrap mode (default):** increment/decrement the current preset index modulo
  the total preset count. If the chain has 16 presets (0..15) and the user is
  on preset 0, pressing `preset_down` wraps to preset 15.
- **Clamp mode:** increment/decrement, clamped to `[0, total - 1]`.

The mode is configured per-chain via `input_route` or a separate `preset_mode`
command. Default is wrap.

```
preset_up on preset 15 (total 16, wrap) → preset 0
preset_down on preset 0 (total 16, wrap) → preset 15
preset_up on preset 15 (clamp) → stays at 15
```

## 4. Host Mapping for Preset Navigation

### 4.1 Parameter discovery

The host discovers trigger parameters via the existing `parameter_list` /
`parameter_get` / `parameter_set` IPC protocol (§4). The engine exposes:

| Parameter ID | Type | Range | Description |
|---|---|---|---|
| `preset_up` | `uint32` | 0, 1, 2 | Edge trigger: 0=idle, 1=pressed, 2=released |
| `preset_down` | `uint32` | 0, 1, 2 | Edge trigger: 0=idle, 1=pressed, 2=released |
| `preset_wrap` | `uint32` | 0, 1 | Navigation mode: 0=clamp, 1=wrap |
| `preset_index` | `uint32` | 0..N-1 | Current preset index (read-only) |
| `preset_total` | `uint32` | 1..N | Total presets in chain (read-only) |

### 4.2 Navigation flow

```
Host polls preset_index (e.g., every 100 ms)
    ──▶ detects preset_up == 1
    ──▶ increments preset_index modulo total (wrap)
    ──▶ sends preset_select(index) via IPC
    ──▶ waits for preset_complete event
    ──▶ resets preset_up parameter to 0 (to clear the trigger)
```

The host must **acknowledge and clear** the trigger; otherwise it fires repeatedly.
This is a simple edge-detection pattern on the UI side.

### 4.3 Debounce handling

Footswitch hardware includes 20 ms hardware RC + 100 nF (from `docs/hardware/footswitch.md`).
The firmware adds an additional **software debounce** at 100 Hz:

```
for each 10 ms tick:
    if switch_state != last_state:
        last_bounce_time = now
    if now - last_bounce_time > 10 ms:
        state = switch_state  // stabilized
```

This prevents double-triggering within the 10 ms sample window.

## 5. Thread / Data-Flow Model

### 5.1 Architecture

```
┌──────────────────────────────────────────────────────┐
│ server.rs event loop (non-audio, ~100 Hz)           │
│  ├─ poll GPIO (footswitch) ──▶ trigger update       │
│  ├─ poll ADC (expression) ──▶ SetParam Cmd          │
│  └─ poll USB input (host commands) ──▶ route update │
└──────────────────────────────────────────────────────┘
                        │
                  Cmd ring buffer (SPSC, 64 slots)
                        │
                        ▼
┌──────────────────────────────────────────────────────┐
│ audio.rs audio thread (~48 kHz)                      │
│  ├─ AudioThread::poll() — drain Cmd queue            │
│  ├─ AudioThread::render() — run executor             │
│  └─ read trigger values (atomic loads)               │
└──────────────────────────────────────────────────────┘
```

### 5.2 Guaranteeing no-allocation-in-audio-callback

The audio callback (`audio.rs::run_callback`) is the critical path. The following
guarantees hold:

1. **No `malloc` / `new`:** All collections (`RingBuffer`, `Ring`) are pre-allocated.
   `Cmd::SetParam` and `Cmd::SetBypass` carry all data inline (u8 fields).
   `Cmd::Swap` carries an `Arc<Executor>` — the `Arc` increment is reference-count
   only (no heap allocation for the data itself).

2. **No mutex in callback:** `AudioThread::poll()` reads `cmd_rx` (a `rtrb::Consumer`,
   lock-free `RingBuffer`). Atomic fields for triggers are loaded with `Ordering::Relaxed`.

3. **No blocking in callback:** `RingBuffer::pop()` returns immediately — empty is
   reported as `Err`, not a blocking wait.

4. **No file I/O, no network:** All I/O is in the `server.rs` event loop.

5. **Deterministic timing:** Each `render()` block processes exactly `n` frames
   through the executor. No conditional branches that depend on user input or
   external state — only deterministic DSP computation.

### 5.3 Data flow for a footswitch press

```
GPIO interrupt (hardware) → poll_gpio() (server.rs, every 10 ms)
    ──▶ debounced state change
    ──▶ AtomicU8::store(1) on trigger flag
    ──▶ (optional) Cmd::SetParam for preset navigation

Audio thread:
    ──▶ poll() → AtomicU8::load(1) on trigger flag
    ──▶ if pressed, increment preset_index
    ──▶ (optional) send preset_update event to host
    ──▶ AtomicU8::store(0) to clear trigger
```

## 6. CPU Cost Measurement Plan

### 6.1 Measurement procedure

```
// In server.rs event loop, wrap footswitch polling:
fn poll_inputs() {
    let t0 = std::time::Instant::now();
    // ... footswitch GPIO poll ...
    // ... ADC poll (if applicable) ...
    let elapsed = t0.elapsed();
    // Store in atomic for host to read:
    INPUT_POLL_TIME.store(elapsed.as_nanos() as u64, Ordering::Release);
}
```

The host reads `INPUT_POLL_TIME` as an IPC parameter (read-only `uint64`).

### 6.2 Expected cost

From the footswitch spec (t_cb996834), polling is ~0.0004% CPU. This design adds:

| Operation | Frequency | Per-iteration cost | % of CPU (48 kHz) |
|---|---|---|---|
| GPIO poll (2 pins) | 100 Hz | ~50 ns | <0.00001% |
| ADC poll (single channel) | 100 Hz | ~100 ns | <0.00002% |
| IIR filter + hysteresis | 100 Hz | ~30 ns | <0.00001% |
| SetParam ring push | 100 Hz | ~200 ns | <0.00004% |
| **Total** | **100 Hz** | **~380 ns** | **<0.0001%** |

This is negligible — well under the 0.00035% budget already allocated to ADC
(see expression-pedal.md).

### 6.3 Audio callback cost

The audio callback runs at 48 kHz per block. Adding trigger checks:

```rust
fn poll(&mut self) {
    // Existing: drain Cmd queue
    // New (1 cycle):
    let up = self.preset_up.load(Ordering::Relaxed);
    let down = self.preset_down.load(Ordering::Relaxed);
    if up == 1 || down == 1 {
        self.advance_preset(up, down); // ~2 atomic loads + 1 branch
    }
    // ~50 ns extra per block → <0.001% of block time
}
```

This is measurable with the existing `per_block_processing_is_within_budget` test
(see `audio.rs`), which runs 100,000 blocks and measures wall clock.

## 7. Verification: No Audio Dropouts

### 7.1 Xrun counter

The existing `Meters::xruns` (`AtomicUsize`) tracks underruns. A non-zero
xrun count means the input ring buffer was starved (host did not supply input
in time). For input routing verification:

```
// After applying input routing:
if xrun_count_was_zero_before && xrun_count_now > xrun_count_was_zero_before:
    log: "Input routing introduced xruns!"
```

### 7.2 Test procedure

1. **Unit test:** `audio.rs::ring_tests` already covers ring buffer overrun/underrun.
   Add a test that runs the full pipeline with simulated footswitch triggers.

2. **Integration test:** Run the engine with `--headless`, send footswitch events
   via IPC at high frequency (e.g., 100 Hz), monitor xrun counter for 60 seconds.

3. **CPU stress test:** Run the engine at 48 kHz for 10,000 blocks while toggling
   all input states randomly. Verify `Meters::xruns` stays at 0 and
   `Meters::callback_s` stays within budget.

### 7.3 Acceptance threshold

- **xruns = 0** over 60 seconds of continuous footswitch activity at 100 Hz.
- **Callback time < 50% of block deadline** (64 frames / 48 kHz = 1.33 ms → 0.67 ms budget).
- **Input poll time < 10 µs** on the test machine (ARM Raspberry Pi 5, not macOS).
