import type { Edge } from "@xyflow/react";
import type { Point } from "./arrange";
import type { ImageNode } from "./store";

type Box = { left: number; right: number; top: number; bottom: number };
type Obstacle = Box & { inputRight: number };
type Link = Pick<Edge, "id" | "source" | "target">;
type Shape = Box & { path: string; length: number; end: Point; angle: number };
export type Route = Shape & { sourceIndex: number; offset: number };

// The center of a 24px tile gutter leaves room for the outline, a small
// radius and an arrowhead, even when two adjacent rows are full.
const CLEARANCE = 11;
export const ROW_RAIL = 23;

function rounded(points: Point[]) {
  const path = [`M${points[0].x} ${points[0].y}`];
  let length = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i], a = points[i - 1], b = points[i + 1];
    const dx = p.x - a.x, dy = p.y - a.y, ex = b.x - p.x, ey = b.y - p.y;
    const radius = Math.min(18, (Math.abs(dx) + Math.abs(dy)) / 2, (Math.abs(ex) + Math.abs(ey)) / 2);
    // A quadratic 90° bend covers 1.623225 radii instead of two.
    length += Math.abs(dx) + Math.abs(dy) - radius * 0.376775;
    if (!radius) {
      path.push(`L${p.x} ${p.y}`);
      continue;
    }
    path.push(`L${p.x - radius * Math.sign(dx)} ${p.y - radius * Math.sign(dy)}`,
      `Q${p.x} ${p.y} ${p.x + radius * Math.sign(ex)} ${p.y + radius * Math.sign(ey)}`);
  }
  const end = points.at(-1)!, last = points.at(-2)!;
  length += Math.abs(end.x - last.x) + Math.abs(end.y - last.y);
  return { path: path.join("") + `L${end.x} ${end.y}`, length };
}

// Sweep the blocked rows in either direction to find the nearest clear crossing.
function clearLane(blocked: [number, number][], sy: number, ty: number) {
  if (!blocked.length) return ty;
  blocked.sort((x, y) => x[0] - y[0]);
  let above = ty, below = ty;
  for (const [top, bottom] of blocked) {
    if (below > top && below < bottom) below = bottom;
  }
  for (let i = blocked.length - 1; i >= 0; i--) {
    const [top, bottom] = blocked[i];
    if (above > top && above < bottom) above = top;
  }
  return Math.abs(above - sy) + ty - above <= Math.abs(below - sy) + below - ty ? above : below;
}

