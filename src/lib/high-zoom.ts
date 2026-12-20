"use client";

import { useReactFlowStoreApi } from "@xyflow/react";
import { useEffect, type RefObject } from "react";
import { create } from "zustand";
import { useBoard } from "./store";
import { ORIGINAL_ZOOM, shouldUseOverview, visibleOriginals, zoomDetail, type ZoomDetail } from "./zoom-detail";

const SETTLE_MS = 120;

const EMPTY: ReadonlySet<string> = new Set();

const useHighZoomStore = create<{ ids: ReadonlySet<string> }>(() => ({ ids: EMPTY }));

function setHighZoomNodes(next: ReadonlySet<string>) {
  const current = useHighZoomStore.getState().ids;
  if (current.size === next.size) {
    let same = true;
    for (const id of next) {
      if (!current.has(id)) {
        same = false;
        break;
      }
    }
    if (same) return;
  }
  useHighZoomStore.setState({ ids: next.size ? next : EMPTY });
}

// Subscribe outside React so camera frames don't render a component just to
// change a timer. Only a change in detail or the visible originals needs work.
export function useZoomRendering(target: RefObject<HTMLElement | null>) {
  const { viewportStore } = useReactFlowStoreApi();
  useEffect(() => {
    const root = target.current;
    if (!root) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let detail: ZoomDetail | undefined;
    let overview = false;

    const setDetail = (next: ZoomDetail) => {
      if (next === detail) return;
      detail = next;
      root.dataset.zoomLod = next;
    };
    const settle = () => {
      const camera = viewportStore.getState();
      setDetail(zoomDetail(camera.transform[2]));
      setHighZoomNodes(visibleOriginals(useBoard.getState().nodes, camera));
    };
    const schedule = () => {
      clearTimeout(timer);
      const zoom = viewportStore.getState().transform[2];
      // Upgrades and downgrades both wait. A quick reversal across 200%
      // should neither release the original nor start another read.
      if (detail !== zoomDetail(zoom) || zoom > ORIGINAL_ZOOM || useHighZoomStore.getState().ids.size) {
        timer = setTimeout(settle, SETTLE_MS);
      }
    };
    const move = (zoom: number) => {
      const next = shouldUseOverview(zoom, overview);
      if (overview !== next) root.toggleAttribute("data-overview", next);
      overview = next;
      setDetail(zoomDetail(zoom, detail));
      schedule();
    };
    const stopCamera = viewportStore.subscribe((next, prev) => {
      if (next.transform !== prev.transform || next.width !== prev.width || next.height !== prev.height) {
        move(next.transform[2]);
      }
    });
    const stopBoard = useBoard.subscribe((next, prev) => {
      if (next.nodes !== prev.nodes) schedule();
    });
    move(viewportStore.getState().transform[2]);
    return () => {
      clearTimeout(timer);
      stopCamera();
      stopBoard();
      setHighZoomNodes(EMPTY);
      root.removeAttribute("data-overview");
      delete root.dataset.zoomLod;
    };
  }, [target, viewportStore]);
}

export function useHighZoomNode(id: string): boolean {
  return useHighZoomStore((state) => state.ids.has(id));
}
