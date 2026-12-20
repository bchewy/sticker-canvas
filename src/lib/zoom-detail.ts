import type { ImageNode } from "./store";

const OVERVIEW = 0.25;
const PREVIEWS = 0.35;
export const ORIGINAL_ZOOM = 2;

export type ZoomDetail = "low" | "medium" | "normal" | "high";

// Keep the overview raster on a small reversal. Changing it involves every
// tile, even the ones that aren't in view.
export function shouldUseOverview(zoom: number, overview: boolean) {
  return zoom <= OVERVIEW || (overview && zoom < PREVIEWS);
}

// While moving, keep captions and arrow sizes stable around each cutoff.
// With no previous level, restore the exact resting style.
export function zoomDetail(zoom: number, previous?: ZoomDetail): ZoomDetail {
  if (previous === "low" && zoom < 0.5) return "low";
  if (previous === "medium" && zoom > OVERVIEW && zoom < 0.9) return "medium";
  if (previous === "normal" && zoom > 0.58 && zoom < 2) return "normal";
  if (previous === "high" && zoom > 1.28) return "high";
  return zoom < PREVIEWS ? "low" : zoom < 0.72 ? "medium" : zoom > 1.6 ? "high" : "normal";
}

type Camera = { width: number; height: number; transform: [number, number, number] };

export function visibleOriginals(nodes: ImageNode[], { width, height, transform: [x, y, zoom] }: Camera) {
  const visible = new Set<string>();
  if (zoom <= ORIGINAL_ZOOM || !width || !height) return visible;
  const minX = -x / zoom, minY = -y / zoom;
  const maxX = (width - x) / zoom, maxY = (height - y) / zoom;
  for (const { id, type, data, position } of nodes) {
    if (type !== "image" || data.status !== "ready" || !data.blobId) continue;
    if (position.x + data.w > minX && position.x < maxX &&
        position.y + data.h > minY && position.y < maxY) visible.add(id);
  }
  return visible;
}
