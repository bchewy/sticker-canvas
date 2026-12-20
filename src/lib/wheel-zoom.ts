export type ScrollSetting = "auto" | "mouse" | "trackpad";

export type ZoomViewport = {
  x: number;
  y: number;
  zoom: number;
};

export type WheelInput = {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  ctrlKey: boolean;
  metaKey: boolean;
  wheelDeltaY?: number;
};

export type ZoomOrigin = {
  left: number;
  top: number;
};

export const WHEEL_ZOOM_STEP = 1.15;
export const TRACKPAD_LATCH_MS = 400;
const DOM_DELTA_PIXEL = 0;
const DOM_DELTA_LINE = 1;

/**
 * Best guess at whether a wheel event came from a notched mouse wheel rather
 * than a trackpad. Browsers don't say, so this leans on two tells: mice never
 * scroll sideways, and their legacy wheelDelta comes in whole notches of 120.
 */
export function isMouseWheel(event: Pick<WheelInput, "deltaMode" | "deltaX" | "wheelDeltaY">): boolean {
  if (event.deltaMode !== DOM_DELTA_PIXEL) return true;
  if (event.deltaX !== 0) return false;
  const legacy = event.wheelDeltaY;
  return typeof legacy === "number" && legacy !== 0 && Math.abs(legacy) % 120 === 0;
}

/**
 * Matches @xyflow/system's wheelDelta formula so trackpad pinch (ctrlKey on
 * macOS) and Cmd/Ctrl-wheel keep their exact native sensitivity.
 */
export function pinchZoomScale(event: Pick<WheelInput, "deltaY" | "deltaMode" | "ctrlKey">, mac: boolean): number {
  if (event.deltaY === 0) return 1;
  const factor = event.ctrlKey && mac ? 10 : 1;
  const unit = event.deltaMode === DOM_DELTA_LINE ? 0.05 : event.deltaMode ? 1 : 0.002;
  return Math.pow(2, -event.deltaY * unit * factor);
}

export type WheelClassification =
  | { kind: "pan"; updateTrackpadLatch: boolean }
  | { kind: "zoom"; scale: number };

/**
 * Decide whether a wheel event over the canvas should zoom or fall through to
 * React Flow's pan handler, and compute the multiplicative zoom factor.
 */
export function classifyWheelEvent(
  event: WheelInput,
  scroll: ScrollSetting,
  now: number,
  lastTrackpadAt: number,
  mac: boolean,
): WheelClassification {
  // Trackpad pinch (ctrlKey on macOS) and Ctrl+wheel zoom in every scroll mode.
  if (event.ctrlKey) {
    return { kind: "zoom", scale: pinchZoomScale(event, mac) };
  }
  // On macOS, Cmd+wheel is React Flow's zoomActivationKeyCode ("Meta").
  if (event.metaKey) {
    return mac
      ? { kind: "zoom", scale: pinchZoomScale(event, mac) }
      : { kind: "pan", updateTrackpadLatch: false };
  }
  if (scroll === "trackpad") {
    return { kind: "pan", updateTrackpadLatch: false };
  }
  if (scroll === "auto" && (!isMouseWheel(event) || now - lastTrackpadAt < TRACKPAD_LATCH_MS)) {
    return { kind: "pan", updateTrackpadLatch: true };
  }
  if (event.deltaY === 0) {
    return { kind: "zoom", scale: 1 };
  }
  return { kind: "zoom", scale: event.deltaY < 0 ? WHEEL_ZOOM_STEP : 1 / WHEEL_ZOOM_STEP };
}

export function clampZoom(zoom: number, scale: number, minZoom: number, maxZoom: number): number {
  if (scale === 1 || Number.isNaN(scale) || scale < 0) return zoom;
  return Math.min(maxZoom, Math.max(minZoom, zoom * scale));
}

/**
 * Apply one cursor-anchored zoom step, clamped to [minZoom, maxZoom].
 * Returns `viewport` unchanged (same reference) when the zoom does not change.
 */
export function zoomViewportAtPoint(
  viewport: ZoomViewport,
  scale: number,
  px: number,
  py: number,
  minZoom: number,
  maxZoom: number,
): ZoomViewport {
  const next = clampZoom(viewport.zoom, scale, minZoom, maxZoom);
  if (next === viewport.zoom) return viewport;
  const ratio = next / viewport.zoom;
  return {
    x: px - (px - viewport.x) * ratio,
    y: py - (py - viewport.y) * ratio,
    zoom: next,
  };
}

export function sameViewport(a: ZoomViewport, b: ZoomViewport): boolean {
  return a.x === b.x && a.y === b.y && a.zoom === b.zoom;
}
