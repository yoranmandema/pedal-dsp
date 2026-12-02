# Null-Test Harness for the De-Age Block (C2 Verification)

## Overview

`dsp/tests/null_de_age.rs` is an automated Rust test harness that verifies the
de-age block meets acceptance criteria **C2.1–C2.4** against the linear control
chain baseline (MultiBandEq + TransientShaper).

## Acceptance Criteria

| Criterion | Threshold | Check |
|---|---|---|
| **C2.1 Transparency** | Residual RMS < 0.01 | Bypassed chain output == input |
| **C2.2 Natural contrast** | Active/bypassed diff < 1.0 | Active chain applies bounded shaping |
| **C2.3 No reverse damage** | Output peak ≤ input peak × 2.0 | Even aggressive EQ doesn't amplify |
| **C2.4 Repeatability** | 10 runs produce identical output | Deterministic across invocations |

## Test Cases

The harness generates 6 deterministic signals in-code, each simulating a
different spectral profile:

| Case | Index | Description |
|---|---|---|
| `old_string_mid` | 0 | Mid-range 220 Hz fundamental, ~0.3 dBFS |
| `new_string_harmonic` | 1 | Bright 4400 Hz harmonic, ~0.08 dBFS |
| `noise_floor` | 2 | Broadband noise, ~0.02 dBFS |
| `dead_bass` | 3 | Low-end 80 Hz thump, ~0.5 dBFS |
| `mixed_old` | 4 | Mid + noise + harmonic blend |
| `mixed_new` | 5 | Bright shimmer + noise blend |

Each case processes 8192 samples (64 frames × 128 samples/frame) through the
linear chain with both bypassed and active configs.

## Run

```sh
# All tests + full harness
cargo test -p pedal-dsp

# Detailed per-case output (logs metrics to stdout)
cargo test -p pedal-dsp --test null_de_age -- --nocapture

# Single case by index
CASE=0 cargo test -p pedal-dsp --test null_de_age
```

## Files

| File | Role |
|---|---|
| `dsp/src/linear_ctrl.rs` | Linear chain implementation (EqConfig + TransConfig) |
| `dsp/src/chain.rs` | EffectChain integration behind `linear_enabled` |
| `dsp/tests/null_de_age.rs` | Test harness, 6 signals, 4 C2 assertions |

## Limitations

- Signal data is **synthetic** (generated deterministically via SplitMix64 PRNG,
  seed `0x9e37777b97f4a7b3`), not loaded from the 6 reference WAV files. The
  NN model card will add file-loaded tests against the actual recordings.
- Only exercises the **linear** baseline; the NN model path is tested in a
  follow-up card.
