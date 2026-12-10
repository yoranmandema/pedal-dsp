//! Gain staging: measure the pedal input for five seconds, recommend a gain,
//! and save/load/delete profiles. Protocol commands are listed in
//! `docs/IPC-PROTOCOL.md` (`startMeasure`, `stopMeasure`, `saveProfile`,
//! `loadProfile`, `deleteProfile`, `listProfiles`) and the events
//! `gainStagingLevel` and `gainStagingComplete`.
//!
//! The level source is the engine's input peak meter (`Meters::in_peak`),
//! read and reset every 50 ms. Each reading is one peak-per-tick in dBFS, so
//! the "average" is the mean of those tick peaks, not an RMS value.

use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};

use dsp_graph::{recommend_gain_db, GainProfile, InstrumentType, MeasureState};

use crate::server::{broadcast, set_param, snapshot, Shared};
use crate::store::Store;

/// Length of a measurement window.
pub const MEASURE_WINDOW: Duration = Duration::from_secs(5);
/// Level sampling interval (20 Hz).
const TICK: Duration = Duration::from_millis(50);
/// Floor for silent input, dBFS.
const SILENCE_DB: f64 = -120.0;
/// Target used when nothing else specifies one.
const FALLBACK_TARGET_DB: f32 = -18.0;
/// The block type id of the gain staging block in the graph registry.
const BLOCK_TYPE: &str = "input.gain_staging";

/// The outcome of a finished measurement.
#[derive(Clone, Debug, PartialEq)]
pub struct MeasureResult {
    pub channel: String,
    pub target_level_dbfs: f32,
    pub avg_dbfs: f64,
    pub peak_dbfs: f64,
    pub recommended_gain_db: f64,
}

impl MeasureResult {
    fn to_json(&self) -> Value {
        json!({
            "channel": self.channel,
            "targetLevelDbfs": self.target_level_dbfs,
            "avgDbfs": self.avg_dbfs,
            "peakDbfs": self.peak_dbfs,
            "recommendedGainDb": self.recommended_gain_db,
        })
    }
}

/// Route a gain-staging command. `None` means "not a gain-staging command".
pub fn dispatch(sh: &Arc<Shared>, cmd: &str, args: &Value) -> Option<Result<Value, String>> {
    Some(match cmd {
        "startMeasure" => start_measure(sh, args),
        "stopMeasure" => stop_measure(sh),
        "saveProfile" => save_profile(sh, args),
        "loadProfile" => load_profile(sh, args),
        "deleteProfile" => delete_profile(sh, args),
        "listProfiles" => Ok(json!({ "profiles": sh.store.lock().unwrap().gain_profiles })),
        _ => return None,
    })
}

fn start_measure(sh: &Arc<Shared>, args: &Value) -> Result<Value, String> {
    let channel = arg_str(args, "channel")?;
    let explicit = args.get("targetLevelDbfs").and_then(|v| v.as_f64()).map(|v| v as f32);
    let instrument = match args.get("instrument") {
        Some(v) => Some(serde_json::from_value::<InstrumentType>(v.clone()).map_err(|e| format!("bad instrument: {e}"))?),
        None => None,
    };
    let block_target = block_param(sh, &channel, "target_level_dbfs");
    let target = resolve_target(explicit, instrument, block_target);

    let started_at = now_secs();
    {
        let rig = sh.rig.lock().unwrap();
        if rig.channel(&channel).is_none() {
            return Err(format!("no such channel: {channel}"));
        }
    }
    sh.store.lock().unwrap().measure_state = Some(MeasureState {
        channel: channel.clone(),
        target_level_dbfs: target,
        started_at,
        samples: Vec::new(),
        peak_dbfs: SILENCE_DB,
    });

    let sh2 = sh.clone();
    tokio::spawn(async move { run_sampler(sh2, started_at).await });
    Ok(json!({ "channel": channel, "targetLevelDbfs": target, "windowSeconds": MEASURE_WINDOW.as_secs() }))
}

