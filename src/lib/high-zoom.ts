"use client";

import { create } from "zustand";

export const LOW_ZOOM_THRESHOLD = 0.35;
export const HIGH_ZOOM_THRESHOLD = 2.0;

const EMPTY: ReadonlySet<string> = new Set();

const useHighZoomStore = create<{ ids: ReadonlySet<string> }>(() => ({ ids: EMPTY }));

export function setHighZoomNodes(next: ReadonlySet<string>) {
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

export function clearHighZoomNodes() {
  if (useHighZoomStore.getState().ids.size > 0) {
    useHighZoomStore.setState({ ids: EMPTY });
  }
}

export function useHighZoomNode(id: string): boolean {
  return useHighZoomStore((state) => state.ids.has(id));
}
