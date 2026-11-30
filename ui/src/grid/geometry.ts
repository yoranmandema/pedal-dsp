// Canvas geometry for the 4 × 8 rig grid (docs/design/ui-grid-port.md §2).
//
// Pure module: no DOM, no Preact, no state. Every grid component reads its
// coordinates from here; none may hard-code them. All values are CSS px in
// canvas-local coordinates.
//
// A "position" is `{row, col}`: `row` is the channel's index in
// `state.channels`, `col` is the block's `col` (0..7).

import type { Channel, Routing } from "../protocol.ts";

export const ROWS = 4;
export const COLS = 8;
/** Row pitch. */
export const ROW_H = 112;
/** Width of the channel header column, left of the grid. */
export const HEADER_W = 116;
/** Left edge of column 0. */
export const GRID_X0 = 160;
/** Column pitch. */
export const COL_W = 116;
/** Block / empty-cell box. */
export const BLOCK_W = 92;
export const BLOCK_H = 60;
/** x of the row input node. */
export const IN_X = 138;
/** x of the row output node and the vertical output bus. */
export const BUS_X = 1110;
/** End of the master-out stub (the arrowhead tip is at 1148). */
export const OUT_X = 1144;
export const CANVAS_W = 1150;
export const CANVAS_H = ROWS * ROW_H; // 448
/** The split source anchor sits this far right of the block's right edge. */
export const HANDLE_DX = 8;

export interface Position {
  row: number;
  col: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A routing resolved to grid positions. */
export interface PlacedRouting {
  source: Position;
  dest: Position;
}

/** Centre x of column `col`. */
export const colX = (col: number): number => GRID_X0 + col * COL_W + COL_W / 2;

/** Centre y of row `row`. */
export const rowY = (row: number): number => row * ROW_H + ROW_H / 2;

/** The 92×60 block box centred on the cell. */
export function blockRect(row: number, col: number): Rect {
  return { x: colX(col) - BLOCK_W / 2, y: rowY(row) - BLOCK_H / 2, w: BLOCK_W, h: BLOCK_H };
}

/**
 * The cell whose 92×60 box contains (`x`, `y`), or null — outside the grid or
 * in the gap between two boxes. Edges count as inside.
 */
export function cellAt(x: number, y: number): Position | null {
  const col = Math.floor((x - GRID_X0) / COL_W);
  const row = Math.floor(y / ROW_H);
  if (col < 0 || col >= COLS || row < 0 || row >= ROWS) return null;
  const r = blockRect(row, col);
  if (x < r.x || x > r.x + r.w || y < r.y || y > r.y + r.h) return null;
  return { row, col };
}

/** Cable endpoints for a split: source handle → left edge of the target block. */
export function splitAnchors(
  src: Position,
  dst: Position,
): { x1: number; y1: number; x2: number; y2: number } {
  return {
    x1: colX(src.col) + BLOCK_W / 2 + HANDLE_DX,
    y1: rowY(src.row),
    x2: colX(dst.col) - BLOCK_W / 2,
    y2: rowY(dst.row),
  };
}

/** The cable's cubic: `k = max(30, (x2 − x1) / 2)`, horizontal tangents. */
export function cablePath(x1: number, y1: number, x2: number, y2: number): string {
  const k = Math.max(30, (x2 - x1) * 0.5);
  return `M${x1} ${y1} C${x1 + k} ${y1}, ${x2 - k} ${y2}, ${x2} ${y2}`;
}

/** Block id → position, over every channel. Block ids are unique rig-wide. */
export function blockPositions(channels: readonly Channel[]): Map<string, Position> {
  const out = new Map<string, Position>();
  channels.forEach((ch, row) => {
    for (const b of ch.blocks) out.set(b.id, { row, col: b.col });
  });
  return out;
}

type Positions = ReadonlyMap<string, Position> | Readonly<Record<string, Position>>;

function lookup(positions: Positions, id: string): Position | undefined {
  return positions instanceof Map
    ? positions.get(id)
    : (positions as Readonly<Record<string, Position>>)[id];
}

/** Resolve routings to positions; routings with an unknown endpoint are dropped. */
export function placeRoutings(routings: readonly Routing[], positions: Positions): PlacedRouting[] {
  const out: PlacedRouting[] = [];
  for (const r of routings) {
    const source = lookup(positions, r.source.block);
    const dest = lookup(positions, r.dest.block);
    if (source && dest) out.push({ source, dest });
  }
  return out;
}

/**
 * Where row `rowIndex`'s live wire starts (§3.2): `IN_X` when the channel is
 * fed from the main input; else the left edge of the left-most block in the row
 * that is the dest of an *enabled* routing; else null (no signal in this row).
 */
export function rowWireStart(
  rowIndex: number,
  channels: readonly Channel[],
  routings: readonly Routing[],
): number | null {
  const ch = channels[rowIndex];
  if (!ch) return null;
  if (ch.sources.includes("<in>")) return IN_X;
  let best: number | null = null;
  for (const r of routings) {
    if (!r.enabled || r.dest.channel !== ch.id) continue;
    const b = ch.blocks.find((x) => x.id === r.dest.block);
    if (b && (best === null || b.col < best)) best = b.col;
  }
  return best === null ? null : colX(best) - BLOCK_W / 2;
}

/** A split may go to a different row, a later column, and must not exist yet. */
export function isValidSplitTarget(
  src: Position,
  dst: Position,
  routings: readonly PlacedRouting[],
): boolean {
  if (dst.row === src.row || dst.col <= src.col) return false;
  return !routings.some(
    (r) =>
      r.source.row === src.row &&
      r.source.col === src.col &&
      r.dest.row === dst.row &&
      r.dest.col === dst.col,
  );
}

/**
 * Ids of the routings a move invalidates (§4 prune rule, mirrors the engine):
 * both ends in the same row, or `dest.col <= source.col`. `positions` maps block
 * id → its position *after* the move; routings with an unknown endpoint are
 * left alone (the engine drops those with the block).
 */
export function routingsToPrune(routings: readonly Routing[], positions: Positions): string[] {
  const out: string[] = [];
  for (const r of routings) {
    const s = lookup(positions, r.source.block);
    const d = lookup(positions, r.dest.block);
    if (!s || !d) continue;
    if (s.row === d.row || d.col <= s.col) out.push(r.id);
  }
  return out;
}