// Work left-to-right in local coordinates, even for images that have been
// dragged above or behind their parents. Both ends face the open gap.
function route(a: Box, b: Box, boxes: Obstacle[]): Shape | undefined {
  const horizontalGap = Math.max(b.left - a.right, a.left - b.right);
  const verticalGap = Math.max(b.top - a.bottom, a.top - b.bottom);
  // A manually moved tile can span the entire horizontal gap, leaving
  // only the top and bottom faces clear for an offset connection.
  const vertical = verticalGap > 0 && (horizontalGap < 12 || boxes.some((box) =>
    box !== a && box !== b && box.left <= Math.min(a.right, b.right) && box.right >= Math.max(a.left, b.left) &&
    box.top < Math.max(a.top, b.top) && box.bottom > Math.min(a.bottom, b.bottom)));
  const sign = (vertical ? b.top - a.top : b.left - a.left) < 0 ? -1 : 1;
  const start = vertical ? sign > 0 ? a.bottom : -a.top : sign > 0 ? a.right : -a.left;
  const stop = vertical ? sign > 0 ? b.top : -b.bottom : sign > 0 ? b.left : -b.right;
  const sy = vertical ? (a.left + a.right) / 2 : (a.top + a.bottom) / 2;
  const ty = vertical ? (b.left + b.right) / 2 : (b.top + b.bottom) / 2;
  const span = stop - start;
  if (span <= 0) return;
  const point = (x: number, y: number) => vertical ? { x: y, y: x * sign } : { x: x * sign, y };

  let exit = start + Math.min(42, span / 2);
  let entry = stop - Math.min(42, span / 2);
  const blocked: [number, number][] = [];
  for (const box of boxes) {
    if (box === a || box === b) continue;
    const left = vertical ? box.top : box.left, right = vertical ? box.bottom : box.right;
    const x0 = sign > 0 ? left : -right, x1 = sign > 0 ? right : -left;
    if (x1 <= start || x0 >= stop) continue;
    const top = vertical ? box.left : box.top, bottom = vertical ? box.right : box.bottom;
    if (x0 > start) exit = Math.min(exit, (start + x0) / 2);
    if (x1 < stop) entry = Math.max(entry, (stop + x1) / 2);
    const arrows = !vertical && box.inputRight !== -Infinity ? ROW_RAIL : 0;
    blocked.push([top - CLEARANCE - arrows, bottom + CLEARANCE]);
  }

  const lane = clearLane(blocked, sy, ty);
  const inset = Math.min(6, span / 5);
  // A box in a different row may end next to this gutter. Leave a
  // straight final stroke so the arrow never doubles back on itself.
  const elbow = Math.min(12, span / 2);
  exit = Math.max(exit, start + elbow);
  entry = Math.min(entry, stop - elbow);
  const end = point(stop - inset, ty);
  const points = [point(start + inset / 2, sy)];
  if (sy !== lane || lane !== ty) {
    points.push(point(exit, sy), point(exit, lane));
    if (lane !== ty) points.push(point(entry, lane), point(entry, ty));
  }
  points.push(end);
  return shape(points, vertical ? sign * 90 : sign < 0 ? 180 : 0);
}

function shape(points: Point[], angle: number): Shape {
  return {
    ...rounded(points), end: points.at(-1)!, angle,
    left: Math.min(...points.map((p) => p.x)), right: Math.max(...points.map((p) => p.x)),
    top: Math.min(...points.map((p) => p.y)), bottom: Math.max(...points.map((p) => p.y)),
  };
}

// Siblings aligned on a row share one path above the prints. Each arrow
// turns down into its own image, keeping the source of every branch clear.
function rowRoute(a: Box, b: Box, first: number, inputRight: number, boxes: Obstacle[]) {
  if (first - inputRight < 36) return;
  // An input can be in the middle of its original grid. Meet in the
  // gutter just before the results, clear of every remaining sibling.
  const x = first - Math.min(42, (first - inputRight) / 2);
  const y = b.top - ROW_RAIL;
  const sy = (a.top + a.bottom) / 2;
  const tx = (b.left + b.right) / 2;
  const blocked: [number, number][] = [];
  let exit = a.right + 42;
  for (const tile of boxes) {
    if (tile === a || tile === b || tile.right <= a.right || tile.left > tx) continue;
    // Extra references can be a grid themselves. Collect them onto the
    // same rail so each result has just one visible destination arrow.
    if (tile.left < x) {
      if (tile.right > x || tile.left <= a.right) {
        if (tile.bottom > Math.min(y, sy) && tile.top < Math.max(y, sy)) return;
      } else {
        exit = Math.min(exit, (a.right + tile.left) / 2);
        // Leave space for the original grid's incoming arrowheads too.
        const arrows = tile.inputRight === -Infinity ? 0 : ROW_RAIL;
        blocked.push([tile.top - CLEARANCE - arrows, tile.bottom + CLEARANCE]);
      }
    }
    if (tile.right > x && tile.top < y + 6 && tile.bottom > y - 6) return;
    if (tile.left < tx && tile.right > tx && tile.top < b.top && tile.bottom > y) return;
  }
  const lane = clearLane(blocked, sy, sy);
  const points = [{ x: a.right + 3, y: sy }];
  if (lane !== sy) points.push({ x: exit, y: sy }, { x: exit, y: lane });
  points.push({ x, y: lane }, { x, y }, { x: tx, y }, { x: tx, y: b.top - 5 });
  return shape(points, 90);
}

