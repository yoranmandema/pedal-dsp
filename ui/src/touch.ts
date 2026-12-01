// Touch drag: the long-press timing, and the routing of a rack drag into a
// channel.
//
// HTML5 drag-and-drop does not work on a touchscreen: a finger drag is a
// scroll and no `dragstart` ever fires. So a touch drag is built from Pointer
// Events instead, and it is the same gesture the cards use to reorder — only
// the start condition differs:
//
//   mouse   — moving past `DRAG_THRESHOLD_PX` starts the drag (a plain click
//             stays a click);
//   touch   — holding still for `LONG_PRESS_MS` starts it, and the finger may
//             then move freely.
//
// A touch drag that starts on a rack row ends over the grid canvas, so its
// move and up events are listened for on `window` and resolved to the
// registered drop surface under the finger. `GridCanvas` installs the router
// and registers itself; it maps the point to a cell with `cellAt()`.

import { useEffect, useRef } from "preact/hooks";
import { DRAG_THRESHOLD_PX, LONG_PRESS_MS, LONG_PRESS_SLOP_PX } from "./dnd";
import { touchDragBlock, touchDragOver } from "./state";

// --- Gesture timing --------------------------------------------------------

export interface TouchDragCallbacks {
  /** The press became a drag. `x`/`y` is the pointer at that moment. */
  onStart: (x: number, y: number) => void;
  /** The drag is moving. Only fires after `onStart`. */
  onMove: (x: number, y: number) => void;
  /** The gesture ended — a drop, a cancel, or a plain click. */
  onEnd: (dragged: boolean, x: number, y: number) => void;
}

export interface TouchDragHandlers {
  onPointerDown: (e: PointerEvent) => void;
  onPointerMove: (e: PointerEvent) => void;
  onPointerUp: (e: PointerEvent) => void;
  onPointerCancel: (e: PointerEvent) => void;
}

interface Press {
  x: number;
  y: number;
  pointerId: number;
  /** The long-press timer, while it is still pending. */
  timer: ReturnType<typeof setTimeout> | null;
  /** True once the press has become a drag. */
  dragged: boolean;
}

/**
 * Wire a long-press/drag gesture onto an element.
 *
 * Returns the four pointer handlers to spread onto it. The element needs
 * `touch-action: none` (the `touch-none` class) so a touch drag reaches
 * `pointermove` instead of scrolling the panel.
 *
 * `onEnd` receives the pointer position so a drop can be resolved to the
 * element under the finger — a touch drag that starts on a rack row ends over
 * the chain, not over the row.
 */
export function useTouchDrag({ onStart, onMove, onEnd }: TouchDragCallbacks): TouchDragHandlers {
  const cb = useRef({ onStart, onMove, onEnd });
  cb.current = { onStart, onMove, onEnd };

  const press = useRef<Press | null>(null);

  const clear = () => {
    const p = press.current;
    if (p?.timer != null) clearTimeout(p.timer);
    press.current = null;
  };

  // If the element unmounts mid-gesture, do not leave a timer or a drag behind.
  useEffect(() => clear, []);

  return {
    onPointerDown: (e) => {
      // Only the primary button / a touch or pen contact starts a gesture.
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (press.current) return;
      const el = e.currentTarget as HTMLElement;
      press.current = { x: e.clientX, y: e.clientY, pointerId: e.pointerId, timer: null, dragged: false };
      // A synthetic or already-released pointer throws; the gesture still works
      // through the window-level move/up listeners.
      try {
        el.setPointerCapture?.(e.pointerId);
      } catch {
        /* no active pointer to capture */
      }
      // A mouse press becomes a drag on movement alone; the timer is for a
      // real touch or pen contact. An absent `pointerType` (a synthetic event)
      // is treated as a mouse, so a drag threshold applies.
      if (e.pointerType === "touch" || e.pointerType === "pen") {
        press.current.timer = setTimeout(() => {
          const p = press.current;
          if (!p) return;
          p.dragged = true;
          p.timer = null;
          cb.current.onStart(p.x, p.y);
        }, LONG_PRESS_MS);
      }
    },
    onPointerMove: (e) => {
      const p = press.current;
      if (!p || e.pointerId !== p.pointerId) return;
      const dx = Math.abs(e.clientX - p.x);
      const dy = Math.abs(e.clientY - p.y);
      if (!p.dragged) {
        // Only a real touch/pen contact uses the long-press path.
        const isTouch = e.pointerType === "touch" || e.pointerType === "pen";
        if (!isTouch) {
          if (dx < DRAG_THRESHOLD_PX && dy < DRAG_THRESHOLD_PX) return;
          p.dragged = true;
          cb.current.onStart(e.clientX, e.clientY);
          return;
        }
        // Touch: a long press that moves too far is a scroll, not a drag.
        if (p.timer != null && (dx >= LONG_PRESS_SLOP_PX || dy >= LONG_PRESS_SLOP_PX)) {
          clearTimeout(p.timer);
          p.timer = null;
        }
        return;
      }
      cb.current.onMove(e.clientX, e.clientY);
    },
    onPointerUp: (e) => {
      const p = press.current;
      if (!p || e.pointerId !== p.pointerId) return;
      clear();
      cb.current.onEnd(p.dragged, e.clientX, e.clientY);
    },
    onPointerCancel: (e) => {
      const p = press.current;
      if (!p || e.pointerId !== p.pointerId) return;
      clear();
      cb.current.onEnd(p.dragged, e.clientX, e.clientY);
    },
  };
}

