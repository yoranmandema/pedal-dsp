// Unit tests for the grid geometry (docs/design/ui-grid-port.md §2–§4).
//
//   node --experimental-strip-types --test src/grid/geometry.test.ts

import { test } from "node:test";
import assert from "node:assert/strict";
import type { Block, Channel, Routing } from "../protocol.ts";
import {
  BLOCK_H,
  BLOCK_W,
  BUS_X,
  CANVAS_H,
  CANVAS_W,
  COL_W,
  COLS,
  GRID_X0,
  HANDLE_DX,
  HEADER_W,
  IN_X,
  OUT_X,
  ROW_H,
  ROWS,
  blockPositions,
  blockRect,
  cablePath,
  cellAt,
  colX,
  isValidSplitTarget,
  placeRoutings,
  routingsToPrune,
  rowWireStart,
  rowY,
  splitAnchors,
  type Position,
} from "./geometry.ts";

const blk = (id: string, col: number): Block => ({ id, type: "util.gain", name: id, bypass: false, params: {}, col });
const chan = (id: string, sources: string[], blocks: Block[]): Channel => ({
  id,
  name: id,
  volume: 0,
  muted: false,
  sources,
  blocks,
});
const route = (id: string, sc: string, sb: string, dc: string, db: string, enabled = true): Routing => ({
  id,
  source: { channel: sc, block: sb },
  dest: { channel: dc, block: db },
  enabled,
  gain: 1,
});
const pos = (row: number, col: number): Position => ({ row, col });

test("constants match the spec", () => {
  assert.deepEqual(
    [ROWS, COLS, ROW_H, HEADER_W, GRID_X0, COL_W, BLOCK_W, BLOCK_H, IN_X, BUS_X, OUT_X, CANVAS_W, CANVAS_H, HANDLE_DX],
    [4, 8, 112, 116, 160, 116, 92, 60, 138, 1110, 1144, 1150, 448, 8],
  );
});

test("colX / rowY", () => {
  assert.equal(colX(0), 218);
  assert.equal(colX(7), 160 + 7 * 116 + 58);
  assert.equal(rowY(0), 56);
  assert.equal(rowY(3), 392);
});

test("blockRect is 92×60 centred on the cell", () => {
  assert.deepEqual(blockRect(0, 0), { x: 172, y: 26, w: 92, h: 60 });
  assert.deepEqual(blockRect(3, 2), { x: colX(2) - 46, y: 392 - 30, w: 92, h: 60 });
});

test("cablePath: k = half the span", () => {
  assert.equal(cablePath(272, 56, 636, 168), "M272 56 C454 56, 454 168, 636 168");
});

test("cablePath: k = 30 for short spans", () => {
  assert.equal(cablePath(100, 10, 120, 50), "M100 10 C130 10, 90 50, 120 50");
  // Backwards drag preview (pointer left of the anchor) also uses 30.
  assert.equal(cablePath(300, 0, 200, 0), "M300 0 C330 0, 170 0, 200 0");
});

test("splitAnchors: source handle to the target's left edge", () => {
  assert.deepEqual(splitAnchors(pos(0, 0), pos(1, 4)), {
    x1: 218 + 46 + 8,
    y1: 56,
    x2: colX(4) - 46,
    y2: 168,
  });
  const a = splitAnchors(pos(0, 0), pos(1, 4));
  assert.equal(cablePath(a.x1, a.y1, a.x2, a.y2), "M272 56 C454 56, 454 168, 636 168");
});

test("cellAt: hits inside a cell box, edges included", () => {
  assert.deepEqual(cellAt(colX(0), rowY(0)), pos(0, 0));
  assert.deepEqual(cellAt(colX(5), rowY(2)), pos(2, 5));
  assert.deepEqual(cellAt(172, 26), pos(0, 0)); // top-left corner
  assert.deepEqual(cellAt(264, 86), pos(0, 0)); // bottom-right corner
  assert.deepEqual(cellAt(colX(7) + 40, rowY(3) + 25), pos(3, 7));
});

test("cellAt: gaps between cells and outside the grid are null", () => {
  assert.equal(cellAt(268, rowY(0)), null); // horizontal gap between col 0 and col 1
  assert.equal(cellAt(colX(1), 100), null); // vertical gap between row 0 and row 1
  assert.equal(cellAt(171, rowY(0)), null); // just left of col 0's box
  assert.equal(cellAt(IN_X, rowY(0)), null); // header / input node
  assert.equal(cellAt(BUS_X, rowY(0)), null); // right of the grid
  assert.equal(cellAt(colX(0), -1), null);
  assert.equal(cellAt(colX(0), CANVAS_H + 10), null);
});

