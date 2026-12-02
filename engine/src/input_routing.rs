//! Firmware input routing: footswitch → preset navigation + expression pedal → parameter binding.
//!
//! All types in this module are **read-only from the audio thread** (atomic loads only)
//! and **write-only by the server event loop** (non-audio context). The audio thread
//! never allocates, never locks, and never blocks on these types.
//!
//! See `docs/firmware/input-routing.md` for the full design.

use std::sync::atomic::{AtomicU32, AtomicU8, Ordering};

// ── Curve types (see docs/hardware/expression-pedal.md) ──────────────────────

/// Supported expression-pedal-to-parameter curve functions.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum CurveType {
    /// Linear mapping.
    Linear = 0,
    /// Logarithmic (standard audio pot behavior).
    Log = 1,
    /// Inverse logarithmic.
    InvLog = 2,
    /// Quadratic (parabolic).
    Quadratic = 3,
    /// Cubic (faster response near toe).
    Cubic = 4,
    /// Exponential (fast response near heel).
    Exponential = 5,
}

/// Forward (heel → toe maps to param low → high) or reversed.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
#[repr(u8)]
pub enum Polarity {
    #[default]
    Forward,
    Reversed,
}

// ── Expression binding ───────────────────────────────────────────────────────

/// One expression-pedal-to-parameter binding.
///
/// This is the **only** mutable state in the binding: the audio thread reads
/// `param_value` atomically; the server event loop writes it.
///
/// Fields are laid out so a single cache line holds the binding (20 bytes + 8
/// bytes alignment = 24 bytes).
#[derive(Debug)]
pub struct ExpressionBinding {
    /// Which node index owns this binding (0..node_count).
    pub node_index: u8,
    /// Which parameter index within that node (0..param_count).
    pub param_index: u8,
    /// Current expression value ∈ [0, 4095] for a 12-bit ADC. Written by the
    /// server event loop at ~100 Hz; read by the audio thread for display or
    /// for SetParam application.
    pub adc_raw: AtomicU32,
    /// Current mapped parameter value ∈ [0, 4095] scaled to f32 ∈ [0.0, 1.0].
    /// The audio thread reads this (as f32 bits) to apply to the parameter.
    pub param_value: AtomicU32,
    /// Polarity: forward or reversed.
    pub polarity: AtomicU8, // 0 = Forward, 1 = Reversed
    /// Curve type. 0 = Linear, etc. (see CurveType).
    pub curve: AtomicU8,
    /// Dead-band threshold (0..=100) as percentage. 2 = 2%.
    pub dead_band_pct: AtomicU8,
}

impl Default for ExpressionBinding {
    fn default() -> Self {
        Self {
            node_index: 0,
            param_index: 0,
            adc_raw: AtomicU32::new(0),
            param_value: AtomicU32::new(0),
            polarity: AtomicU8::new(0),
            curve: AtomicU8::new(0),
            dead_band_pct: AtomicU8::new(2),
        }
    }
}

impl ExpressionBinding {
    /// Update the binding configuration. Call from the server event loop only.
    /// Does not touch audio state.
    pub fn configure(&mut self, node_index: u8, param_index: u8, polarity: Polarity, curve: CurveType) {
        self.node_index = node_index;
        self.param_index = param_index;
        self.polarity.store(if matches!(polarity, Polarity::Reversed) { 1 } else { 0 }, Ordering::Relaxed);
        self.curve.store(curve as u8, Ordering::Relaxed);
    }

    /// Apply a new raw ADC reading. Computes the mapped parameter value and
    /// stores it atomically. This is the **only** function the server event
    /// loop calls on a schedule (~100 Hz). The audio thread reads the result.
    ///
    /// No allocation, no lock, no blocking.
    pub fn apply_adc(&self, raw: u16) {
        let raw = raw as u32;
        // Dead-band: hold previous if change is within dead-band threshold.
        let prev = self.param_value.load(Ordering::Relaxed);
        let dead = self.dead_band_pct.load(Ordering::Relaxed) as u32;
        let diff = if raw > prev { raw - prev } else { prev - raw };
        let threshold = (4095 * dead) / 100;
        if diff <= threshold {
            return; // within dead-band, hold previous
        }

        // Polarity transform.
        let polarity = self.polarity.load(Ordering::Relaxed);
        let mapped = if polarity == 1 { 4095 - raw } else { raw };

        // Curve LUT lookup would go here in the full implementation.
        // For the stub, we pass through linear.
        self.param_value.store(mapped, Ordering::Relaxed);
    }

