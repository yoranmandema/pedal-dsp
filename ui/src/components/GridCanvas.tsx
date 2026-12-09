// The centre of the app: the fixed 4 × 8 rig grid (docs/design/ui-grid-port.md
// §2–§4). Rows are channels, cells hold at most one block, audio runs left to
// right along a row and every row ends on the output bus.
//
// Layering, bottom to top: dotted scroll container → one SVG with the guides,
// row wires, bus and (static) split cables → channel headers, empty cells and
// blocks (HTML). Every coordinate comes from `grid/geometry.ts`.
//
// Gestures:
//   I1  tray → empty cell: HTML5 drag (`BLOCK_MIME`) on a mouse, the rack
//       long-press router (`touch.ts`) on touch. → `addBlock` with `col`.
//   I2  block → empty cell (any row): HTML5 drag (`BLOCK_MOVE_MIME`) on a
//       mouse, `useTouchDrag` with a ghost on touch. → `placeBlock`.
//   I3–I5  click / Enter / Space selects, background click or Escape clears,
//       Delete / Backspace removes the selected block.
// Only empty cells are drop targets; a block is never a drop target here (the
// split gesture onto blocks is the cable card's, t_0fe28a1e).

import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { JSX } from "preact";
import type { Block, Channel } from "../protocol";
import {
  BLOCK_H,
  BLOCK_W,
  BUS_X,
  CANVAS_H,
  CANVAS_W,
  COLS,
  COL_W,
  GRID_X0,
  HANDLE_DX,
  IN_X,
  OUT_X,
  ROWS,
  blockRect,
  cellAt,
  colX,
  rowWireStart,
  rowY,
  type Position,
} from "../grid/geometry";
import {
  BLOCK_MOVE_MIME,
  decodeBlockMove,
  decodeBlockPayload,
  isBlockDrag,
  isBlockMoveDrag,
  rejectDrop,
  type BlockPayload,
} from "../dnd";
import { registerTouchTarget, useTouchDrag, useTouchDropRouter } from "../touch";
import {
  addBlockAt,
  addBlockFor,
  meters,
  openBlockPicker,
  placeBlock,
  removeBlock,
  removeRouting,
  select,
  selectRouting,
  selected,
  selectedBlockType,
  state,
} from "../state";
import { catStyle } from "../theme";
import GridCables from "./GridCables";
import { BlockIcon, PlusIcon } from "./Icon";
import { ChannelHeader } from "./ChannelHeader";

const BG = "var(--color-bg)";
const WIRE = "var(--color-wire)";
const WIRE_DIM = "var(--color-wire-dim)";
const GUIDE = "var(--color-line)";
const MID_Y = CANVAS_H / 2;

/** Warn about a refused drop. One line, never a thrown error. */
function warnDrop(reason: string): void {
  console.warn(`[grid] ignoring drop: ${reason}`);
}

/** Read and validate a tray drop's payload; null (after a warning) if refused. */
function payloadFromDrop(dt: DataTransfer | null): BlockPayload | null {
  const registry = state.value?.registry ?? {};
  const payload = decodeBlockPayload(dt);
  const rejection = rejectDrop(payload, registry);
  if (rejection === "no-payload") warnDrop("no block payload on the data transfer");
  else if (rejection === "bad-type") warnDrop("payload has no block type id");
  else if (rejection === "unknown-type") warnDrop(`unknown block type "${payload?.type}"`);
  return rejection ? null : payload;
}

/** The block in cell (`row`, `col`), if any. */
function blockAt(row: number, col: number): Block | undefined {
  return state.value?.channels[row]?.blocks.find((b) => b.col === col);
}

/** Move a block into an empty cell, keeping it selected if it was. */
function moveTo(from: { channel: string; block: string }, cell: Position): void {
  const to = state.value?.channels[cell.row];
  if (!to) return;
  const wasSelected = selected.value?.block === from.block;
  void placeBlock(from.channel, from.block, to.id, cell.col).then(() => {
    if (!wasSelected) return;
    const now = state.value?.channels.find((c) => c.blocks.some((b) => b.id === from.block));
    if (now) select(now.id, from.block);
  });
}

/** Focus is in a text-entry control, where Delete/Backspace/Escape are its own. */
function inTextEntry(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  return !!el?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])');
}

