"use client";

import { useReactFlow } from "@xyflow/react";
import { useEffect, type RefObject } from "react";
import { useBoard } from "./store";

const STEP = 1.15;
const TRACKPAD_LATCH_MS = 400;
const VIEWPORT_DEBOUNCE_MS = 200;

type LegacyWheelEvent = WheelEvent & { wheelDeltaY?: number };

/**
 * Best guess at whether a wheel event came from a notched mouse wheel rather
 * than a trackpad. Browsers don't say, so this leans on two tells: mice never
 * scroll sideways, and their legacy wheelDelta comes in whole notches of 120.
 */
function isMouseWheel(event: LegacyWheelEvent): boolean {
  if (event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL) return true;
  if (event.deltaX !== 0) return false;
  const legacy = event.wheelDeltaY;
  return typeof legacy === "number" && legacy !== 0 && Math.abs(legacy) % 120 === 0;
}

/**
 * A mouse wheel zooms at the cursor; everything else (two-finger scroll, pinch)
 * is left to the canvas, which pans and pinch-zooms.
 */
export function useWheelZoom(target: RefObject<HTMLElement | null>, minZoom: number, maxZoom: number) {
  const { getViewport, setViewport } = useReactFlow();

  useEffect(() => {
    const element = target.current;
    if (!element) return;
    let lastTrackpadAt = 0;
    let saveTimer: ReturnType<typeof setTimeout> | undefined;

    const onWheel = (event: WheelEvent) => {
      // Pinch gestures and Cmd/Ctrl-scroll already zoom.
      if (event.ctrlKey || event.metaKey) return;
      // Let menus and the composer scroll normally.
      const from = event.target as Element;
      // Scrolling over the map zooms through the map's own handler.
      if (!from.closest(".react-flow") || from.closest(".react-flow__minimap")) return;

      const { scroll } = useBoard.getState().settings;
      if (scroll === "trackpad") return;

      // A trackpad swipe can momentarily look like a wheel notch; once a swipe
      // is under way, keep treating it as one.
      const now = performance.now();
      if (scroll === "auto" && (!isMouseWheel(event) || now - lastTrackpadAt < TRACKPAD_LATCH_MS)) {
        lastTrackpadAt = now;
        return;
      }

      event.preventDefault();
      event.stopPropagation();

      const { x, y, zoom } = getViewport();
      const next = Math.min(maxZoom, Math.max(minZoom, event.deltaY < 0 ? zoom * STEP : zoom / STEP));
      if (next === zoom) return;

      // Keep the point under the cursor fixed while zooming.
      const bounds = element.getBoundingClientRect();
      const px = event.clientX - bounds.left;
      const py = event.clientY - bounds.top;
      const viewport = { x: px - ((px - x) * next) / zoom, y: py - ((py - y) * next) / zoom, zoom: next };
      void setViewport(viewport);
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        useBoard.getState().setViewport(viewport);
      }, VIEWPORT_DEBOUNCE_MS);
    };

    element.addEventListener("wheel", onWheel, { capture: true, passive: false });
    return () => {
      clearTimeout(saveTimer);
      element.removeEventListener("wheel", onWheel, { capture: true });
    };
  }, [target, minZoom, maxZoom, getViewport, setViewport]);
}
