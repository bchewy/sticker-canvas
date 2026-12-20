"use client";

import { useReactFlowStoreApi, ViewportPortal, type Edge, type EdgeProps } from "@xyflow/react";
import { createContext, memo, useContext, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { createLineageHover, lineageRoutes, traceLineage, type Route } from "@/lib/lineage";
import { referenceFrames } from "@/lib/arrange";
import { MAX_REFS } from "@/lib/models";
import { useBoard, type ImageNode } from "@/lib/store";
import { useViewer } from "@/lib/viewer";

type Drawing = { routes: Map<string, Route>; active: Set<string> };
export const Lineage = createContext<Drawing>({ routes: new Map(), active: new Set() });

export function useLineage(nodes: ImageNode[], edges: Edge[]) {
  const [hovered, setHovered] = useState<string | null>(null);
  const hover = useMemo(() => createLineageHover(setHovered), []);
  useEffect(() => hover.cancel, [hover]);
  const selected = useBoard((state) => state.soleSelectedId);
  const references = useBoard(({ refIds }) => refIds.length > 1 && refIds.length <= MAX_REFS ? refIds : null);
  const routes = useMemo(() => lineageRoutes(nodes, edges), [nodes, edges]);
  const focus = hovered ?? selected ?? references;
  const active = useMemo(() => traceLineage(edges, focus), [edges, focus]);
  const drawing = useMemo(() => ({ routes, active }), [routes, active]);
  return { drawing, setHovered: hover.point, onViewportChange: hover.move };
}

function Connector({ id }: EdgeProps) {
  const { routes, active } = useContext(Lineage);
  const route = routes.get(id);
  if (!route) return null;
  const emphasis = active.size ? active.has(id) ? "active" : "quiet" : undefined;
  return (
    <g className="lineage-track" data-emphasis={emphasis}>
      <path className="react-flow__edge-path" d={route.path} />
      <g transform={`translate(${route.end.x} ${route.end.y}) rotate(${route.angle})`}>
        <path className="lineage-arrow" d="M-7 -5.5 0 0 -7 5.5" />
      </g>
    </g>
  );
}

export const edgeTypes = { default: memo(Connector) };

export const ReferenceFrames = memo(function ReferenceFrames() {
  const nodes = useBoard((state) => state.nodes);
  const edges = useBoard((state) => state.edges);
  const refs = useBoard((state) => state.refIds);
  const frames = useMemo(() => referenceFrames(nodes, edges, refs.length <= MAX_REFS ? refs : []), [nodes, edges, refs]);
  if (!frames.length) return null;
  return (
    <ViewportPortal>
      <div className="reference-frames" aria-hidden="true">
        {frames.map(({ id, ...bounds }) => <div key={id} style={bounds} />)}
      </div>
    </ViewportPortal>
  );
});

const PERIOD = 124;
const SPEED = 0.093; // graph units per millisecond

// One transparent surface below the nodes. The SVGs remain static, so a
// moving highlight never invalidates the board's entire set of SVG paths.
export const LineageFlow = memo(function LineageFlow() {
  const { routes, active } = useContext(Lineage);
  const enabled = useBoard((state) => state.settings.background === "ascii");
  const viewing = useViewer((state) => !!state.nodeId);
  const canvas = useRef<HTMLCanvasElement>(null);
  const { viewportStore } = useReactFlowStoreApi();
  // Keep shared stems in sync, but stagger independent sources so short
  // links on a large board don't all blink on and off together.
  const paths = useMemo(() => Array.from(routes, ([id, route]) => ({
    id, route, path: new Path2D(route.path), phase: (route.sourceIndex * 47 + route.offset) % PERIOD,
  })), [routes]);

  const lit = useMemo(() => active.size ? paths.filter(({ id }) => active.has(id)) : paths, [active, paths]);
  const shown = enabled && !viewing && paths.length > 0;

  // Node measurement and hover can change the paths during a resize
  // notification. Keep one observer and let each frame read the latest paths.
  const draw = useEffectEvent((ctx: CanvasRenderingContext2D, now: number, width: number, height: number, scale: number) => {
    const [x, y, zoom] = viewportStore.getState().transform;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.translate(x, y);
    ctx.scale(zoom, zoom);
    const length = Math.min(23, Math.max(6, 9 / zoom));
    const distance = now * SPEED % PERIOD;
    ctx.setLineDash([length, PERIOD - length]);
    ctx.lineWidth = Math.min(6, (active.size ? 3 : 2.3) / zoom);
    ctx.lineCap = "round";
    ctx.strokeStyle = active.size ? "#ffffff" : "#dce7f9";
    for (const { route: r, path, phase } of lit) {
      if (r.right * zoom + x < 0 || r.bottom * zoom + y < 0 ||
          r.left * zoom + x > width || r.top * zoom + y > height) continue;
      // A faint tail behind the brighter tip makes the direction legible
      // even on short links. Skip the second pass on very dense boards.
      if (lit.length <= 128) {
        ctx.lineDashOffset = phase - distance + length;
        ctx.globalAlpha = 0.28;
        ctx.stroke(path);
        ctx.globalAlpha = 1;
      }
      ctx.lineDashOffset = phase - distance;
      ctx.stroke(path);
    }
  });

  useEffect(() => {
    const surface = canvas.current;
    if (!surface) return;
    const ctx = surface.getContext("2d");
    if (!ctx) return;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0, width = 0, height = 0, scale = 1;

    // Zoom commits can run after the animation callback. Correct the pulse
    // positions before paint. An ordinary pan may send many events in a
    // frame, so let the clock pick up its final position just once.
    let drewZoom = false;
    const stopCamera = viewportStore.subscribe((next, prev) => {
      if (!frame || next.transform === prev.transform) return;
      drewZoom = next.transform[2] !== prev.transform[2];
      if (drewZoom) draw(ctx, performance.now(), width, height, scale);
    });
    const tick = () => {
      if (!drewZoom) draw(ctx, performance.now(), width, height, scale);
      drewZoom = false;
      frame = requestAnimationFrame(tick);
    };
    const refresh = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      drewZoom = false;
      scale = Math.min(2, devicePixelRatio);
      width = surface.clientWidth;
      height = surface.clientHeight;
      const w = Math.round(width * scale), h = Math.round(height * scale);
      if (surface.width !== w) surface.width = w;
      if (surface.height !== h) surface.height = h;
      if (!reduced.matches && !document.hidden) {
        frame = requestAnimationFrame(tick);
      } else {
        ctx.resetTransform();
        ctx.clearRect(0, 0, w, h);
      }
    };
    const resize = new ResizeObserver(refresh);
    resize.observe(surface);
    surface.addEventListener("contextrestored", refresh);
    document.addEventListener("visibilitychange", refresh);
    reduced.addEventListener("change", refresh);
    return () => {
      cancelAnimationFrame(frame);
      stopCamera();
      resize.disconnect();
      surface.removeEventListener("contextrestored", refresh);
      document.removeEventListener("visibilitychange", refresh);
      reduced.removeEventListener("change", refresh);
    };
  }, [shown, viewportStore]);

  return shown ? <canvas className="lineage-flow" aria-hidden="true" ref={canvas} /> : null;
});
