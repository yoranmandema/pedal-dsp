//! Linear control chain for the de-aging block.
//!
//! Zero-latency, sample-synchronous linear processing:
//! - [`MultiBandEq`] — 3-band parametric EQ (low shelf, mid peak, high shelf)
//! - [`TransientShaper`] — attack/release transient control with dry/wet blend
//! - [`LinearChain`] — composes both behind an `enabled` gate
//!
//! This is the **baseline** (non-NN) path for the de-aging block. When
//! `linear_enabled` is true the effect chain routes through this chain
//! instead of the neural model.  It provides transparent tone-shaping
//! with **zero algorithmic latency** (0 look-ahead, 0 buffer buildup).

use crate::biquad::{Biquad, BiquadKind};
use crate::util::{clamp01, mix};

/// Three-band parametric EQ: low shelf, mid peak, high shelf.
///
/// All filters run in series, sample-synchronous, no look-ahead.
#[derive(Clone, Copy, Debug)]
pub struct MultiBandEq {
    low: Biquad,   // low shelf
    mid: Biquad,   // peaking
    high: Biquad,  // high shelf
    /// Dry/wet blend: 0 = dry (bypass), 1 = fully wet.
    pub mix: f32,
}

impl Default for MultiBandEq {
    fn default() -> Self {
        Self::identity()
    }
}

impl MultiBandEq {
    /// Unity gain through all bands, bypassed mix.
    pub const fn identity() -> Self {
        Self {
            low: Biquad::identity(),
            mid: Biquad::identity(),
            high: Biquad::identity(),
            mix: 0.0,
        }
    }

    /// Design the three bands.
    ///
    /// - `low_gain_db`: shelf gain in dB (positive = brighter low end)
    /// - `mid_freq`: centre frequency of the peak filter in Hz
    /// - `mid_gain_db`: peak gain in dB
    /// - `high_gain_db`: shelf gain in dB
    /// - `fs`: sample rate
    pub fn design(&mut self, fs: f32, low_gain_db: f32, mid_freq: f32, mid_gain_db: f32, high_gain_db: f32) {
        // Q = 0.707 (Butterworth) for shelves, Q = 1.0 for peak
        const SHELVE_Q: f32 = 0.707;
        const PEAK_Q: f32 = 1.0;

        self.low.design(BiquadKind::LowShelf, fs, 250.0, SHELVE_Q, low_gain_db);
        self.mid.design(BiquadKind::Peak, fs, mid_freq, PEAK_Q, mid_gain_db);
        self.high.design(BiquadKind::HighShelf, fs, 4_000.0, SHELVE_Q, high_gain_db);
    }

    /// Process a single sample through all three bands.
    #[inline]
    pub fn process(&mut self, x: f32) -> f32 {
        let wet = self.low.process(x);
        let wet = self.mid.process(wet);
        let wet = self.high.process(wet);
        mix(x, wet, self.mix)
    }

    /// Clear internal filter states.
    pub fn reset(&mut self) {
        self.low.reset();
        self.mid.reset();
        self.high.reset();
    }
}

/// Transient shaper: adjusts attack (transient) and release (sustain) via
/// a simple envelope-gained blend.
///
/// The algorithm tracks the signal envelope, compresses the transients,
/// and blends back — all with **zero sample delay** so the result is
/// sample-synchronous with the input.
#[derive(Clone, Copy, Debug)]
pub struct TransientShaper {
    /// Envelope follower time constant, ms (attack: fast = punchier).
    pub attack_ms: f32,
    /// Envelope release time constant, ms (release: slow = smoother sustain).
    pub release_ms: f32,
    /// Amount of transient shaping applied: 0 = dry (no change), 1 = full.
    pub amount: f32,
    /// Coarse control: 0 = transparent, 1 = more aggressive shaping.
    pub intensity: f32,
    /// Current envelope follower value (stateful, exposed for testing).
    #[doc(hidden)]
    _env: f32,
}

impl Default for TransientShaper {
    fn default() -> Self {
        Self::identity()
    }
}

impl TransientShaper {
    /// Identity: dry path, no shaping.
    pub const fn identity() -> Self {
        Self {
            attack_ms: 5.0,
            release_ms: 80.0,
            amount: 0.0,
            intensity: 0.0,
            _env: 0.0,
        }
    }

    /// Reset envelope follower state.
    pub fn reset(&mut self) {
        // State is carried in local variables; the struct itself is
        // stateless except for the envelope tracking sample.
        self._env = 0.0;
    }

