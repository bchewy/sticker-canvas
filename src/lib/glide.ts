"use client";

import type { Positions } from "./history";
import type { Point } from "./layout";
import { useBoard } from "./store";

export const GLIDE_MS = 280;
const EASE_IN_OUT = "cubic-bezier(0.77, 0, 0.175, 1)";
const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";
// Each moving tile is its own layer for the length of the glide.
const MAX_TILES = 160;

// Everything a glide has started, so that one call can stop all of it.
const live = new Map<string, Animation>(); // tile animations, by node id
const targets = new Map<string, Point>(); // where each gliding tile is meant to come to rest
let chrome: Animation[] = []; // the lines and the toolbar fading back
// React Flow would start a drag from a tile's resting place, not from where it
// is mid-flight, so a tile cannot be picked up until it has landed.
const held = new Set<Element>();
const release = (body: Element) => {
  body.classList.remove("nodrag");
  held.delete(body);
};
let queued = 0; // a glide waiting for the next frame
const pending = new Map<string, Point>(); // its tiles, and how far each has to travel
let checking = false;
let watching = false;

/**
 * Stop every running and queued glide at once. Tiles sit where the board has
 * them, and lines and toolbars are back, visible and clickable. Call it before
 * anything that moves tiles without gliding them, and when a drag starts.
 */
export function cancelGlide() {
  cancelAnimationFrame(queued);
  queued = 0;
  pending.clear();
  for (const animation of live.values()) animation.cancel();
  live.clear();
  targets.clear();
  for (const body of [...held]) release(body);
  for (const animation of chrome) animation.cancel();
  chrome = [];
}

// A glide is only true while every gliding tile is still headed where the board
// has it. Anything else that moves one (a keyboard undo, a result pushing its
// neighbours, an arrow key) ends the glide before the next paint. A new glide
// updates the targets in the same task as its move, so it is not caught here.
function watch() {
  if (watching) return;
  watching = true;
  useBoard.subscribe((state, previous) => {
    if (state.nodes === previous.nodes || checking || !targets.size) return;
    checking = true;
    queueMicrotask(() => {
      checking = false;
      const stale = useBoard.getState().nodes.some(({ id, position }) => {
        const target = targets.get(id);
        return target && (target.x !== position.x || target.y !== position.y);
      });
      if (stale) cancelGlide();
    });
  });
}

/**
 * Ease tiles from where they were to where they already are. The move has
 * happened by the time this runs: it reads the board and writes nothing to it.
 * React Flow keeps positioning its own wrapper; this animates `.tile-body`
 * inside it, which leaves the handles, and so the lines, at their resting place.
 */
export function glide(before: Positions) {
  const moved = useBoard.getState().nodes.flatMap(({ id, position }) => {
    const from = before.get(id)?.position;
    return from && (from.x !== position.x || from.y !== position.y) ? [{ id, position, x: from.x - position.x, y: from.y - position.y }] : [];
  });
  // Nothing moved: whatever is gliding is still headed to the right place.
  if (!moved.length) return;
  // Too many tiles, or reduced motion: the move lands at once, and so must any glide it interrupts.
  if (moved.length > MAX_TILES || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return cancelGlide();

  watch();
  for (const { id, position, x, y } of moved) {
    targets.set(id, position);
    // Two moves before one frame add up to a single journey.
    const earlier = pending.get(id);
    pending.set(id, { x: x + (earlier?.x ?? 0), y: y + (earlier?.y ?? 0) });
  }
  // By the next frame React has committed the new positions, and nothing has painted yet.
  cancelAnimationFrame(queued);
  queued = requestAnimationFrame(() => {
    queued = 0;
    const flow = document.querySelector(".react-flow");
    if (!flow) return cancelGlide();
    const journeys = [...pending];
    pending.clear();
    // One pass over the board, then no lookups by id and no layout reads.
    const bodies = new Map<string, Element | null>();
    for (const node of flow.querySelectorAll<HTMLElement>(".react-flow__node")) {
      if (node.dataset.id) bodies.set(node.dataset.id, node.querySelector(".tile-body"));
    }
    for (const [id, { x, y }] of journeys) {
      const body = bodies.get(id);
      if (!body) {
        targets.delete(id);
        continue;
      }
      let dx = x;
      let dy = y;
      const running = live.get(id);
      if (running?.playState === "running") {
        // Interrupted by this glide: carry on from where the tile visibly is.
        const offset = new DOMMatrixReadOnly(getComputedStyle(body).transform);
        dx += offset.e;
        dy += offset.f;
        running.cancel();
      }
      const animation = body.animate(
        [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }],
        { duration: GLIDE_MS, easing: EASE_IN_OUT },
      );
      live.set(id, animation);
      body.classList.add("nodrag");
      held.add(body);
      const done = () => {
        if (live.get(id) !== animation) return;
        live.delete(id);
        targets.delete(id);
        release(body);
      };
      animation.finished.then(done, done);
    }

    // Lines and the selected tile's toolbar jump straight to the new layout,
    // so they sit out the glide and fade back as the tiles land. A hidden
    // toolbar is also out of reach: visibility takes it out of hit-testing.
    for (const animation of chrome) animation.cancel();
    chrome = [...flow.querySelectorAll(".react-flow__edges, .lineage-flow, .reference-frames, .react-flow__node-toolbar")].map((element) => {
      const hidden = element.classList.contains("react-flow__node-toolbar") ? { visibility: "hidden" } : {};
      return element.animate(
        [{ opacity: 0, ...hidden }, { opacity: 0, offset: 0.6, easing: EASE_OUT, ...hidden }, { opacity: 1 }],
        { duration: GLIDE_MS + 120 },
      );
    });
  });
}
