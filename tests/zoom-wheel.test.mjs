import assert from "node:assert/strict";
import test from "node:test";
import {
  clampZoom,
  classifyWheelEvent,
  isMouseWheel,
  pinchZoomScale,
  sameViewport,
  TRACKPAD_LATCH_MS,
  WHEEL_ZOOM_STEP,
  zoomViewportAtPoint,
} from "../src/lib/wheel-zoom.ts";

const MIN_ZOOM = 0.01;
const MAX_ZOOM = 4;

const baseEvent = {
  deltaX: 0,
  deltaY: -100,
  deltaMode: 0,
  ctrlKey: false,
  metaKey: false,
  wheelDeltaY: 120,
};

test("isMouseWheel distinguishes notched mouse wheels from trackpad swipes", () => {
  assert.equal(isMouseWheel({ deltaMode: 0, deltaX: 0, wheelDeltaY: 120 }), true);
  assert.equal(isMouseWheel({ deltaMode: 0, deltaX: 0, wheelDeltaY: -240 }), true);
  assert.equal(isMouseWheel({ deltaMode: 1, deltaX: 0, wheelDeltaY: 0 }), true);
  assert.equal(isMouseWheel({ deltaMode: 0, deltaX: 1, wheelDeltaY: 120 }), false);
  assert.equal(isMouseWheel({ deltaMode: 0, deltaX: 0, wheelDeltaY: 36 }), false);
  assert.equal(isMouseWheel({ deltaMode: 0, deltaX: 0, wheelDeltaY: 0 }), false);
  assert.equal(isMouseWheel({ deltaMode: 0, deltaX: 0 }), false);
});

test("pinchZoomScale matches React Flow wheelDelta sensitivity on Mac and non-Mac", () => {
  // macOS trackpad pinch uses ctrlKey=true with 10x multiplier
  assert.equal(pinchZoomScale({ deltaY: -10, deltaMode: 0, ctrlKey: true }, true), Math.pow(2, 10 * 0.002 * 10));
  // Non-Mac Ctrl+wheel and Mac Cmd+wheel (ctrlKey=false) use 1x multiplier
  assert.equal(pinchZoomScale({ deltaY: -10, deltaMode: 0, ctrlKey: true }, false), Math.pow(2, 10 * 0.002));
  assert.equal(pinchZoomScale({ deltaY: -100, deltaMode: 0, ctrlKey: false }, true), Math.pow(2, 100 * 0.002));
  // Line and page delta modes
  assert.equal(pinchZoomScale({ deltaY: -2, deltaMode: 1, ctrlKey: false }, true), Math.pow(2, 2 * 0.05));
  assert.equal(pinchZoomScale({ deltaY: 1, deltaMode: 2, ctrlKey: false }, false), Math.pow(2, -1));
  assert.equal(pinchZoomScale({ deltaY: 0, deltaMode: 0, ctrlKey: true }, true), 1);
});

test("classifyWheelEvent preserves scroll settings, trackpad latch, pinch, and Cmd/Ctrl zoom", () => {
  // Pinch (ctrlKey) zooms in every scroll mode
  for (const scroll of ["auto", "mouse", "trackpad"]) {
    const decision = classifyWheelEvent({ ...baseEvent, deltaY: -4, ctrlKey: true, wheelDeltaY: 12 }, scroll, 1000, 990, true);
    assert.equal(decision.kind, "zoom");
    assert.ok(decision.scale > 1);
  }

  // Mac Cmd+wheel zooms; non-Mac Meta+wheel falls through to pan
  assert.equal(classifyWheelEvent({ ...baseEvent, metaKey: true }, "trackpad", 1000, 0, true).kind, "zoom");
  assert.deepEqual(classifyWheelEvent({ ...baseEvent, metaKey: true }, "trackpad", 1000, 0, false), {
    kind: "pan",
    updateTrackpadLatch: false,
  });

  // Trackpad setting lets mouse wheel pan
  assert.deepEqual(classifyWheelEvent(baseEvent, "trackpad", 1000, 0, true), {
    kind: "pan",
    updateTrackpadLatch: false,
  });

  // Mouse setting zooms even smooth/sideways events, and treats deltaY=0 as no-op zoom
  assert.deepEqual(classifyWheelEvent({ ...baseEvent, deltaX: 5, deltaY: 40, wheelDeltaY: 18 }, "mouse", 1000, 0, true), {
    kind: "zoom",
    scale: 1 / WHEEL_ZOOM_STEP,
  });
  assert.deepEqual(classifyWheelEvent({ ...baseEvent, deltaX: 12, deltaY: 0, wheelDeltaY: 0 }, "mouse", 1000, 0, true), {
    kind: "zoom",
    scale: 1,
  });

  // Auto setting: mouse notch zooms, trackpad swipe pans and latches for TRACKPAD_LATCH_MS
  assert.deepEqual(classifyWheelEvent(baseEvent, "auto", 1000, 0, true), {
    kind: "zoom",
    scale: WHEEL_ZOOM_STEP,
  });
  assert.deepEqual(classifyWheelEvent({ ...baseEvent, wheelDeltaY: 24 }, "auto", 1000, 0, true), {
    kind: "pan",
    updateTrackpadLatch: true,
  });
  assert.deepEqual(classifyWheelEvent(baseEvent, "auto", 1000 + TRACKPAD_LATCH_MS - 1, 1000, true), {
    kind: "pan",
    updateTrackpadLatch: true,
  });
  assert.deepEqual(classifyWheelEvent(baseEvent, "auto", 1000 + TRACKPAD_LATCH_MS, 1000, true), {
    kind: "zoom",
    scale: WHEEL_ZOOM_STEP,
  });
});