    /// Process a single sample.  The envelope follower modulates a gain
    /// applied to the **difference** between input and a smoothed version,
    /// blending that difference back in via `amount`.
    ///
    /// Zero latency: output is produced for the current input sample.
    #[inline]
    pub fn process(&mut self, x: f32) -> f32 {
        // Smooth (low-pass) version of input — represents sustained part.
        let coef_attack = crate::util::smoothing_coef_ms(self.attack_ms, 48000.0);
        let coef_release = crate::util::smoothing_coef_ms(self.release_ms, 48000.0);

        // Simple first-order follower
        let diff = x - self._env;
        if diff > self._env {
            // Track up (attack)
            self._env += coef_attack * (diff - self._env);
        } else {
            // Track down (release)
            self._env += coef_release * (diff - self._env);
        }

        // Transient = original - sustained (what the follower misses)
        let transient = x - self._env;

        // Blend: dry (x) + amount * (shaped transient)
        // Shaping: attenuate transients proportionally to intensity
        let shaped_transient = transient * (1.0 - self.intensity * 0.5);
        mix(x, shaped_transient, self.amount)
    }
}

/// Combined linear control chain: multi-band EQ + transient shaping.
///
/// Signal flow: input → MultiBandEq → TransientShaper → output
///
/// When `enabled` is false, the chain passes input through unchanged.
#[derive(Clone, Debug)]
pub struct LinearChain {
    /// If false, bypass the entire chain (identity path).
    pub enabled: bool,
    /// Multi-band parametric EQ.
    pub eq: MultiBandEq,
    /// Transient shaper.
    pub transient: TransientShaper,
}

impl Default for LinearChain {
    fn default() -> Self {
        Self::identity()
    }
}

impl LinearChain {
    /// Create an identity chain (bypassed, all defaults).
    pub const fn identity() -> Self {
        Self {
            enabled: false,
            eq: MultiBandEq::identity(),
            transient: TransientShaper::identity(),
        }
    }

    /// Design the full chain.
    ///
    /// - `fs`: sample rate in Hz
    /// - `eq_config`: optional EQ band gains (None = all 0 dB, transparent)
    /// - `transient_config`: optional transient settings (None = dry/bypass)
    pub fn design(&mut self, fs: f32, eq_config: EqConfig, transient_config: TransConfig) {
        let EqConfig {
            low_gain_db,
            mid_freq,
            mid_gain_db,
            high_gain_db,
        } = eq_config;
        self.eq.design(fs, low_gain_db, mid_freq, mid_gain_db, high_gain_db);
        self.eq.mix = clamp01(transient_config.eq_mix);

        self.transient.attack_ms = transient_config.attack_ms;
        self.transient.release_ms = transient_config.release_ms;
        self.transient.amount = clamp01(transient_config.amount);
        self.transient.intensity = clamp01(transient_config.intensity);
    }

    /// Process a single mono sample through the chain.
    #[inline]
    pub fn process(&mut self, x: f32) -> f32 {
        if !self.enabled {
            return x;
        }
        let x = self.eq.process(x);
        self.transient.process(x)
    }

    /// Process a slice of samples (streaming helper for tests).
    pub fn process_slice(&mut self, input: &mut [f32]) {
        for x in input.iter_mut() {
            *x = self.process(*x);
        }
    }

    /// Reset all internal state.
    pub fn reset(&mut self) {
        self.eq.reset();
        self.transient.reset();
    }
}

/// Configuration for the multi-band EQ section.
#[derive(Clone, Copy, Debug)]
pub struct EqConfig {
    pub low_gain_db: f32,   // shelf gain at 250 Hz
    pub mid_freq: f32,       // centre freq of peak filter
    pub mid_gain_db: f32,    // peak gain in dB
    pub high_gain_db: f32,   // shelf gain at 4 kHz
}

impl Default for EqConfig {
    fn default() -> Self {
        Self::transparent()
    }
}

impl EqConfig {
    /// Fully transparent: 0 dB on all bands.
    pub const fn transparent() -> Self {
        Self {
            low_gain_db: 0.0,
            mid_freq: 1000.0,
            mid_gain_db: 0.0,
            high_gain_db: 0.0,
        }
    }
}

/// Configuration for the transient shaper section.
#[derive(Clone, Copy, Debug)]
pub struct TransConfig {
    pub attack_ms: f32,     // envelope follower attack time
    pub release_ms: f32,    // envelope follower release time
    pub amount: f32,        // blend amount: 0 = dry, 1 = wet
    pub intensity: f32,     // shaping strength: 0 = transparent, 1 = max
    pub eq_mix: f32,        // EQ wet/dry mix: 0 = dry, 1 = wet
}

impl Default for TransConfig {
    fn default() -> Self {
        Self::transparent()
    }
}

