# pedal-dsp

Custom DSP guitar pedal engine for Raspberry Pi 5, with a Tauri desktop UI.

## Build & Run

```sh
# Build all workspace crates
cargo build --workspace

# Run tests (excluding pedal-shell which needs a terminal device)
cargo test --workspace --exclude pedal-shell

# Build the Tauri desktop app (requires Node.js / pnpm)
cd ui && pnpm install && pnpm run build
```

## De-age Block — Null-Test Procedure

The de-age block (zero-latency guitar-string de-aging) is verified by the Rust
null-test harness at `dsp/tests/null_de_age.rs`. It exercises the linear baseline
(`MultiBandEq` + `TransientShaper`) against four acceptance criteria using
six deterministic signals.

### How to run

```sh
# All criteria across all six cases
cargo test -p pedal-dsp --test null_de_age -- --nocapture

# Single case (0–5)
CASE=0 cargo test -p pedal-dsp --test null_de_age
```

### Thresholds

| Criterion | Metric | Limit | Meaning |
|---|---|---|---|
| **C2.1 Transparency** | Residual RMS (bypass vs identity) | < 0.01 | Bypassed chain is sample-identical |
| **C2.2 Natural contrast** | RMS ratio (active / bypassed) | < 1.0 | Shaping is bounded; no runaway gain |
| **C2.3 No reverse damage** | Peak ratio (output / input) | ≤ 2.0 | Even with aggressive EQ, output ≤ 6 dB above input |
| **C2.4 Repeatability** | Determinism (10 runs, bitwise) | Pass | Same inputs → identical outputs every time |

The harness exits non-zero if any assertion fails, making it suitable for CI.

### Signal cases

| Index | Case | Description |
|---|---|---|
| 0 | `old_string_mid` | Mid-range fundamental (220 Hz) — aged-string tone |
| 1 | `new_string_harmonic` | High harmonic (4400 Hz) — new-string shimmer |
| 2 | `noise_floor` | Broadband noise — quantisation floor |
| 3 | `dead_bass` | Low thump (80 Hz) — worn wound-string |
| 4 | `mixed_old` | Mid + noise + harmonic — mixed old-string |
| 5 | `mixed_new` | Bright shimmer + noise — mixed new-string |

### Integration with the pedal engine

The linear chain is wired into `EffectChain` (`dsp/src/chain.rs`) and exposed
through `dsp/src/lib.rs`. Toggle with `linear_enabled` — bypassed it's
sample-identical (C2.1), active it applies 3-band EQ + transient shaping
with zero algorithmic latency.

For the NN path (quantized, <100k params), see `docs/design/nn-de-age-spec.md`.
The null-test harness will be extended to cover the NN model when implemented.
# trivial re-trigger
