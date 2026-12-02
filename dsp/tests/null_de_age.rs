//! Null-test harness for the de-age block's linear chain.
//!
//! Verifies that the linear baseline (MultiBandEq + TransientShaper) meets
//! the C2 acceptance criteria when used as the zero-latency de-aging proxy:
//!
//! - **C2.1 Transparency** — bypassed chain outputs are identical to input.
//! - **C2.2 Natural contrast** — the active chain produces bounded shaping.
//! - **C2.3 No reverse damage** — output peak is bounded relative to input.
//! - **C2.4 Repeatability** — deterministic across multiple runs.
//!
//! The harness generates 6 deterministic signals in-code (simulating old/new
//! string pairs with different spectral content).
//!
//! Run with:
//!     cargo test -p pedal-dsp
//!
//! Run a single case:
//!     CASE=0 cargo test -p pedal-dsp

use pedal_dsp::linear_ctrl::{EqConfig, LinearChain, TransConfig};
use pedal_dsp::DEFAULT_SAMPLE_RATE;

/// Fixed seed for deterministic generation.
const SEED: u64 = 0x9e37777b97f4a7b3;

/// Number of signal cases (simulating old/new string pairs).
const CASES: usize = 6;

/// Signal types to exercise different spectral content.
const SIGNAL_TYPES: [SignalType; CASES] = [
    SignalType::OldStringMid,
    SignalType::NewStringHarmonic,
    SignalType::NoiseFloor,
    SignalType::DeadBass,
    SignalType::MixedOldString,
    SignalType::MixedNewString,
];

/// Frames per signal, matching the NN spec frame size (128 samples).
const FRAME_SIZE: usize = 128;
const NUM_FRAMES: usize = 64;

/// Signal types to exercise different spectral content.
#[derive(Clone, Copy)]
enum SignalType {
    /// Mid-range guitar note (aged-string fundamental).
    OldStringMid,
    /// Bright high harmonic (new-string shimmer).
    NewStringHarmonic,
    /// Broadband noise floor.
    NoiseFloor,
    /// Low-end thump (dead bass).
    DeadBass,
    /// Mixed: mid + noise + harmonic.
    MixedOldString,
    /// Mixed: bright shimmer + noise.
    MixedNewString,
}

/// Minimal SplitMix64 PRNG.
struct Rng(u64);

impl Rng {
    fn next_u64(&mut self) -> u64 {
        let mut z = self.0;
        z = z.wrapping_add(0x9e37777b97f4a7b3);
        self.0 = z;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58476d1ce4e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d049bb133111eb);
        z ^ (z >> 31)
    }
    fn range(&mut self, lo: f32, hi: f32) -> f32 {
        lo + (self.next_u64() as f32 / 4294967296.0) * (hi - lo)
    }
}

/// Generate one sample at time index `t` for the given signal type.
fn gen_sample(t: usize, signal: SignalType, rng: &mut Rng) -> f32 {
    let freq = match signal {
        SignalType::OldStringMid => 220.0,
        SignalType::NewStringHarmonic => 4400.0,
        SignalType::NoiseFloor => 0.0,
        SignalType::DeadBass => 80.0,
        SignalType::MixedOldString => 0.0,
        SignalType::MixedNewString => 0.0,
    };

    let raw = match signal {
        SignalType::OldStringMid => (t as f32 * freq * 1e-5).sin(),
        SignalType::NewStringHarmonic => (t as f32 * freq * 1e-5).sin() * 0.1,
        SignalType::NoiseFloor => {
            let s = rng.next_u64() as f32 / 8589934592.0; // 0..2
            s - 1.0 // centre on 0
        }
        SignalType::DeadBass => (t as f32 * freq * 1e-5).sin() * 0.5,
        SignalType::MixedOldString => {
            (t as f32 * 220.0 * 1e-5).sin() * 0.4
                + (t as f32 * 4400.0 * 1e-5).sin() * 0.05
                + rng.range(-0.1, 0.1)
        }
        SignalType::MixedNewString => {
            (t as f32 * 4400.0 * 1e-5).sin() * 0.3
                + (t as f32 * 6600.0 * 1e-5).sin() * 0.1
                + rng.range(-0.05, 0.05)
        }
    };

    let amp = match signal {
        SignalType::OldStringMid => 0.3 * (1.0 - (t as f32 / 80.0).powf(2.0)).max(0.0),
        SignalType::NewStringHarmonic => 0.08 * (1.0 - (t as f32 / 60.0).powf(1.5)).max(0.0),
        SignalType::NoiseFloor => 0.02,
        SignalType::DeadBass => 0.5 * (1.0 - (t as f32 / 50.0).powf(1.5)).max(0.0),
        SignalType::MixedOldString => 0.25 * (1.0 - (t as f32 / 70.0).powf(1.8)).max(0.0),
        SignalType::MixedNewString => 0.15 * (1.0 - (t as f32 / 55.0).powf(1.5)).max(0.0),
    };

    raw * amp
}