test("rowWireStart: IN wins", () => {
  const chs = [chan("ch1", ["<in>"], [blk("a", 2)])];
  assert.equal(rowWireStart(0, chs, []), IN_X);
});

test("rowWireStart: an enabled split into the row", () => {
  const chs = [chan("ch1", ["<in>"], [blk("a", 3)]), chan("ch2", [], [blk("b", 4), blk("c", 5)])];
  assert.equal(rowWireStart(1, chs, [route("r1", "ch1", "a", "ch2", "b")]), colX(4) - 46);
});

test("rowWireStart: a disabled split is ignored", () => {
  const chs = [chan("ch1", ["<in>"], [blk("a", 3)]), chan("ch2", [], [blk("b", 4)])];
  assert.equal(rowWireStart(1, chs, [route("r1", "ch1", "a", "ch2", "b", false)]), null);
});

test("rowWireStart: no input and no split → null", () => {
  const chs = [chan("ch1", ["<in>"], [blk("a", 0)]), chan("ch2", [], [blk("b", 4)])];
  assert.equal(rowWireStart(1, chs, []), null);
  assert.equal(rowWireStart(3, chs, []), null); // no such row
  // A split *out of* the row does not light it.
  assert.equal(rowWireStart(1, chs, [route("r1", "ch2", "b", "ch1", "a")]), null);
});

test("rowWireStart: left-most of two splits", () => {
  const chs = [
    chan("ch1", ["<in>"], [blk("a", 0), blk("a2", 1)]),
    chan("ch2", [], [blk("b", 6), blk("c", 3)]),
  ];
  const rs = [route("r1", "ch1", "a", "ch2", "b"), route("r2", "ch1", "a2", "ch2", "c")];
  assert.equal(rowWireStart(1, chs, rs), colX(3) - 46);
});

test("isValidSplitTarget", () => {
  const existing = [{ source: pos(0, 1), dest: pos(1, 4) }];
  assert.equal(isValidSplitTarget(pos(0, 1), pos(0, 5), existing), false, "same row");
  assert.equal(isValidSplitTarget(pos(0, 3), pos(1, 2), existing), false, "earlier col");
  assert.equal(isValidSplitTarget(pos(0, 3), pos(2, 3), existing), false, "equal col");
  assert.equal(isValidSplitTarget(pos(0, 1), pos(1, 4), existing), false, "duplicate");
  assert.equal(isValidSplitTarget(pos(0, 1), pos(1, 5), existing), true, "valid");
  assert.equal(isValidSplitTarget(pos(2, 1), pos(1, 4), existing), true, "valid, other source");
});

test("blockPositions + placeRoutings resolve endpoints by block id", () => {
  const chs = [chan("ch1", ["<in>"], [blk("a", 3)]), chan("ch2", [], [blk("b", 4)])];
  const p = blockPositions(chs);
  assert.deepEqual(p.get("b"), pos(1, 4));
  assert.deepEqual(placeRoutings([route("r1", "ch1", "a", "ch2", "b"), route("r2", "ch1", "x", "ch2", "b")], p), [
    { source: pos(0, 3), dest: pos(1, 4) },
  ]);
});

test("routingsToPrune", () => {
  const rs = [
    route("keep", "ch1", "a", "ch2", "b"),
    route("same-row", "ch1", "c", "ch2", "d"),
    route("equal-col", "ch1", "e", "ch3", "f"),
    route("earlier", "ch1", "g", "ch4", "h"),
    route("unknown", "ch1", "zz", "ch2", "b"),
  ];
  const positions = {
    a: pos(0, 1),
    b: pos(1, 4),
    c: pos(0, 2),
    d: pos(0, 5), // moved into ch1's row
    e: pos(0, 3),
    f: pos(2, 3),
    g: pos(0, 6),
    h: pos(3, 2),
  };
  assert.deepEqual(routingsToPrune(rs, positions), ["same-row", "equal-col", "earlier"]);
  // A Map works too.
  assert.deepEqual(routingsToPrune(rs, new Map(Object.entries(positions))), ["same-row", "equal-col", "earlier"]);
  assert.deepEqual(routingsToPrune([], positions), []);
});