/// Sample the input peak every tick until the window closes or the
/// measurement is stopped / replaced.
async fn run_sampler(sh: Arc<Shared>, started_at: f64) {
    let t0 = Instant::now();
    let mut tick = tokio::time::interval(TICK);
    loop {
        tick.tick().await;
        let elapsed = t0.elapsed();
        let lin = f32::from_bits(sh.handle.meters.in_peak.swap(0f32.to_bits(), Ordering::Relaxed));
        let level = lin_to_db(lin);
        let (channel, peak) = {
            let mut store = sh.store.lock().unwrap();
            let Some(m) = store.measure_state.as_mut() else { return };
            if m.started_at != started_at {
                return;
            }
            m.samples.push((elapsed.as_secs_f64(), level));
            m.peak_dbfs = m.peak_dbfs.max(level);
            (m.channel.clone(), m.peak_dbfs)
        };
        let text = json!({
            "type": "event", "event": "gainStagingLevel",
            "payload": { "channel": channel, "levelDbfs": level, "peakDbfs": peak },
        })
        .to_string();
        broadcast(&sh, text, None);
        if elapsed >= MEASURE_WINDOW {
            finish(&sh, Some(started_at));
            return;
        }
    }
}

fn stop_measure(sh: &Arc<Shared>) -> Result<Value, String> {
    let res = finish(sh, None).ok_or("no measurement running")?;
    Ok(res.to_json())
}

/// Close the running measurement (if it is `only_if`, when given), store its
/// result as `last_measure`, and broadcast `gainStagingComplete`.
fn finish(sh: &Shared, only_if: Option<f64>) -> Option<MeasureResult> {
    let res = {
        let mut store = sh.store.lock().unwrap();
        finish_in(&mut store, only_if)?
    };
    let text = json!({ "type": "event", "event": "gainStagingComplete", "payload": res.to_json() }).to_string();
    broadcast(sh, text, None);
    Some(res)
}

fn save_profile(sh: &Arc<Shared>, args: &Value) -> Result<Value, String> {
    let name = arg_str(args, "name")?;
    let notes = args.get("notes").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let instrument = match args.get("instrument") {
        Some(v) => serde_json::from_value(v.clone()).map_err(|e| format!("bad instrument: {e}"))?,
        None => InstrumentType::None,
    };
    let mut store = sh.store.lock().unwrap();
    let profile = save_profile_in(&mut store, name, notes, instrument)?;
    Ok(serde_json::to_value(profile).map_err(|e| e.to_string())?)
}

fn load_profile(sh: &Arc<Shared>, args: &Value) -> Result<Value, String> {
    let id = arg_str(args, "profileId")?;
    let channel = arg_str(args, "channel")?;
    let profile = find_profile(&sh.store.lock().unwrap(), &id)?;
    let block = {
        let rig = sh.rig.lock().unwrap();
        let ch = rig.channel(&channel).ok_or_else(|| format!("no such channel: {channel}"))?;
        ch.blocks
            .iter()
            .find(|b| b.block == BLOCK_TYPE)
            .map(|b| b.id.clone())
            .ok_or_else(|| format!("channel {channel} has no gain staging block"))?
    };
    for (param, value) in profile_params(&profile) {
        set_param(sh, &channel, &block, param, value)?;
    }
    sh.rev.fetch_add(1, Ordering::Release);
    Ok(snapshot(sh))
}

fn delete_profile(sh: &Arc<Shared>, args: &Value) -> Result<Value, String> {
    let id = arg_str(args, "profileId")?;
    let mut store = sh.store.lock().unwrap();
    delete_profile_in(&mut store, &id)?;
    Ok(json!({ "deleted": id }))
}

// ---------------------------------------------------------------------------
// Pure logic (no engine handles; unit-tested below)
// ---------------------------------------------------------------------------

/// Pick the measurement target: explicit value, then the instrument's default,
/// then the channel's gain staging block target, then -18 dBFS.
pub fn resolve_target(explicit: Option<f32>, instrument: Option<InstrumentType>, block_target: Option<f32>) -> f32 {
    explicit
        .or(instrument.map(|i| i.default_target()))
        .or(block_target)
        .unwrap_or(FALLBACK_TARGET_DB)
}

