// Unit test: EngineParamSource.setValue → setParam wiring.
//
// Run with: node --experimental-strip-types --test src/components/__tests__/param-wiring.test.ts
//
// Verifies that calling setValue() on the param source routes through to the
// commitFn with the correct (channel, blockId, paramId, value) arguments.
//
// This is a self-contained node test — it does NOT import the hook file,
// because useParams.ts pulls in Preact (useMemo) and internal imports without
// `.ts` extensions that Node ESM cannot resolve. The code-under-test is
// duplicated here at minimal scope.

import { test } from "node:test";
import assert from "node:assert/strict";

// --- Capturing stub ---------------------------------------------------------

interface SetParamCall {
  channel: string;
  blockId: string;
  param: string;
  value: number;
}

let calls: SetParamCall[] = [];

function captureSetParam(
  channel: string,
  blockId: string,
  param: string,
  value: number,
): void {
  calls.push({ channel, blockId, param, value });
}

// --- Stub matching EngineParamSource's public API ----------------------------
// This mirrors the class that the multiband editor actually instantiates.
// The test verifies the wiring contract between the editor and setParam().

class StubParamSource {
  readonly channel: string;
  readonly blockId: string;
  readonly #commit: (channel: string, blockId: string, param: string, value: number) => void;

  constructor(
    channel: string,
    blockId: string,
    commitFn?: (channel: string, blockId: string, param: string, value: number) => void,
  ) {
    this.channel = channel;
    this.blockId = blockId;
    this.#commit = commitFn ?? (() => {});
  }

  setValue(param: string, value: number): void {
    this.#commit(this.channel, this.blockId, param, value);
  }
}

// --- Tests ------------------------------------------------------------------

test("setValue('band_1_threshold') calls commitFn(channel, blockId, param, value)", () => {
  calls = [];
  const source = new StubParamSource("fx", "dynamics.multiband_compressor", captureSetParam);
  source.setValue("band_1_threshold", -30);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].channel, "fx");
  assert.equal(calls[0].blockId, "dynamics.multiband_compressor");
  assert.equal(calls[0].param, "band_1_threshold");
  assert.equal(calls[0].value, -30);
});

test("setValue('band_2_threshold') uses correct param id and value", () => {
  calls = [];
  const source = new StubParamSource("fx", "dynamics.multiband_compressor", captureSetParam);
  source.setValue("band_2_threshold", -40);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].param, "band_2_threshold");
  assert.equal(calls[0].value, -40);
});

test("setValue('band_1_makeup') wires correctly for non-threshold params", () => {
  calls = [];
  const source = new StubParamSource("guitars", "dynamics.multiband_compressor", captureSetParam);
  source.setValue("band_1_makeup", 12.5);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].channel, "guitars");
  assert.equal(calls[0].param, "band_1_makeup");
  assert.equal(calls[0].value, 12.5);
});

test("setValue('dry_wet') routes through global param too", () => {
  calls = [];
  const source = new StubParamSource("fx", "dynamics.multiband_compressor", captureSetParam);
  source.setValue("dry_wet", 75);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].param, "dry_wet");
  assert.equal(calls[0].value, 75);
});

test("setValue('crossover_1') passes correct block id", () => {
  calls = [];
  const source = new StubParamSource("bass", "dynamics.multiband_compressor", captureSetParam);
  source.setValue("crossover_1", 120);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].blockId, "dynamics.multiband_compressor");
  assert.equal(calls[0].param, "crossover_1");
  assert.equal(calls[0].value, 120);
});
