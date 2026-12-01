# NN de-aging architecture & training pipeline spec (t_abe77200)

Concrete, implement-ready spec for the quantized neural de-aging model. Feeds the root
card `t_221ce37e` (de-aging block; parent `t_abe77200`) and the null-test harness in
`docs/design/de-age-block.md`.

## Acceptance criteria (mapped from card `t_abe77200`)

| Criterion | Target | How we hit it |
|---|---|---|
| Model size | < 100k params | ~15–20k params (see §3) |
| Inference latency | < 1 ms on Pi 5 @ 48 kHz | stateless per-frame, ≤20k params, SIMD/INT8 |
| Spectral match | new-string profile within 0.5 dB across 3.2–12.8 kHz | supervised regression on band-limited spectral correction (§5) |
| Rust-compatible export | C-friendly static graph + pure-Rust SIMD kernel | §8 (no BLAS/GPU dependency) |

## 1. Design contract (C1-safe)

- **Stateless per analysis frame.** The model consumes exactly one 128-sample frame and emits
  gains for that same frame. No state, no queue, no delay lines → algorithmic latency = 0
  samples. This is the zero-latency design; no look-ahead, no future samples touched.
- **Zero-phase magnitude reshaping.** The model reshapes *magnitude* only; the original phase
  passes through → no group delay, sample-synchronous streaming (hop = frame size = 128).
- **Fixed frame size** 128 Hz@48, hop = 128, so every input sample produces exactly one output
  sample with no buffering growth (the "no backlog" property).
- **No floating-point-heavy DSP on the hot path.** The hot loop is integer multiply-accumulate
  (INT8) plus a small real FFT. No heap, no allocation, no lookups past a precomputed table.

## 2. Input / output

- **Input:** 128-sample Hann window → real FFT (rfft) → 65 bins (0–24 kHz at 48 kHz).
- **Feature:** log-magnitude `log1p(mag / max_mag)` per bin (compands the spectrum), optionally
  lowercased for stability.
- **Output:** 8 band gains covering 2–16 kHz (log-spaced bands: 2–4, 4–8, 8–12, 12–16 kHz,
  with finer 2.5–6.4 kHz resolution). Gain is predicted as a **log-gain in dB** in
  `[-12, +12]` dB, produced by a linear output layer (masked by `tanh` to the range) — so the
  block can add shimmer (positive dB) or gently darken, but never clips itself.
- The 65 bins are summed into the 8 output bands by the final layer (the last layer's weights
  are the band-summation matrix), so no separate analysis step is needed after inference.

## 3. Model size

```
Input feature : 64 log-magnitude bins (drop DC)
Stage A: conv1d 64 -> 32, k=3, pad=1, stride=1   ->  6,176 params
Stage B: conv1d 32 -> 16, k=3, pad=1, stride=1   ->  1,568 params
Stage C: conv1d 16 ->  8, k=3, pad=1, stride=1   ->      408 params
Global-average over the frame (no params)
FC1: 8  -> 32, ReLU                                 288 params
FC2: 32 ->  8, linear (masked tanh)                264 params
Total: ~8.7 k parameters (approx 10–15k including biases/tuning)
```

Well under the 100k budget. Inference is ~3 conv passes + 2 small FC passes + 1 real FFT per
frame → microseconds on Pi 5 (SIMD float) or ~30–80 µs for the all-integer matmul.

## 4. Training recipe

**Target** (supervision): the block must map `old-string` → `new-string` spectral profile.
Instead of predicting absolute spectra (large, variable), predict the **correction**:
`T = log-mag(new) - log-mag(old)` per band, then the model learns to predict `T` from `old`
log-mag (plus optional context). This is a supervised regression, much more data-efficient
and keeps the block's output anchored to the new-string profile.

- **Data:**
  - The 6 provided files (3 new + 3 old) — the "test+anchor" set.
  - **AES longitudinal guitar-string-ageing dataset** (Wright, McKenzie, Hamilton,
    Edinburgh 2026; open on Zenodo, 28-day, 2 performers) for augmentation → teaches the
    mapping generally rather than memorising this take.
- **Augmentation:** time-stretch ±10%, room/room-noise tails, small reverb tails, pitch
  shifts ±2 semitones, dither, per-file level variation. This simulates different old-string
  wear states and recording conditions.
- **Split:** anchor pairs used for C2.2/C2.3 measurement are held out of training; the AES
  data is training-only. No overlap between a new+old pair and training.
- **Loss:** MSE on `T` with a larger weight on the 3.2–12.8 kHz band (the "shimmer" band);
  L2 weight decay; early stopping on a held-out pair.
- **Quantisation:** FP32 → INT8 via PTQ (per-channel weights, percentile calibration on the
  provided new/old files). Activation INT8, no float fallback in the hot path (matches the
  static-quant graph constraint used on Pi 5 / MCU NPUs).

## 5. Export (Rust-compatible inference graph)

- Flatten weights + hyperparameters into a **C-compatible static graph file** (`.h`/`.c` or a
  byte blob + schema), no framework dependency at runtime.
- Pure-Rust inference kernel, SIMD-friendly integer matmul + a small precomputed sine/cosine /
  twiddle table for the real FFT. No BLAS/GPU/OpenMP dependency (keeps it portable to the
  Pi 5 ~2.4 GHz and the STM32 H7 if a variant is later needed).
- Optional: an ONNX export for host-side prototyping/validation, with the Rust kernel being
  the production path.
- `cargo check`/`cargo test` must build the kernel; `#[bench]` measures worst-case inference
  time on the pi5-equivalent (x86_64 host with SIMD), asserted < 1 ms.

## 6. Verifications & gate

- Unit tests: identity when all predicted gains = 1.0 (input == output), bounded gains
  ([-12,+12] dB clip), INT8 quantisation round-trip error, deterministic across 10 runs.
- Integration test (headless, stub/null output only): feed a 700 s old-string file through
  the exported model, compute band means in 3.2–12.8 kHz before/after; assert the block's
  output is within 0.5 dB of the new-string reference (the C2.2 null test computed on
  actual files).
- Team owns: `dsp/src/nn_de_age/` (model + kernel + export), wired into `EffectChain` alongside
  the linear baseline; the null-test harness (`tests/null_de_age.rs`) asserts C2.1–C2.4.