/// Close the measurement in `store`. With `only_if`, only when it is the
/// measurement that started at that time.
pub fn finish_in(store: &mut Store, only_if: Option<f64>) -> Option<MeasureResult> {
    if let Some(sa) = only_if {
        if store.measure_state.as_ref().map(|m| m.started_at) != Some(sa) {
            return None;
        }
    }
    let m = store.measure_state.take()?;
    let avg = if m.samples.is_empty() {
        SILENCE_DB
    } else {
        m.samples.iter().map(|(_, db)| db).sum::<f64>() / m.samples.len() as f64
    };
    // No signal at all (silence floor) means nothing was played: recommend
    // nothing rather than the full 60 dB the clamp would give.
    let recommended = if m.peak_dbfs <= SILENCE_DB {
        0.0
    } else {
        recommend_gain_db(m.peak_dbfs as f32, m.target_level_dbfs) as f64
    };
    let res = MeasureResult {
        channel: m.channel,
        target_level_dbfs: m.target_level_dbfs,
        avg_dbfs: avg,
        peak_dbfs: m.peak_dbfs,
        recommended_gain_db: recommended,
    };
    store.last_measure = Some(res.clone());
    Some(res)
}

/// Create a profile from the last completed measurement and append it.
pub fn save_profile_in(store: &mut Store, name: String, notes: String, instrument: InstrumentType) -> Result<GainProfile, String> {
    if name.trim().is_empty() {
        return Err("profile name is empty".into());
    }
    let last = store.last_measure.clone().ok_or("no measurement yet: run startMeasure and stopMeasure first")?;
    let profile = GainProfile::new(
        name,
        notes,
        instrument,
        last.target_level_dbfs,
        last.recommended_gain_db as f32,
        String::new(),
        last.avg_dbfs as f32,
        last.peak_dbfs as f32,
        last.recommended_gain_db as f32,
    );
    store.gain_profiles.push(profile.clone());
    Ok(profile)
}

pub fn find_profile(store: &Store, id: &str) -> Result<GainProfile, String> {
    let uuid = parse_id(id)?;
    store
        .gain_profiles
        .iter()
        .find(|p| p.id == uuid)
        .cloned()
        .ok_or_else(|| format!("no such profile: {id}"))
}

pub fn delete_profile_in(store: &mut Store, id: &str) -> Result<(), String> {
    let uuid = parse_id(id)?;
    let before = store.gain_profiles.len();
    store.gain_profiles.retain(|p| p.id != uuid);
    if store.gain_profiles.len() == before {
        return Err(format!("no such profile: {id}"));
    }
    Ok(())
}