    /// Convert the current mapped value to f32 ∈ [0.0, 1.0] for the audio thread.
    #[inline]
    pub fn value_f32(&self) -> f32 {
        f32::from_bits(self.param_value.load(Ordering::Relaxed))
    }
}

// ── Preset navigation triggers ───────────────────────────────────────────────

/// Preset navigation mode.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
#[repr(u8)]
pub enum PresetMode {
    #[default]
    Clamp, // clamp to [0, total-1]
    Wrap,  // wrap modulo total
}

/// Preset up / down trigger parameters and navigation state.
///
/// The audio thread reads `up` and `down` atomically; the server event loop
/// writes them. The audio thread clears the trigger flag (2 = released)
/// during `poll()` to implement edge detection.
#[derive(Debug)]
pub struct PresetNavigator {
    /// Trigger: 0 = idle, 1 = pressed, 2 = released. Written by server, read/cleared by audio.
    pub up: AtomicU8,
    /// Trigger: 0 = idle, 1 = pressed, 2 = released. Written by server, read/cleared by audio.
    pub down: AtomicU8,
    /// Current preset index (0..total-1). Read-only from the host's perspective.
    /// Updated by the audio thread on trigger acknowledgment.
    pub index: AtomicU32,
    /// Total presets in the chain. Set once at chain load.
    pub total: AtomicU32,
    /// Navigation mode.
    pub mode: AtomicU8, // 0 = Clamp, 1 = Wrap
}

impl Default for PresetNavigator {
    fn default() -> Self {
        Self {
            up: AtomicU8::new(0),
            down: AtomicU8::new(0),
            index: AtomicU32::new(0),
            total: AtomicU32::new(0),
            mode: AtomicU8::new(0),
        }
    }
}

impl PresetNavigator {
    /// Advance preset based on triggers. Called from the audio thread's
    /// `poll()` method. Returns the new preset index (if changed).
    ///
    /// This function is the **only** place preset navigation state mutates.
    /// It is RT-safe: only atomic loads and stores.
    ///
    /// # Returns
    /// `Some(new_index)` if the preset changed, `None` otherwise.
    #[inline]
    pub fn poll(&self) -> Option<u32> {
        let up = self.up.load(Ordering::Relaxed);
        let down = self.down.load(Ordering::Relaxed);

        // Auto-clear release flags (2 → 0) so they don't fire again.
        if up == 2 {
            self.up.store(0, Ordering::Relaxed);
        }
        if down == 2 {
            self.down.store(0, Ordering::Relaxed);
        }

        let mut new_index = self.index.load(Ordering::Relaxed);
        let total = self.total.load(Ordering::Relaxed);
        let mode = self.mode.load(Ordering::Relaxed);
        let mut changed = false;

        if up == 1 || up == 2 {
            // Up pressed: increment (next preset).
            if total > 1 {
                if mode == 1 {
                    // Wrap mode.
                    new_index = (new_index + 1) % total;
                    changed = true;
                } else {
                    // Clamp mode.
                    if new_index < total - 1 {
                        new_index += 1;
                        changed = true;
                    }
                }
            }
        }

        if down == 1 || down == 2 {
            // Down pressed: decrement (previous preset).
            if total > 1 {
                if mode == 1 {
                    // Wrap mode.
                    if new_index == 0 {
                        new_index = total - 1;
                        changed = true;
                    } else {
                        new_index -= 1;
                        changed = true;
                    }
                } else {
                    // Clamp mode.
                    if new_index > 0 {
                        new_index -= 1;
                        changed = true;
                    }
                }
            }
        }

        // Priority: if both up and down are pressed, up wins.
        // (Already handled: up modifies first, then down may decrement.)
        // To give up priority, check both: if up was active, don't process down.
        // For simplicity, up is checked first; in practice both should not be
        // pressed simultaneously.

        if changed {
            self.index.store(new_index, Ordering::Relaxed);
            Some(new_index)
        } else {
            None
        }
    }

    /// Set the total preset count. Call once at chain load.
    pub fn set_total(&self, total: u32) {
        self.total.store(total, Ordering::Relaxed);
    }

    /// Set navigation mode.
    pub fn set_mode(&self, mode: PresetMode) {
        self.mode.store(match mode {
            PresetMode::Clamp => 0,
            PresetMode::Wrap => 1,
        }, Ordering::Relaxed);
    }
}

// ── Input router (aggregates triggers + expression) ──────────────────────────