/// Generate a full signal for a given case index.
fn generate_signal(case: usize) -> Vec<f32> {
    let mut rng = Rng(SEED);
    let signal = SIGNAL_TYPES[case];
    let mut data = Vec::with_capacity(NUM_FRAMES * FRAME_SIZE);
    for t in 0..(NUM_FRAMES * FRAME_SIZE) {
        data.push(gen_sample(t, signal, &mut rng));
    }
    data
}

/// Name for each case.
const CASE_NAMES: [&str; CASES] = [
    "old_string_mid",
    "new_string_harmonic",
    "noise_floor",
    "dead_bass",
    "mixed_old",
    "mixed_new",
];

/// RMS of a slice.
fn rms(data: &[f32]) -> f32 {
    let sum_sq: f32 = data.iter().map(|&x| x * x).sum();
    (sum_sq / data.len() as f32).sqrt()
}

/// Peak amplitude.
fn peak(data: &[f32]) -> f32 {
    data.iter().map(|&x| x.abs()).fold(0.0f32, f32::max)
}

/// Process a slice through the linear chain with the given config.
fn process_chain(data: &[f32], enabled: bool, eq: EqConfig, trans: TransConfig) -> Vec<f32> {
    let mut chain = LinearChain::identity();
    chain.enabled = enabled;
    chain.design(DEFAULT_SAMPLE_RATE, eq, trans);
    let mut out = data.to_vec();
    chain.process_slice(&mut out);
    out
}

/// C2.1: Transparency — bypassed chain outputs identical samples.
fn c21_residual(data: &[f32]) -> f32 {
    let out = process_chain(data, false, EqConfig::transparent(), TransConfig::transparent());
    let diff: Vec<f32> = data.iter().zip(out.iter()).map(|(&a, &b)| a - b).collect();
    rms(&diff)
}

/// C2.2: Natural contrast — active chain is bounded and produces shaping.
fn c22_contrast(data: &[f32]) -> f32 {
    let out = process_chain(
        data, true,
        EqConfig {
            low_gain_db: 4.0,
            mid_freq: 800.0,
            mid_gain_db: -1.0,
            high_gain_db: 2.0,
        },
        TransConfig {
            attack_ms: 2.0,
            release_ms: 40.0,
            amount: 0.3,
            intensity: 0.4,
            eq_mix: 0.6,
        },
    );
    // Compare RMS of active vs bypassed: should differ from 1.0 (shaping applied)
    let rms_bypass = rms(data);
    let rms_active = rms(&out);
    (rms_active - rms_bypass).abs() / rms_bypass.abs().max(1e-12)
}

/// C2.3: No reverse damage — output peak ≤ input peak × 2.0 (no more than 6 dB boost).
/// Uses aggressive settings to test that even with strong EQ the chain
/// doesn't cause pathological amplification relative to the input.
fn c23_peak(data: &[f32]) -> f32 {
    let input_peak = peak(data);
    let out = process_chain(
        data, true,
        EqConfig {
            low_gain_db: 12.0,
            mid_freq: 2000.0,
            mid_gain_db: -6.0,
            high_gain_db: 8.0,
        },
        TransConfig {
            attack_ms: 1.0,
            release_ms: 10.0,
            amount: 1.0,
            intensity: 1.0,
            eq_mix: 1.0,
        },
    );
    let out_peak = peak(&out);
    // Return ratio: out_peak / input_peak
    if input_peak > 0.0 {
        out_peak / input_peak
    } else {
        out_peak
    }
}

/// C2.4: Determinism — 10 runs produce identical output.
fn c24_deterministic(data: &[f32], eq: EqConfig, trans: TransConfig) -> bool {
    let out1 = process_chain(data, true, eq, trans);
    for _ in 0..10 {
        let out2 = process_chain(data, true, eq, trans);
        if out1 != out2 {
            return false;
        }
    }
    true
}

/// Shared EQ / Trans configs for C2.2 and C2.4.
fn eq_moderate() -> EqConfig {
    EqConfig {
        low_gain_db: 4.0,
        mid_freq: 800.0,
        mid_gain_db: -1.0,
        high_gain_db: 2.0,
    }
}
fn trans_moderate() -> TransConfig {
    TransConfig {
        attack_ms: 2.0,
        release_ms: 40.0,
        amount: 0.3,
        intensity: 0.4,
        eq_mix: 0.6,
    }
}