/// The block params a profile sets, as `(param id, value)`. The instrument is
/// sent as its index into `InstrumentType::ALL`, which is how the choice param
/// is stored.
pub fn profile_params(p: &GainProfile) -> [(&'static str, f32); 3] {
    let idx = InstrumentType::ALL.iter().position(|i| *i == p.instrument).unwrap_or(0);
    [
        ("instrument", idx as f32),
        ("target_level_dbfs", p.target_level_dbfs),
        ("calibrated_gain_db", p.calibrated_gain_db),
    ]
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

fn arg_str(args: &Value, key: &str) -> Result<String, String> {
    args.get(key).and_then(|v| v.as_str()).map(|s| s.to_string()).ok_or_else(|| format!("missing arg: {key}"))
}

fn parse_id(id: &str) -> Result<uuid::Uuid, String> {
    uuid::Uuid::parse_str(id).map_err(|_| format!("bad profile id: {id}"))
}

fn block_param(sh: &Shared, channel: &str, param: &str) -> Option<f32> {
    let rig = sh.rig.lock().unwrap();
    let ch = rig.channel(channel)?;
    let b = ch.blocks.iter().find(|b| b.block == BLOCK_TYPE)?;
    b.params.get(param).copied()
}

fn lin_to_db(lin: f32) -> f64 {
    if lin <= 1e-6 {
        SILENCE_DB
    } else {
        (20.0 * (lin as f64).log10()).max(SILENCE_DB)
    }
}

fn now_secs() -> f64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs_f64()).unwrap_or(0.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn empty_store() -> Store {
        Store {
            dir: std::path::PathBuf::new(),
            presets: Vec::new(),
            error: None,
            gain_profiles: Vec::new(),
            measure_state: None,
            last_measure: None,
        }
    }

    fn running(store: &mut Store, target: f32, started_at: f64) {
        store.measure_state = Some(MeasureState {
            channel: "ch1".into(),
            target_level_dbfs: target,
            started_at,
            samples: vec![(0.0, -30.0), (0.05, -20.0)],
            peak_dbfs: -20.0,
        });
    }

    #[test]
    fn target_resolution_order() {
        assert_eq!(resolve_target(Some(-9.0), Some(InstrumentType::Bass), Some(-20.0)), -9.0);
        assert_eq!(resolve_target(None, Some(InstrumentType::Bass), Some(-20.0)), -15.0);
        assert_eq!(resolve_target(None, None, Some(-20.0)), -20.0);
        assert_eq!(resolve_target(None, None, None), -18.0);
    }

    #[test]
    fn stop_computes_recommendation_from_peak() {
        let mut s = empty_store();
        running(&mut s, -12.0, 1.0);
        let r = finish_in(&mut s, None).unwrap();
        assert_eq!(r.peak_dbfs, -20.0);
        assert!((r.recommended_gain_db - 8.0).abs() < 1e-9);
        assert!((r.avg_dbfs - -25.0).abs() < 1e-9);
        assert!(s.measure_state.is_none());
        assert_eq!(s.last_measure, Some(r));
    }

    #[test]
    fn no_signal_recommends_zero() {
        let mut s = empty_store();
        s.measure_state = Some(MeasureState {
            channel: "ch1".into(),
            target_level_dbfs: -12.0,
            started_at: 1.0,
            samples: vec![(0.0, SILENCE_DB)],
            peak_dbfs: SILENCE_DB,
        });
        assert_eq!(finish_in(&mut s, None).unwrap().recommended_gain_db, 0.0);
    }

    #[test]
    fn hot_signal_recommends_zero() {
        let mut s = empty_store();
        s.measure_state = Some(MeasureState {
            channel: "ch1".into(),
            target_level_dbfs: -12.0,
            started_at: 1.0,
            samples: vec![(0.0, -6.0)],
            peak_dbfs: -6.0,
        });
        assert_eq!(finish_in(&mut s, None).unwrap().recommended_gain_db, 0.0);
    }

    #[test]
    fn stale_sampler_cannot_finish_a_newer_measurement() {
        let mut s = empty_store();
        running(&mut s, -12.0, 2.0);
        assert!(finish_in(&mut s, Some(1.0)).is_none());
        assert!(s.measure_state.is_some());
        assert!(finish_in(&mut s, Some(2.0)).is_some());
    }

    #[test]
    fn save_list_delete_profile() {
        let mut s = empty_store();
        assert!(save_profile_in(&mut s, "x".into(), String::new(), InstrumentType::Bass).is_err());
        running(&mut s, -15.0, 1.0);
        finish_in(&mut s, None);
        let p = save_profile_in(&mut s, "Bass rig".into(), "notes".into(), InstrumentType::Bass).unwrap();
        assert_eq!(p.calibrated_gain_db, 5.0);
        assert_eq!(s.gain_profiles.len(), 1);

        let found = find_profile(&s, &p.id.to_string()).unwrap();
        assert_eq!(found.name, "Bass rig");

        // The list payload round-trips through JSON with the generated id.
        let json = serde_json::to_value(&s.gain_profiles).unwrap();
        let back: Vec<GainProfile> = serde_json::from_value(json).unwrap();
        assert_eq!(back[0].id, p.id);

        delete_profile_in(&mut s, &p.id.to_string()).unwrap();
        assert!(s.gain_profiles.is_empty());
        assert!(delete_profile_in(&mut s, &p.id.to_string()).is_err());
        assert!(find_profile(&s, "not-a-uuid").is_err());
    }

    #[test]
    fn profile_params_map_instrument_to_choice_index() {
        let mut s = empty_store();
        running(&mut s, -12.0, 1.0);
        finish_in(&mut s, None);
        let p = save_profile_in(&mut s, "Acoustic".into(), String::new(), InstrumentType::AcousticGuitar).unwrap();
        let params = profile_params(&p);
        assert_eq!(params[0], ("instrument", 3.0));
        assert_eq!(params[1].0, "target_level_dbfs");
        assert_eq!(params[2].0, "calibrated_gain_db");
    }

    #[test]
    fn silence_is_floored() {
        assert_eq!(lin_to_db(0.0), SILENCE_DB);
        assert!((lin_to_db(1.0)).abs() < 1e-9);
    }
}
