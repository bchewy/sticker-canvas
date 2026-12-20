"use client";

import { useReactFlowStoreApi } from "@xyflow/react";
import { useCallback, useEffect, useRef, type RefObject } from "react";
import { useBoard } from "./store";
import {
  clampZoom,
  classifyWheelEvent,
  sameViewport,
  zoomViewportAtPoint,
  type ZoomOrigin,
  type ZoomViewport,
} from "./wheel-zoom";

const BOUNDS_STALE_MS = 250;

type LegacyWheelEvent = WheelEvent & { wheelDeltaY?: number };

/**
 * Handles mouse-wheel, trackpad-pinch, and Cmd/Ctrl-wheel zooming at the
 * cursor, coalescing burst events to one React Flow viewport commit per
 * animation frame and caching container bounds to avoid per-event layout
 * reads. Two-finger trackpad panning passes straight through to React Flow.
 */
export function useWheelZoom(target: RefObject<HTMLElement | null>, minZoom: number, maxZoom: number) {
  const { optionsStore, viewportStore } = useReactFlowStoreApi();
  const persist = useRef<(() => void) | null>(null);

  useEffect(() => {
    const element = target.current;
    if (!element) return;

    const mac = typeof navigator !== "undefined" && navigator.userAgent.includes("Mac");
    let lastTrackpadAt = -Infinity;
    let lastZoomAt = 0;
    let cachedOrigin: ZoomOrigin | null = null;
    let rafId = 0;
    let baseViewport: ZoomViewport | null = null;
    let pendingViewport: ZoomViewport | null = null;
    let zoomed = false;

    const readViewport = (): ZoomViewport => {
      const [x, y, zoom] = viewportStore.getState().transform;
      return { x, y, zoom };
    };

    const invalidateOrigin = () => {
      cachedOrigin = null;
    };

    const readOrigin = (now: number): ZoomOrigin => {
      if (!cachedOrigin || (rafId === 0 && now - lastZoomAt > BOUNDS_STALE_MS)) {
        const rect = element.getBoundingClientRect();
        cachedOrigin = { left: rect.left, top: rect.top };
      }
      return cachedOrigin;
    };

    const flush = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      const next = pendingViewport;
      const base = baseViewport;
      pendingViewport = null;
      baseViewport = null;
      if (!next || (base && sameViewport(next, base))) return;

      const panZoom = optionsStore.getState().panZoom;
      if (!panZoom) return;
      zoomed = true;
      void panZoom.setViewport(next);
    };

    const persistPending = () => {
      if (pendingViewport) flush();
      if (!zoomed) return;
      zoomed = false;
      // A two-finger pan can follow a pinch before onMoveEnd runs. Save
      // the current position, including that pan, when the page closes.
      useBoard.getState().setViewport(readViewport());
    };

    const onWheel = (event: WheelEvent) => {
      const from = event.target instanceof Element ? event.target : null;
      // Let menus, the composer, and the minimap handle their own scrolling.
      if (!from || !from.closest(".react-flow") || from.closest(".react-flow__minimap")) return;

      if (from.closest(".nowheel")) {
        if (event.ctrlKey) event.preventDefault();
        return;
      }

      const now = performance.now();
      const { scroll } = useBoard.getState().settings;
      const decision = classifyWheelEvent(event as LegacyWheelEvent, scroll, now, lastTrackpadAt, mac);

      if (decision.kind === "pan") {
        if (decision.updateTrackpadLatch) lastTrackpadAt = now;
        // Commit any pending zoom frame before React Flow pans from __zoom.
        if (pendingViewport) flush();
        return;
      }

      event.preventDefault();
      event.stopPropagation();

      // Match React Flow: pause zooming while drawing a selection box.
      if (optionsStore.getState().userSelectionActive) return;

      const current = pendingViewport ?? readViewport();
      if (clampZoom(current.zoom, decision.scale, minZoom, maxZoom) === current.zoom) {
        lastZoomAt = now;
        return;
      }

      const origin = readOrigin(now);
      lastZoomAt = now;

      const next = zoomViewportAtPoint(
        current,
        decision.scale,
        event.clientX - origin.left,
        event.clientY - origin.top,
        minZoom,
        maxZoom,
      );
      if (next === current) return;

      if (!baseViewport) baseViewport = current;
      pendingViewport = next;
      if (!rafId) {
        rafId = requestAnimationFrame(flush);
      }
    };

    const onPointerDown = () => {
      if (pendingViewport) flush();
    };

    const resizeObserver = typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(invalidateOrigin)
      : null;
    resizeObserver?.observe(element);

    element.addEventListener("wheel", onWheel, { capture: true, passive: false });
    element.addEventListener("pointerdown", onPointerDown, { capture: true, passive: true });
    window.addEventListener("resize", invalidateOrigin, { passive: true });
    window.addEventListener("scroll", invalidateOrigin, { passive: true });
    persist.current = persistPending;

    return () => {
      persistPending();
      persist.current = null;
      resizeObserver?.disconnect();
      element.removeEventListener("wheel", onWheel, { capture: true });
      element.removeEventListener("pointerdown", onPointerDown, { capture: true });
      window.removeEventListener("resize", invalidateOrigin);
      window.removeEventListener("scroll", invalidateOrigin);
    };
  }, [target, minZoom, maxZoom, optionsStore, viewportStore]);

  return useCallback(() => persist.current?.(), []);
}