const sameCell = (a: Position | null, b: Position | null) =>
  a === b || (!!a && !!b && a.row === b.row && a.col === b.col);

/** A touch block-move in flight: which block, and the finger for the ghost. */
interface MoveDrag {
  channel: string;
  block: string;
  x: number;
  y: number;
}

/** The guides, row wires, nodes, bus and the static split cables. */
function Wiring({ channels }: { channels: Channel[] }) {
  const s = state.value!;
  const routings = s.routings ?? [];

  return (
    <svg
      class="grid-wiring pointer-events-none absolute inset-0"
      width={CANVAS_W}
      height={CANVAS_H}
      aria-hidden="true"
    >
      {Array.from({ length: COLS + 1 }, (_, t) => (
        <line
          key={`g${t}`}
          class="grid-guide"
          x1={GRID_X0 + t * COL_W}
          x2={GRID_X0 + t * COL_W}
          y1={8}
          y2={CANVAS_H - 8}
          stroke={GUIDE}
          stroke-opacity={0.35}
          stroke-dasharray="2 6"
        />
      ))}

      {channels.slice(0, ROWS).map((ch, row) => {
        const y = rowY(row);
        const start = rowWireStart(row, channels, routings);
        const live = start !== null && !ch.muted;
        return (
          <g key={ch.id} class="grid-row" data-row={row}>
            <line class="row-base" x1={IN_X} x2={BUS_X} y1={y} y2={y} stroke={WIRE_DIM} stroke-width={2} />
            {start !== null && (
              <>
                <line
                  class="row-live"
                  data-row={row}
                  data-muted={ch.muted ? "true" : "false"}
                  x1={start}
                  x2={BUS_X}
                  y1={y}
                  y2={y}
                  stroke={WIRE}
                  stroke-opacity={ch.muted ? 0.3 : 0.9}
                  stroke-width={2}
                />
                {live && (
                  <line class="wire-flow" x1={start} x2={BUS_X} y1={y} y2={y} stroke={BG} stroke-width={2} />
                )}
              </>
            )}
            <circle
              class="row-in"
              data-row={row}
              data-on={ch.sources.includes("<in>") ? "true" : "false"}
              cx={IN_X}
              cy={y}
              r={5}
              fill={BG}
              stroke={ch.sources.includes("<in>") ? WIRE : WIRE_DIM}
              stroke-width={2}
            />
            <circle
              class="row-out"
              data-row={row}
              data-live={live ? "true" : "false"}
              cx={BUS_X}
              cy={y}
              r={5}
              fill={live ? WIRE : BG}
              stroke={live ? WIRE : WIRE_DIM}
              stroke-width={2}
            />
          </g>
        );
      })}

      <line class="grid-bus" x1={BUS_X} x2={BUS_X} y1={rowY(0)} y2={rowY(ROWS - 1)} stroke={WIRE_DIM} stroke-width={2} />
      <line class="grid-master" x1={BUS_X} x2={OUT_X} y1={MID_Y} y2={MID_Y} stroke={WIRE} stroke-width={2} />
      <polygon
        class="grid-master-arrow"
        points={`${OUT_X - 4},${MID_Y - 5} ${OUT_X + 4},${MID_Y} ${OUT_X - 4},${MID_Y + 5}`}
        fill={WIRE}
      />

      {/* Interactive cables are rendered by <GridCables> below. */}
    </svg>
  );
}

/** Small per-type readouts the old chain cards carried; kept so no information disappears. */
function BlockExtras({ block }: { block: Block }) {
  if (block.type === "dynamics.multiband_compressor") {
    const bands = Math.min(4, Math.max(2, Math.round(block.params.bands ?? 3)));
    return (
      <span
        class="band-chip pointer-events-none absolute -top-2 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full border border-line bg-surface px-1.5 text-[9px] font-semibold leading-[14px] text-cat"
        title={`${bands} bands`}
      >
        Multiband ({bands}b)
      </span>
    );
  }
  if (block.type === "dynamics.smart_noise_gate") {
    const gr = meters.value.gateReduction ?? 0;
    const pct = Math.min(100, (gr / 60) * 100);
    return (
      <span
        class="gate-chip pointer-events-none absolute bottom-1 left-1/2 h-[2px] w-[40px] -translate-x-1/2 rounded-sm"
        style={{ background: `linear-gradient(to right, #22c55e ${pct}%, #ef4444 ${pct}%)` }}
        title={`Gate reduction: ${Math.round(gr)} dB`}
      />
    );
  }
  return null;
}