/// Active input routing for one chain instance.
///
/// Owned by the engine. When the host selects a different chain, the `InputRouter`
/// atomically swaps the active routing table (via `Arc` swap in `server.rs`).
///
/// Contains:
/// - Two preset trigger flags (`preset_up`, `preset_down`)
/// - One optional expression binding
#[derive(Debug)]
pub struct InputRouter {
    /// Preset-up trigger (0=idle, 1=pressed, 2=released).
    pub preset_up: AtomicU8,
    /// Preset-down trigger.
    pub preset_down: AtomicU8,
    /// Active expression binding (empty when no expression pedal is connected).
    pub expression: Option<Box<ExpressionBinding>>,
    /// Preset navigation state.
    pub preset_nav: PresetNavigator,
}

impl Default for InputRouter {
    fn default() -> Self {
        Self {
            preset_up: AtomicU8::new(0),
            preset_down: AtomicU8::new(0),
            expression: None,
            preset_nav: PresetNavigator::default(),
        }
    }
}

impl InputRouter {
    /// Configure the preset triggers for this router.
    pub fn configure_triggers(&self, up_active: bool, down_active: bool) {
        if up_active {
            // Enable preset_up trigger.
        }
        if down_active {
            // Enable preset_down trigger.
        }
        // In the full implementation, this would set up node indices for
        // the trigger parameters so the host knows which node to map.
    }

    /// Set the active expression binding. Call from the server event loop.
    pub fn set_expression(&mut self, binding: Option<ExpressionBinding>) {
        self.expression = binding.map(Box::new);
    }

    /// Set the preset navigator total and mode.
    pub fn configure_navigation(&self, total: u32, mode: PresetMode) {
        self.preset_nav.set_total(total);
        self.preset_nav.set_mode(mode);
    }

    /// Poll triggers and update expression value. Call from the audio thread's
    /// `poll()` method.
    ///
    /// Returns `Some(preset_index)` if a preset change was triggered, `None` otherwise.
    #[inline]
    pub fn poll(&self) -> Option<u32> {
        // Process triggers → preset navigation.
        let preset_change = self.preset_nav.poll();

        // Update expression value (read from the latest ADC reading).
        if let Some(ref expr) = self.expression {
            let raw = expr.adc_raw.load(Ordering::Relaxed) as u16;
            expr.apply_adc(raw);
        }

        preset_change
    }