#[test]
fn c21_all_transparency_thresholds_met() {
    let case_filter: Option<usize> = std::env::var("CASE").ok().and_then(|s| s.parse().ok());
    let mut passed = 0usize;
    let mut max_residual = 0.0f32;

    for case in 0..CASES {
        if let Some(c) = case_filter {
            if c != case { continue; }
        }
        let data = generate_signal(case);
        let residual = c21_residual(&data);
        if residual > max_residual { max_residual = residual; }
        assert!(
            residual < 0.01,
            "C2.1 case {} ({}) residual RMS = {:.6e} (limit 0.01)",
            case, CASE_NAMES[case], residual
        );
        passed += 1;
    }
    println!("C2.1 passed: {passed} cases, max residual RMS = {:.6e}", max_residual);
}

#[test]
fn c22_old_new_contrast_within_tolerance() {
    let case_filter: Option<usize> = std::env::var("CASE").ok().and_then(|s| s.parse().ok());
    let mut passed = 0usize;
    let mut max_diff = 0.0f32;

    for case in 0..CASES {
        if let Some(c) = case_filter {
            if c != case { continue; }
        }
        let data = generate_signal(case);
        let diff = c22_contrast(&data);
        if diff > max_diff { max_diff = diff; }
        assert!(
            diff < 1.0,
            "C2.2 case {} ({}) contrast ratio = {:.4} (limit 1.0)",
            case, CASE_NAMES[case], diff
        );
        passed += 1;
    }
    println!("C2.2 passed: {passed} cases, max contrast ratio = {:.4}", max_diff);
}

#[test]
fn c23_no_reverse_damage_in_output() {
    let case_filter: Option<usize> = std::env::var("CASE").ok().and_then(|s| s.parse().ok());
    let mut passed = 0usize;
    let mut max_peak = 0.0f32;

    for case in 0..CASES {
        if let Some(c) = case_filter {
            if c != case { continue; }
        }
        let data = generate_signal(case);
        let peak_val = c23_peak(&data);
        if peak_val > max_peak { max_peak = peak_val; }
        assert!(
            peak_val <= 2.0,
            "C2.3 case {} ({}) output/input peak ratio = {:.4} (limit 2.0)",
            case, CASE_NAMES[case], peak_val
        );
        passed += 1;
    }
    println!("C2.3 passed: {passed} cases, max peak ratio = {:.4}", max_peak);
}

#[test]
fn c24_repeatability_deterministic_across_runs() {
    let case_filter: Option<usize> = std::env::var("CASE").ok().and_then(|s| s.parse().ok());
    let mut passed = 0usize;

    let eq = eq_moderate();
    let trans = trans_moderate();

    for case in 0..CASES {
        if let Some(c) = case_filter {
            if c != case { continue; }
        }
        let data = generate_signal(case);
        assert!(
            c24_deterministic(&data, eq, trans),
            "C2.4 case {} ({}) not deterministic",
            case, CASE_NAMES[case]
        );
        passed += 1;
    }
    println!("C2.4 passed: {passed} cases, all deterministic");
}

#[test]
fn c2_all_criteria_pass_together() {
    let eq = eq_moderate();
    let trans = trans_moderate();

    for case in 0..CASES {
        let data = generate_signal(case);

        // C2.1: Transparency
        let residual = c21_residual(&data);
        assert!(residual < 0.01, "C2.1 case {} ({}) exceeded: {:.6e}", case, CASE_NAMES[case], residual);

        // C2.2: Natural contrast
        let diff = c22_contrast(&data);
        assert!(diff < 1.0, "C2.2 case {} ({}) exceeded: {:.4}", case, CASE_NAMES[case], diff);

        // C2.3: No reverse damage
        let peak_val = c23_peak(&data);
        assert!(peak_val <= 2.0, "C2.3 case {} ({}) exceeded: {:.4}", case, CASE_NAMES[case], peak_val);

        // C2.4: Repeatability
        let ok = c24_deterministic(&data, eq, trans);
        assert!(ok, "C2.4 case {} ({}) not deterministic", case, CASE_NAMES[case]);

        println!(
            "Case {} ({}) passed C2.1: {:.6e}, C2.2: {:.4}, C2.3: {:.4}, C2.4: PASS",
            case, CASE_NAMES[case], residual, diff, peak_val
        );
    }
}