test("zoomViewportAtPoint keeps cursor anchor exact across bursts and rapid reversals", () => {
  const start = { x: 140, y: -60, zoom: 0.8 };
  const px = 612;
  const py = 344;
  const flowX = (px - start.x) / start.zoom;
  const flowY = (py - start.y) / start.zoom;

  // Burst of rapid reversals (in, in, out, in, out, in)
  let current = start;
  const scales = [1.15, 1.15, 1 / 1.15, 1.15, 1 / 1.15, 1.15];
  for (const scale of scales) {
    current = zoomViewportAtPoint(current, scale, px, py, MIN_ZOOM, MAX_ZOOM);
  }
  assert.ok(Math.abs(current.zoom - start.zoom * 1.15 * 1.15) < 1e-12);
  assert.ok(Math.abs((px - current.x) / current.zoom - flowX) < 1e-10);
  assert.ok(Math.abs((py - current.y) / current.zoom - flowY) < 1e-10);

  // Coalesced accumulation with moving cursor matches step-by-step execution identically
  let moving = start;
  const steps = [
    { scale: Math.pow(2, 0.12), px: 500, py: 300 },
    { scale: Math.pow(2, 0.08), px: 504, py: 302 },
    { scale: Math.pow(2, -0.05), px: 509, py: 305 },
  ];
  for (const step of steps) {
    const beforeFx = (step.px - moving.x) / moving.zoom;
    const beforeFy = (step.py - moving.y) / moving.zoom;
    moving = zoomViewportAtPoint(moving, step.scale, step.px, step.py, MIN_ZOOM, MAX_ZOOM);
    assert.ok(Math.abs((step.px - moving.x) / moving.zoom - beforeFx) < 1e-10);
    assert.ok(Math.abs((step.py - moving.y) / moving.zoom - beforeFy) < 1e-10);
  }
});

test("zoomViewportAtPoint and clampZoom enforce [MIN_ZOOM, MAX_ZOOM] with zero-work no-ops at bounds", () => {
  const atMax = { x: -120, y: 40, zoom: MAX_ZOOM };
  assert.equal(zoomViewportAtPoint(atMax, 1.15, 700, 400, MIN_ZOOM, MAX_ZOOM), atMax);
  assert.equal(clampZoom(MAX_ZOOM, Infinity, MIN_ZOOM, MAX_ZOOM), MAX_ZOOM);

  const atMin = { x: 20, y: 10, zoom: MIN_ZOOM };
  assert.equal(zoomViewportAtPoint(atMin, 1 / 1.15, 700, 400, MIN_ZOOM, MAX_ZOOM), atMin);
  assert.equal(clampZoom(MIN_ZOOM, 0, MIN_ZOOM, MAX_ZOOM), MIN_ZOOM);

  // Extreme pinch delta clamps cleanly rather than producing NaN/Infinity
  const clampedHigh = zoomViewportAtPoint({ x: 0, y: 0, zoom: 1 }, Infinity, 500, 300, MIN_ZOOM, MAX_ZOOM);
  assert.equal(clampedHigh.zoom, MAX_ZOOM);
  const clampedLow = zoomViewportAtPoint({ x: 0, y: 0, zoom: 1 }, 0, 500, 300, MIN_ZOOM, MAX_ZOOM);
  assert.equal(clampedLow.zoom, MIN_ZOOM);

  // NaN / negative / identity scales are no-ops
  const mid = { x: 10, y: 20, zoom: 1 };
  assert.equal(zoomViewportAtPoint(mid, Number.NaN, 500, 300, MIN_ZOOM, MAX_ZOOM), mid);
  assert.equal(zoomViewportAtPoint(mid, -2, 500, 300, MIN_ZOOM, MAX_ZOOM), mid);
  assert.equal(zoomViewportAtPoint(mid, 1, 500, 300, MIN_ZOOM, MAX_ZOOM), mid);

  assert.equal(sameViewport(mid, { x: 10, y: 20, zoom: 1 }), true);
  assert.equal(sameViewport(mid, { x: 10, y: 20, zoom: 1.01 }), false);
});