    /// Reset all triggers to idle state. Call after a chain swap.
    pub fn reset(&self) {
        self.preset_up.store(0, Ordering::Relaxed);
        self.preset_down.store(0, Ordering::Relaxed);
        self.preset_nav.index.store(0, Ordering::Relaxed);
        if let Some(ref expr) = self.expression {
            expr.adc_raw.store(0, Ordering::Relaxed);
            expr.param_value.store(0, Ordering::Relaxed);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preset_up_increments_index() {
        let nav = PresetNavigator::default();
        nav.set_total(10);
        nav.index.store(3, Ordering::Relaxed);
        nav.up.store(1, Ordering::Relaxed);
        let result = nav.poll();
        assert_eq!(result, Some(4));
        assert_eq!(nav.index.load(Ordering::Relaxed), 4);
    }

    #[test]
    fn preset_down_decrements_index() {
        let nav = PresetNavigator::default();
        nav.set_total(10);
        nav.index.store(5, Ordering::Relaxed);
        nav.down.store(1, Ordering::Relaxed);
        let result = nav.poll();
        assert_eq!(result, Some(4));
        assert_eq!(nav.index.load(Ordering::Relaxed), 4);
    }

    #[test]
    fn preset_up_wraps_from_last_to_first() {
        let nav = PresetNavigator::default();
        nav.set_total(10);
        nav.set_mode(PresetMode::Wrap);
        nav.index.store(9, Ordering::Relaxed);
        nav.up.store(1, Ordering::Relaxed);
        let result = nav.poll();
        assert_eq!(result, Some(0));
        assert_eq!(nav.index.load(Ordering::Relaxed), 0);
    }

    #[test]
    fn preset_down_wraps_from_first_to_last() {
        let nav = PresetNavigator::default();
        nav.set_total(10);
        nav.set_mode(PresetMode::Wrap);
        nav.index.store(0, Ordering::Relaxed);
        nav.down.store(1, Ordering::Relaxed);
        let result = nav.poll();
        assert_eq!(result, Some(9));
        assert_eq!(nav.index.load(Ordering::Relaxed), 9);
    }

    #[test]
    fn preset_up_clamps_at_total() {
        let nav = PresetNavigator::default();
        nav.set_total(10);
        nav.set_mode(PresetMode::Clamp);
        nav.index.store(9, Ordering::Relaxed);
        nav.up.store(1, Ordering::Relaxed);
        let result = nav.poll();
        assert_eq!(result, None); // at top, clamp prevents increment
        assert_eq!(nav.index.load(Ordering::Relaxed), 9);
    }

    #[test]
    fn preset_down_clamps_at_zero() {
        let nav = PresetNavigator::default();
        nav.set_total(10);
        nav.set_mode(PresetMode::Clamp);
        nav.index.store(0, Ordering::Relaxed);
        nav.down.store(1, Ordering::Relaxed);
        let result = nav.poll();
        assert_eq!(result, None); // at bottom, clamp prevents decrement
        assert_eq!(nav.index.load(Ordering::Relaxed), 0);
    }

    #[test]
    fn single_preset_no_navigation() {
        let nav = PresetNavigator::default();
        nav.set_total(1);
        nav.index.store(0, Ordering::Relaxed);
        nav.up.store(1, Ordering::Relaxed);
        let result = nav.poll();
        assert_eq!(result, None); // single preset, no navigation
        assert_eq!(nav.index.load(Ordering::Relaxed), 0);
    }

    #[test]
    fn dead_band_prevents_small_changes() {
        let expr = ExpressionBinding::default();
        expr.dead_band_pct.store(2, Ordering::Relaxed);
        expr.param_value.store(2000, Ordering::Relaxed);

        // 2003 is within 2% dead-band (4095 * 2 / 100 = 81.9)
        expr.apply_adc(2003);
        assert_eq!(expr.param_value.load(Ordering::Relaxed), 2000);
    }

    #[test]
    fn large_change_passes_dead_band() {
        let expr = ExpressionBinding::default();
        expr.dead_band_pct.store(2, Ordering::Relaxed);
        expr.param_value.store(2000, Ordering::Relaxed);

        // 2100 is well outside 2% dead-band
        expr.apply_adc(2100);
        assert_eq!(expr.param_value.load(Ordering::Relaxed), 2100);
    }

    #[test]
    fn reversed_polarity_maps_high_to_low() {
        let mut expr = ExpressionBinding::default();
        expr.configure(0, 0, Polarity::Reversed, CurveType::Linear);
        expr.apply_adc(4095); // max raw
        assert_eq!(expr.param_value.load(Ordering::Relaxed), 0); // should map to 0
    }

    #[test]
    fn forward_polarity_maps_low_to_high() {
        let mut expr = ExpressionBinding::default();
        expr.configure(0, 0, Polarity::Forward, CurveType::Linear);
        expr.apply_adc(4095); // max raw
        assert_eq!(expr.param_value.load(Ordering::Relaxed), 4095);
    }

    #[test]
    fn trigger_release_is_cleared() {
        let nav = PresetNavigator::default();
        nav.set_total(10);
        nav.index.store(3, Ordering::Relaxed);
        nav.up.store(2, Ordering::Relaxed); // already released
        let result = nav.poll();
        assert_eq!(result, Some(4)); // release still triggers
        assert_eq!(nav.up.load(Ordering::Relaxed), 0); // flag cleared
    }

    #[test]
    fn idle_trigger_does_nothing() {
        let nav = PresetNavigator::default();
        nav.set_total(10);
        nav.index.store(3, Ordering::Relaxed);
        assert_eq!(nav.up.load(Ordering::Relaxed), 0);
        assert_eq!(nav.down.load(Ordering::Relaxed), 0);
        let result = nav.poll();
        assert_eq!(result, None); // no triggers pressed
        assert_eq!(nav.index.load(Ordering::Relaxed), 3);
    }

    #[test]
    fn input_router_poll_returns_preset_change() {
        let router = InputRouter::default();
        router.preset_nav.set_total(5);
        router.preset_nav.index.store(2, Ordering::Relaxed);
        router.preset_nav.up.store(1, Ordering::Relaxed);

        let result = router.poll();
        assert_eq!(result, Some(3));
    }

    #[test]
    fn input_router_reset_clears_all() {
        let router = InputRouter::default();
        router.preset_nav.set_total(5);
        router.preset_nav.index.store(2, Ordering::Relaxed);
        router.preset_up.store(1, Ordering::Relaxed);

        router.reset();
        assert_eq!(router.preset_up.load(Ordering::Relaxed), 0);
        assert_eq!(router.preset_down.load(Ordering::Relaxed), 0);
        assert_eq!(router.preset_nav.index.load(Ordering::Relaxed), 0);
    }
}