export function GridCanvas() {
  const canvas = useRef<HTMLDivElement>(null);
  /** The empty cell a drag (mouse or touch, add or move) is over. */
  const [over, setOverState] = useState<Position | null>(null);
  /** The block a mouse HTML5 move-drag started from (dimmed while dragging). */
  const [mouseMoving, setMouseMoving] = useState<string | null>(null);
  /** A touch move-drag in flight. */
  const [touchMove, setTouchMove] = useState<MoveDrag | null>(null);
  const pressed = useRef<{ channel: string; block: string } | null>(null);

  const setOver = (p: Position | null) => setOverState((cur) => (sameCell(cur, p) ? cur : p));

  /** The empty cell under a viewport point, or null. */
  const emptyCellAt = (clientX: number, clientY: number): Position | null => {
    const el = canvas.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const cell = cellAt(clientX - r.left, clientY - r.top);
    return cell && !blockAt(cell.row, cell.col) ? cell : null;
  };

  // I1 on touch: the rack's long press is routed here by `touch.ts`.
  useTouchDropRouter();
  useEffect(
    () =>
      registerTouchTarget("grid", {
        el: () => canvas.current,
        preview: (p) => setOver(p ? emptyCellAt(p.x, p.y) : null),
        commit: (payload, x, y) => {
          setOver(null);
          const cell = emptyCellAt(x, y);
          const ch = cell && state.value?.channels[cell.row];
          if (cell && ch) void addBlockAt(ch.id, payload, cell.col);
        },
      }),
    [],
  );

  // I2 on touch: long-press a block, drag it, lift over an empty cell.
  const blockPress = useTouchDrag({
    onStart: (x, y) => {
      const p = pressed.current;
      if (p) setTouchMove({ ...p, x, y });
    },
    onMove: (x, y) => {
      setTouchMove((m) => (m ? { ...m, x, y } : m));
      setOver(emptyCellAt(x, y));
    },
    onEnd: (dragged, x, y) => {
      const p = pressed.current;
      pressed.current = null;
      setTouchMove(null);
      setOver(null);
      if (!dragged || !p) return;
      const cell = emptyCellAt(x, y);
      if (cell) moveTo(p, cell);
    },
  });

  // I4/I5 from the keyboard: Escape clears, Delete/Backspace removes.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (addBlockFor.value || inTextEntry(e.target)) return;
      // Another modal is open and owns the keyboard.
      if (document.querySelector(".modal-backdrop")) return;
      if (e.key === "Escape") {
        selected.value = null;
        return;
      }
      if (e.key !== "Delete" && e.key !== "Backspace") return;
      const sel = selected.value;
      if (!sel) return;
      e.preventDefault();
      void removeBlock(sel.channel, sel.block).then(() => {
        const still = state.value?.channels.some((c) => c.blocks.some((b) => b.id === sel.block));
        if (!still && selected.value?.block === sel.block) selected.value = null;
      });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const s = state.value;
  if (!s) return null;
  const channels = s.channels.slice(0, ROWS);
  const moving = touchMove?.block ?? mouseMoving;
  const sel = selected.value;

  /** I4: a click on the canvas background (not a block, cell or header) clears. */
  const clearOnBackground = (e: MouseEvent) => {
    const t = e.target as Element;
    if (t !== e.currentTarget && t !== canvas.current) return;
    selected.value = null;
    selectRouting(null);
  };

  // --- Empty cells -------------------------------------------------------------

  const cellDragOver = (e: DragEvent, cell: Position) => {
    const dt = e.dataTransfer;
    if (!dt) return;
    const isMove = isBlockMoveDrag(dt);
    if (!isMove && !isBlockDrag(dt)) return;
    e.preventDefault(); // accept the drop
    dt.dropEffect = isMove ? "move" : "copy";
    setOver(cell);
  };

  const cellDragLeave = (e: DragEvent, cell: Position) => {
    const next = e.relatedTarget as Node | null;
    if (next && (e.currentTarget as HTMLElement).contains(next)) return;
    setOverState((cur) => (sameCell(cur, cell) ? null : cur));
  };

  const cellDrop = (e: DragEvent, ch: Channel, cell: Position) => {
    e.preventDefault();
    setOver(null);
    setMouseMoving(null);
    if (blockAt(cell.row, cell.col)) return; // occupied since the drag began
    const move = decodeBlockMove(e.dataTransfer);
    if (move) {
      moveTo(move, cell);
      return;
    }
    const payload = payloadFromDrop(e.dataTransfer);
    if (payload) void addBlockAt(ch.id, payload, cell.col);
  };

  const cellActivate = (ch: Channel, col: number) => {
    const chosen = selectedBlockType.value;
    if (chosen) {
      selectedBlockType.value = null;
      void addBlockAt(ch.id, chosen, col);
    } else {
      openBlockPicker(ch.id, col);
    }
  };

  const renderCell = (ch: Channel, row: number, col: number) => {
    const r = blockRect(row, col);
    const isOver = over?.row === row && over.col === col;
    return (
      <button
        key={`${ch.id}:${col}`}
        type="button"
        class={`grid-cell group/cell absolute flex items-center justify-center rounded-md outline-none ${isOver ? "drop-over" : ""}`}
        data-channel-id={ch.id}
        data-row={row}
        data-col={col}
        aria-label={`Channel ${row + 1}, slot ${col + 1}, empty`}
        title={selectedBlockType.value ? `Place ${selectedBlockType.value.name} here` : "Add a block here"}
        style={{ left: r.x, top: r.y, width: r.w, height: r.h }}
        onClick={() => cellActivate(ch, col)}
        onDragEnter={(e) => cellDragOver(e, { row, col })}
        onDragOver={(e) => cellDragOver(e, { row, col })}
        onDragLeave={(e) => cellDragLeave(e, { row, col })}
        onDrop={(e) => cellDrop(e, ch, { row, col })}
      >
        <span
          class={`cell-indicator pointer-events-none flex items-center justify-center rounded-md border border-dashed transition-all ${
            isOver
              ? "h-full w-full border-wire bg-wire/10 text-wire"
              : "size-6 border-transparent text-transparent group-hover/cell:border-muted/40 group-hover/cell:text-muted group-focus-visible/cell:border-muted/70 group-focus-visible/cell:text-muted"
          }`}
        >
          <PlusIcon size={isOver ? 18 : 12} />
        </span>
      </button>
    );
  };

  // --- Blocks ------------------------------------------------------------------

  const renderBlock = (ch: Channel, row: number, b: Block) => {
    const spec = s.registry[b.type];
    const r = blockRect(row, b.col);
    const isSel = sel?.block === b.id;
    const style = {
      ...(spec ? catStyle(spec.category) : null),
      left: r.x,
      top: r.y,
      width: r.w,
      height: r.h,
      borderColor: "color-mix(in oklab, var(--cat) 45%, var(--color-line))",
      backgroundImage: "linear-gradient(180deg, color-mix(in oklab, var(--cat) 18%, transparent), transparent)",
    } as JSX.CSSProperties;

    return (
      <div
        key={b.id}
        class={[
          "block-card cat-scope group absolute flex flex-col items-center justify-center gap-1 rounded-md border bg-panel-2 select-none touch-none outline-none transition-all",
          "cursor-grab active:cursor-grabbing focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-text/70",
          isSel ? "selected ring-2 ring-cat ring-offset-2 ring-offset-bg" : "hover:brightness-125",
          b.bypass ? "bypass opacity-40" : "",
          moving === b.id ? "dragging opacity-35" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        style={style}
        data-block-id={b.id}
        data-channel-id={ch.id}
        data-row={row}
        data-col={b.col}
        tabIndex={0}
        role="button"
        aria-pressed={isSel}
        aria-label={`${b.name}, channel ${row + 1}, slot ${b.col + 1}`}
        title={b.name}
        draggable
        onDragStart={(e) => {
          const dt = e.dataTransfer;
          if (!dt) return;
          dt.setData(BLOCK_MOVE_MIME, JSON.stringify({ channel: ch.id, block: b.id }));
          dt.effectAllowed = "move";
          setMouseMoving(b.id);
        }}
        onDragEnd={() => {
          setMouseMoving(null);
          setOver(null);
        }}
        onPointerDown={(e) => {
          // Mouse moves are HTML5 drags; the pointer path is touch/pen only.
          if (e.pointerType !== "touch" && e.pointerType !== "pen") return;
          pressed.current = { channel: ch.id, block: b.id };
          blockPress.onPointerDown(e);
        }}
        onPointerMove={blockPress.onPointerMove}
        onPointerUp={blockPress.onPointerUp}
        onPointerCancel={blockPress.onPointerCancel}
        onClick={() => select(ch.id, b.id)}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            select(ch.id, b.id);
          }
        }}
      >
        <span class="pointer-events-none absolute top-2 bottom-2 left-0 w-[3px] rounded-r bg-cat" />
        <span class="block-icon pointer-events-none grid place-items-center text-cat">
          {spec && <BlockIcon type={b.type} category={spec.category} size={18} />}
        </span>
        <span class={`block-name pointer-events-none max-w-[84px] truncate text-[11px] font-medium leading-none ${b.bypass ? "line-through" : ""}`}>
          {b.name}
        </span>
        <BlockExtras block={b} />
      </div>
    );
  };

  const ghost = touchMove && (() => {
    const b = s.channels.flatMap((c) => c.blocks).find((x) => x.id === touchMove.block);
    const spec = b && s.registry[b.type];
    if (!b) return null;
    return (
      <div
        class="drag-ghost cat-scope pointer-events-none fixed z-40 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center gap-1 rounded-md border border-wire bg-panel-2 shadow-drag"
        style={{ ...(spec ? catStyle(spec.category) : null), left: touchMove.x, top: touchMove.y, width: BLOCK_W, height: BLOCK_H } as JSX.CSSProperties}
      >
        {spec && (
          <span class="text-cat">
            <BlockIcon type={b.type} category={spec.category} size={18} />
          </span>
        )}
        <span class="text-[11px] font-medium leading-none">{b.name}</span>
      </div>
    );
  })();

  // --- Cable hover / context menu state ----------------------------------------
  const [hoveredCable, setHoveredCable] = useState<string | null>(null);

  const handleHover = useCallback((id: string | null) => setHoveredCable(id), []);

  const handleRemove = useCallback((id: string) => {
    void removeRouting(id);
  }, []);

  const handleMenu = useCallback((id: string) => {
    // Context menu is rendered inside GridCables itself
    setHoveredCable(id);
  }, []);

  return (
    <div class="chain-panel grid-dots h-full min-h-0 min-w-0 overflow-auto bg-bg" onClick={clearOnBackground}>
      <div
        ref={canvas}
        class="grid-canvas relative mx-auto my-4"
        style={{ width: CANVAS_W, height: CANVAS_H }}
        onClick={clearOnBackground}
      >
        <Wiring channels={channels} />
        <GridCables
          routings={s.routings ?? []}
          channels={channels}
          blocks={Object.fromEntries(
            channels.flatMap((ch) => ch.blocks.map((b) => [b.id, b] as const))
          )}
          hoveredId={hoveredCable}
          onHover={handleHover}
          onRemove={handleRemove}
          onMenu={handleMenu}
          isDragging={!!touchMove}
          dragSource={touchMove ? { channel: touchMove.channel, block: touchMove.block } : null}
          dragPreview={
            touchMove
              ? (() => {
                  const b = channels.flatMap((c) => c.blocks).find((x) => x.id === touchMove.block);
                  if (!b) return null;
                  const a = touchMove;
                  return {
                    x1: colX(b.col) + BLOCK_W / 2 + HANDLE_DX,
                    y1: rowY(0),
                    x2: a.x,
                    y2: a.y,
                  };
                })()
              : null
          }
          validTargetIds={[]}
        />
        {channels.map((ch, row) => (
          <ChannelHeader key={ch.id} channel={ch} row={row} />
        ))}
        {channels.map((ch, row) =>
          Array.from({ length: COLS }, (_, col) => {
            const b = ch.blocks.find((x) => x.col === col);
            return b ? renderBlock(ch, row, b) : renderCell(ch, row, col);
          }),
        )}
      </div>
      {ghost}
    </div>
  );
}