impl TransConfig {
    /// Fully transparent: dry, no shaping.
    pub const fn transparent() -> Self {
        Self {
            attack_ms: 5.0,
            release_ms: 80.0,
            amount: 0.0,
            intensity: 0.0,
            eq_mix: 0.0,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::DEFAULT_SAMPLE_RATE;

    /// Identity config is transparent: output ≈ input.
    #[test]
    fn identity_is_close_to_input() {
        let mut chain = LinearChain::identity();
        chain.enabled = true;
        chain.design(
            DEFAULT_SAMPLE_RATE,
            EqConfig::transparent(),
            TransConfig::transparent(),
        );

        let samples: Vec<f32> = (0..1000).map(|i| (i as f32 * 0.1).sin() * 0.5).collect();
        let mut output = samples.clone();
        chain.process_slice(&mut output);

        for i in 0..samples.len() {
            let err = (output[i] - samples[i]).abs();
            assert!(err < 1e-4, "identity error at sample {i}: {err}");
        }
    }

    /// Bypass (disabled) is exact identity.
    #[test]
    fn disabled_is_exact_identity() {
        let mut chain = LinearChain::default();
        chain.enabled = false;

        let input = 0.7_f32;
        let output = chain.process(input);
        assert!((output - input).abs() < 1e-9, "disabled should be exact identity");
    }

    /// EQ with non-trivial gains produces bounded output.
    #[test]
    fn eq_produces_bounded_output() {
        let mut chain = LinearChain::identity();
        chain.enabled = true;
        chain.design(
            DEFAULT_SAMPLE_RATE,
            EqConfig {
                low_gain_db: 6.0,
                mid_freq: 500.0,
                mid_gain_db: -3.0,
                high_gain_db: 4.0,
            },
            TransConfig::transparent(),
        );

        // Process hot signal
        for i in 0..1000 {
            let x = (i as f32 * 0.3).sin() * 1.5; // exceeds unity
            let y = chain.process(x);
            assert!(y.is_finite(), "non-finite output: {y}");
            assert!(y.abs() < 5.0, "output exceeded bound: {y}");
        }
    }

    /// EQ + transient chain stays bounded with aggressive settings.
    #[test]
    fn aggressive_settings_stay_bounded() {
        let mut chain = LinearChain::identity();
        chain.enabled = true;
        chain.design(
            DEFAULT_SAMPLE_RATE,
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

        for i in 0..10000 {
            let x = (i as f32 * 0.01).sin() * 2.0;
            let y = chain.process(x);
            assert!(y.is_finite(), "non-finite at sample {i}: {y}");
            assert!(y.abs() < 5.0, "output exceeded {y} at sample {i}");
        }
    }

    /// Deterministic: same input + config produces identical output.
    #[test]
    fn is_deterministic() {
        let input: Vec<f32> = (0..500).map(|i| (i as f32 * 0.15).sin() * 0.8).collect();

        let output_a = {
            let mut chain = LinearChain::identity();
            chain.enabled = true;
            chain.design(
                DEFAULT_SAMPLE_RATE,
                EqConfig {
                    low_gain_db: 5.0,
                    mid_freq: 1500.0,
                    mid_gain_db: -2.0,
                    high_gain_db: 3.0,
                },
                TransConfig {
                    attack_ms: 3.0,
                    release_ms: 50.0,
                    amount: 0.5,
                    intensity: 0.7,
                    eq_mix: 0.8,
                },
            );
            let mut buf = input.clone();
            chain.process_slice(&mut buf);
            buf
        };

        let output_b = {
            let mut chain = LinearChain::identity();
            chain.enabled = true;
            chain.design(
                DEFAULT_SAMPLE_RATE,
                EqConfig {
                    low_gain_db: 5.0,
                    mid_freq: 1500.0,
                    mid_gain_db: -2.0,
                    high_gain_db: 3.0,
                },
                TransConfig {
                    attack_ms: 3.0,
                    release_ms: 50.0,
                    amount: 0.5,
                    intensity: 0.7,
                    eq_mix: 0.8,
                },
            );
            let mut buf = input.clone();
            chain.process_slice(&mut buf);
            buf
        };

        assert_eq!(output_a, output_b, "non-deterministic output");
    }

    /// Reset idempotency: running input through a reset chain = fresh chain.
    #[test]
    fn reset_is_idempotent() {
        let input: Vec<f32> = (0..500).map(|i| (i as f32 * 0.1).sin() * 0.6).collect();

        let half = input.len() / 2;
        // Process first half with a chain, reset, then process second half.
        // The second-half output should match a fresh chain processing the same data.
        let output_reset = {
            let mut chain = LinearChain::identity();
            chain.enabled = true;
            chain.design(
                DEFAULT_SAMPLE_RATE,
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
            let mut buf1 = input[..half].to_vec();
            chain.process_slice(&mut buf1);
            chain.reset();
            let mut buf2 = input[half..].to_vec();
            chain.process_slice(&mut buf2);
            buf2
        };

        let mut buf_fresh = input[half..].to_vec();
        let mut chain_fresh = LinearChain::identity();
        chain_fresh.enabled = true;
        chain_fresh.design(
            DEFAULT_SAMPLE_RATE,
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
        chain_fresh.process_slice(&mut buf_fresh);
        assert_eq!(output_reset, buf_fresh, "reset should be idempotent");
    }
}
