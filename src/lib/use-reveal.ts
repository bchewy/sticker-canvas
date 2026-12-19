"use client";

import { useReactFlow } from "@xyflow/react";
import { useCallback } from "react";
import { cameraMs } from "./motion";
import type { ImageNode } from "./store";

// Screen space the composer and top bar cover.
const TOP = 96;
export function composerHeight() {
  return document.getElementById("composer")?.offsetHeight ?? 0;
}
const SIDE = 40;

/** Pan (and zoom out if needed) so the given nodes are visible, but only when some of them aren't. */
export function useReveal() {
  const { fitView, getNode, flowToScreenPosition, getZoom } = useReactFlow<ImageNode>();

  return useCallback(
    (ids: string[]) => {
      // Wait a frame so freshly added nodes are registered with the canvas.
      requestAnimationFrame(() => {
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
          padding: { top: `${TOP}px`, bottom: `${bottom}px`, x: `${SIDE}px` },
        });
      });
    },
    [fitView, getNode, flowToScreenPosition, getZoom],
  );
}