export function lineageRoutes(nodes: ImageNode[], edges: Link[]) {
  const routes = new Map<string, Route>();
  if (!edges.length) return routes;
  const boxes = nodes.map(({ position: { x, y }, data }, index) => ({
    left: x, top: y, right: x + data.w, bottom: y + data.h, index, inputRight: -Infinity,
    // A source may feed several aligned grids in consecutive generations.
    row: (data.runId ?? "") + ":" + y,
  }));
  const index = new Map(nodes.map((node, i) => [node.id, boxes[i]]));
  const rows = new Map<string, { count: number; left: number }>();
  for (const edge of edges) {
    const source = index.get(edge.source), target = index.get(edge.target);
    if (!source || !target) continue;
    target.inputRight = Math.max(target.inputRight, source.right);
    const key = edge.source + ":" + target.row;
    const row = rows.get(key) ?? { count: 0, left: Infinity };
    row.left = Math.min(row.left, target.left);
    row.count++;
    rows.set(key, row);
  }
  const arrivals = new Map<string, Route>();
  for (const edge of edges) {
    const source = index.get(edge.source), target = index.get(edge.target);
    if (!source || !target) continue;
    const row = rows.get(edge.source + ":" + target.row)!;
    const shared = row.count > 1 ? rowRoute(source, target, row.left, target.inputRight, boxes) : undefined;
    const path = shared ?? route(source, target, boxes);
    if (!path) continue;
    // Align pulses where paths converge. Otherwise eight references can
    // produce a nearly solid band of light on the final stretch.
    const leader = arrivals.get(edge.target);
    const link = { ...path, sourceIndex: leader?.sourceIndex ?? source.index, offset: leader ? leader.length - path.length : 0 };
    if (!leader) arrivals.set(edge.target, link);
    routes.set(edge.id, link);
  }
  return routes;
}

// Zooming can move dozens of tiles through a stationary pointer. Keep the
// current trace until the camera settles, then apply just the last enter
// or leave. Normal pointer movement still updates the trace immediately.
export function createLineageHover(publish: (id: string | null) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: string | null | undefined;
  function settle() {
    timer = undefined;
    if (pending !== undefined) publish(pending);
    pending = undefined;
  }
  return {
    point(id: string | null) {
      if (timer === undefined) publish(id);
      else pending = id;
    },
    move() {
      clearTimeout(timer);
      timer = setTimeout(settle, 100);
    },
    cancel() {
      clearTimeout(timer);
      timer = pending = undefined;
    },
  };
}

// Walk upstream and downstream separately. Going back through a plan must
// not light up every sibling when the user is tracing one result.
export function traceLineage(edges: Link[], focus: string | string[] | null) {
  const active = new Set<string>();
  if (!focus || !focus.length) return active;
  const ids = typeof focus === "string" ? [focus] : focus;
  const incoming = new Map<string, Link[]>(), outgoing = new Map<string, Link[]>();
  for (const edge of edges) {
    const before = incoming.get(edge.target) ?? [], after = outgoing.get(edge.source) ?? [];
    before.push(edge);
    after.push(edge);
    incoming.set(edge.target, before);
    outgoing.set(edge.source, after);
  }
  function walk(next: Map<string, Link[]>, start: string[]) {
    const seen = new Set(start);
    for (const key of seen) {
      for (const edge of next.get(key) ?? []) {
        active.add(edge.id);
        seen.add(next === outgoing ? edge.target : edge.source);
      }
    }
  }
  if (ids.length === 1) {
    walk(incoming, ids);
    walk(outgoing, ids);
  } else {
    // For a combination, trace only its joint results. Before the first
    // run exists, show where the selected references came from instead.
    const joint: string[] = [];
    for (const [target, links] of incoming) {
      if (links.length < ids.length || !ids.every((id) => links.some((edge) => edge.source === id))) continue;
      joint.push(target);
      for (const edge of links) if (ids.includes(edge.source)) active.add(edge.id);
    }
    if (joint.length) walk(outgoing, joint);
    else walk(incoming, ids);
  }
  return active;
}