// --- Rack long press -------------------------------------------------------

/**
 * A rack row's long-press handlers.
 *
 * Touch only: a mouse drag is HTML5 drag (`dragstart`/`dragend` on the row).
 * Holding a finger still for `LONG_PRESS_MS` publishes the block on
 * `touchDragBlock` and marks the row `.dragging`; moving out of the slop
 * before the timer cancels it, so a scroll is never mistaken for a drag.
 */
export function useRackLongPress(): TouchDragHandlers {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const origin = useRef<{ x: number; y: number } | null>(null);

  useEffect(
    () => () => {
      if (timer.current != null) clearTimeout(timer.current);
    },
    [],
  );

  return {
    onPointerDown: (e) => {
      // A mouse drag is HTML5 drag (`dragstart`/`dragend` on the row), not this.
      if (e.pointerType !== "touch" && e.pointerType !== "pen") return;
      const row = e.currentTarget as HTMLElement;
      origin.current = { x: e.clientX, y: e.clientY };
      try {
        row.setPointerCapture?.(e.pointerId);
      } catch {
        /* no active pointer to capture */
      }
      if (timer.current != null) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        timer.current = null;
        const type = row.dataset.blockType ?? "";
        const name = row.dataset.blockName ?? "";
        if (!type) return;
        touchDragBlock.value = { type, name };
        row.classList.add("dragging");
      }, LONG_PRESS_MS);
    },
    onPointerMove: (e) => {
      if (timer.current == null || !origin.current) return;
      const dx = Math.abs(e.clientX - origin.current.x);
      const dy = Math.abs(e.clientY - origin.current.y);
      if (dx >= LONG_PRESS_SLOP_PX || dy >= LONG_PRESS_SLOP_PX) {
        clearTimeout(timer.current);
        timer.current = null;
      }
    },
    onPointerUp: () => {
      if (timer.current != null) clearTimeout(timer.current);
      timer.current = null;
      origin.current = null;
    },
    onPointerCancel: () => {
      if (timer.current != null) clearTimeout(timer.current);
      timer.current = null;
      origin.current = null;
    },
  };
}

// --- Routing a rack drag onto a drop target --------------------------------

/**
 * What a drop surface (the grid canvas) does while a rack long-press drag is
 * over it. Coordinates are viewport (`clientX`/`clientY`); the surface maps
 * them to its own cells (`grid/geometry.ts` `cellAt`).
 */
export interface TouchDropTarget {
  /** The surface's root element; the router hit-tests against it. */
  el: () => HTMLElement | null;
  /** Preview the drop under the finger; `null` clears the highlight. */
  preview: (point: { x: number; y: number } | null) => void;
  /** The finger lifted over the surface: add the block there. */
  commit: (payload: { type: string; name: string }, x: number, y: number) => void;
}

const targets = new Map<string, TouchDropTarget>();

/** Register a drop surface. Returns a detach fn. */
export function registerTouchTarget(id: string, target: TouchDropTarget): () => void {
  targets.set(id, target);
  return () => {
    if (targets.get(id) === target) targets.delete(id);
  };
}

/** The surface currently under the finger. */
let active: { id: string; target: TouchDropTarget } | null = null;

/** Clear the active surface's highlight, if any. */
function clearActive(): void {
  if (active) active.target.preview(null);
  active = null;
}

/** The registered surface under a viewport point, or null. */
function targetAt(x: number, y: number): { id: string; target: TouchDropTarget } | null {
  const hit = document.elementFromPoint(x, y);
  if (!hit) return null;
  for (const [id, target] of targets) {
    const el = target.el();
    if (el && el.contains(hit)) return { id, target };
  }
  return null;
}

/**
 * Install the window-level routing. Call once, from the drop surface.
 *
 * While `touchDragBlock` is set, moving over a surface previews the drop and
 * lifting over one commits it. Lifting outside every surface does nothing.
 */
export function useTouchDropRouter(): void {
  useEffect(() => {
    const move = (e: PointerEvent) => {
      if (!touchDragBlock.value) return;
      const hit = targetAt(e.clientX, e.clientY);
      if (!hit) {
        if (active) {
          clearActive();
          touchDragOver.value = null;
        }
        return;
      }
      if (!active || active.id !== hit.id) {
        clearActive();
        active = hit;
        touchDragOver.value = hit.id;
      }
      active.target.preview({ x: e.clientX, y: e.clientY });
    };

    const finish = (e: PointerEvent) => {
      const payload = touchDragBlock.value;
      if (!payload) return;
      const hit = targetAt(e.clientX, e.clientY);
      clearActive();
      touchDragBlock.value = null;
      touchDragOver.value = null;
      if (!hit) return; // dropped outside every surface
      hit.target.commit(payload, e.clientX, e.clientY);
    };

    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      clearActive();
    };
  }, []);
}
