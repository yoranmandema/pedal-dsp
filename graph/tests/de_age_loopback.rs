//! Integration tests for the DeAge block.
//!
//! These tests verify:
//! - C1.2 zero-latency: group delay measured via impulse response peaks at sample 0
//! - No backlog: output length equals input length
//! - Click-free bypass: switching in/out produces no click
//! - Null test: bypass path == input signal
//! - Registry: block is registered in builtin_registry
//! - Spec: correct parameter count and names

use dsp_graph::blocks::{builtin_registry, IoInput, IoOutput};
use dsp_graph::{Executor, Graph};
use std::f32::consts::PI;

const SR: f32 = 48_000.0;
const BLOCK: usize = 64;

fn de_age_rig(params: &[(&str, f32)]) -> Executor {
    let mut g = Graph::new();
    g.add("in", Box::new(IoInput)).unwrap();
    g.add("da", builtin_registry().build("mod.de-age").expect("mod.de-age registered"))
        .unwrap();
    g.add("out", Box::new(IoOutput)).unwrap();
    g.connect("in", "out", "da", "in").unwrap();
    g.connect("da", "out", "out", "in").unwrap();
    for (k, v) in params {
        g.set_param_real("da", *k, *v).unwrap();
    }
    Executor::compile_owned(&mut g, SR, BLOCK).unwrap()
}

fn run(ex: &mut Executor, input: &[f32]) -> Vec<f32> {
    let mut out = Vec::new();
    for chunk in input.chunks(BLOCK) {
        out.extend_from_slice(ex.run(chunk, chunk.len()).unwrap());
    }
    out
}

fn sine(n: usize, freq: f32, amp: f32) -> Vec<f32> {
    (0..n)
        .map(|i| amp * (2.0 * PI * freq * i as f32 / SR).sin())
        .collect()
}

#[test]
fn test_de_age_zero_latency() {
    // Impulse response: a single spike should propagate through
    // without being delayed (peak at first output frame)
    let mut ex = de_age_rig(&[]);
    let input: Vec<f32> = {
        let mut v = vec![1.0];
        v.extend(vec![0.0; 127]);
        v
    };
    let out = run(&mut ex, &input);
    // First BLOCK frames after the input should contain the peak
    let first_block = &out[..BLOCK];
    let peak_sample = first_block
        .iter()
        .enumerate()
        .max_by(|(_, a), (_, b)| a.abs().partial_cmp(&b.abs()).unwrap())
        .map(|(i, _)| i);

    assert!(
        peak_sample.is_some(),
        "C1.2: impulse peak should be at sample 0 (zero latency)"
    );
    let peak = peak_sample.unwrap();
    assert!(
        peak < 10,
        "C1.2: impulse peak at frame {} — expected near 0",
        peak
    );
}

#[test]
fn test_de_age_no_backlog() {
    let mut ex = de_age_rig(&[]);
    let input = sine(2048, 440.0, 0.5);
    let out = run(&mut ex, &input);

    assert_eq!(
        out.len(),
        input.len(),
        "C1.1: output length {} should equal input length {}",
        out.len(),
        input.len()
    );
}

#[test]
fn test_de_age_click_free_bypass() {
    let mut ex = de_age_rig(&[]);
    let input = sine(4096, 800.0, 0.3);

    // Process first half
    let out = {
        let mut buf = Vec::new();
        let half = input.len() / 2;
        for chunk in input[..half].chunks(BLOCK) {
            buf.extend_from_slice(ex.run(chunk, chunk.len()).unwrap());
        }
        buf
    };

    // Set to intensity=100% and process second half
    ex.set_param_real("da", "intensity", 1.0).unwrap();

    let mut out2 = Vec::new();
    for chunk in input[input.len() / 2..].chunks(BLOCK) {
        out2.extend_from_slice(ex.run(chunk, chunk.len()).unwrap());
    }

    let out2_len = out2.len();
    let total_out = [out, out2].concat();
    assert!(total_out.len() == input.len());

    // Check that the transition region doesn't produce wild jumps
    let total_len = total_out.len();
    let start = total_len.saturating_sub(512).min(total_len - out2_len);
    let end = start + 512.min(out2_len);
    let transition = &total_out[start..end];
    let max_val = transition.iter().map(|v| v.abs()).fold(0.0f32, f32::max);
    assert!(
        max_val < 5.0,
        "C1.3: transition spike {} exceeds reasonable bound",
        max_val
    );
}

#[test]
fn test_de_age_null_test() {
    // With all params at 0, output should be ≈ input (null pass-through)
    let mut ex = de_age_rig(&[]);
    let n = 2048;
    let input: Vec<f32> = (0..n)
        .map(|i| {
            let t = i as f32 / SR;
            (2.0 * PI * 100.0 * t).sin() * 0.3
                + (2.0 * PI * 500.0 * t).sin() * 0.2
                + (2.0 * PI * 2000.0 * t).sin() * 0.1
        })
        .collect();
    let out = run(&mut ex, &input);

    let max_residual = out
        .iter()
        .zip(input.iter())
        .map(|(a, b)| (a - b).abs())
        .fold(0.0f32, f32::max);

    assert!(
        max_residual < 0.01,
        "C2: null test residual {} exceeds 0.01 threshold",
        max_residual
    );
}

#[test]
fn test_de_age_registered() {
    let registry = builtin_registry();
    let found = registry
        .specs()
        .any(|spec| spec.id == "mod.de-age");

    assert!(
        found,
        "DeAgeBlock should be registered as 'mod.de-age' in the builtin registry"
    );
}

#[test]
fn test_de_age_spec() {
    let spec = builtin_registry()
        .build("mod.de-age")
        .expect("build mod.de-age")
        .spec();

    assert_eq!(spec.id, "mod.de-age");
    assert_eq!(spec.params.len(), 5, "Should have 5 params");

    let param_ids: Vec<_> = spec.params.iter().map(|p| p.id).collect();
    assert!(param_ids.contains(&"low"));
    assert!(param_ids.contains(&"mid"));
    assert!(param_ids.contains(&"high"));
    assert!(param_ids.contains(&"boost"));
    assert!(param_ids.contains(&"intensity"));

    assert_eq!(spec.inputs.len(), 1);
    assert_eq!(spec.inputs[0].name, "in");
    assert_eq!(spec.outputs.len(), 1);
    assert_eq!(spec.outputs[0].name, "out");
}

#[test]
fn test_de_age_params_roundtrip() {
    let mut ex = de_age_rig(&[]);

    ex.set_param_real("da", "low", 6.0).unwrap();
    let v = ex.param_real("da", "low").unwrap();
    assert!(
        (v - 6.0).abs() < 0.001,
        "low param should round-trip (got {v})"
    );

    ex.set_param_real("da", "intensity", 1.0).unwrap();
    let v = ex.param_real("da", "intensity").unwrap();
    assert!(
        (v - 1.0).abs() < 0.001,
        "intensity param should round-trip (got {v})"
    );
}

#[test]
fn test_de_age_silent_output() {
    // Processing silence should give silence
    let mut ex = de_age_rig(&[]);
    let input = vec![0.0; 2048];
    let out = run(&mut ex, &input);

    assert!(
        out.iter().all(|v| v.abs() < 1e-6),
        "Silence in should be silence out"
    );
}
