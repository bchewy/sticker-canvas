"use client";

import { useReactFlow } from "@xyflow/react";
import { useCallback, useEffect, useRef } from "react";
import { boardFrame, composerHeight } from "./board-frame";
import { cameraMs } from "./motion";
import { useBoard, type ImageNode } from "./store";

// Screen space the composer and top bar cover.
const TOP = 96;
export function canvasCenter() {
  return { x: window.innerWidth / 2, y: (window.innerHeight - composerHeight() + TOP / 2) / 2 };
}
const SIDE = 40;

/** Pan (and zoom out if needed) so the given nodes are visible, but only when some of them aren't. */
export function useReveal() {
  const { fitView, getNode, flowToScreenPosition, getZoom } = useReactFlow<ImageNode>();
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  return useCallback(
    (ids: string[], followResults = false) => {
      pending.current?.abort();
      if (!ids.length) return;
      // Wait a frame so freshly added nodes are registered with the canvas.
      const reveal = () => requestAnimationFrame(() => {
        const bottom = composerHeight();
        const hidden = ids.some((id) => {
          const node = getNode(id);
          if (!node) return false;
          const a = flowToScreenPosition(node.position);
          const b = flowToScreenPosition({ x: node.position.x + node.data.w, y: node.position.y + node.data.h });
          return a.x < SIDE || a.y < TOP || b.x > window.innerWidth - SIDE || b.y > window.innerHeight - bottom;
        });
        if (!hidden) return;
        void fitView({
          nodes: ids.map((id) => ({ id })),
          maxZoom: getZoom(),
          duration: cameraMs(350),
          padding: boardFrame().padding,
        });
      });
      reveal();
      if (!followResults) return;

      // Different aspect ratios can turn two rows of placeholders into
      // one wider row. Recheck once at completion unless the user moved on.
      const controller = new AbortController();
      pending.current = controller;
      const stop = () => controller.abort();
      const watched = new Set(ids);
      const unsubscribe = useBoard.subscribe(({ nodes }, previous) => {
        if (nodes === previous.nodes || nodes.some((n) => watched.has(n.id) && n.data.status === "loading")) return;
        stop();
        reveal();
      });
      controller.signal.addEventListener("abort", unsubscribe, { once: true });
      for (const event of ["pointerdown", "wheel", "keydown", "input", "pagehide"]) {
        window.addEventListener(event, stop, { signal: controller.signal, capture: true, passive: true });
      }
    },
    [fitView, getNode, flowToScreenPosition, getZoom],
  );
}
