"use client";

import { planSize } from "./image-utils";
import { useBoard, type ImageNode, type Round } from "./store";

export const GAP = 24;
const LINEAGE_GAP = 96;
export type Point = { x: number; y: number };
type Size = { w: number; h: number };
type Box = Point & Size;
type Block = Size & { positions: Map<string, Point> };

export const boxOf = (node: ImageNode): Box => ({ ...node.position, w: node.data.w, h: node.data.h });

export function placement({ position, data }: ImageNode) {
  return { position, manuallyPlaced: data.manuallyPlaced, tidied: data.tidied, w: data.w, h: data.h };
}

export function placements(nodes: ImageNode[]) {
  return new Map(nodes.map((n) => [n.id, placement(n)]));
}

export function overlaps(a: Box, b: Box, gap = 0) {
  return a.x < b.x + b.w + gap && b.x < a.x + a.w + gap &&
    a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
}

/** Move the whole group past obstacles, leaving other work in place. */
export function settle(box: Box, taken: Box[], axis: "x" | "y" = "y"): Box {
  const placed = { ...box };
  for (const other of taken.sort((a, b) => a[axis] - b[axis])) {
    if (overlaps(placed, other, GAP / 2)) {
      placed[axis] = other[axis] + (axis === "x" ? other.w : other.h) + GAP;
    }
  }
  return placed;
}

function tile({ id, data }: ImageNode): Block {
  return { w: data.w, h: data.h, positions: new Map([[id, { x: 0, y: 0 }]]) };
}

// Treat each subtree as one rectangle. A horizontal join aligns centres, so
// the tallest plan, parent or variant determines the height of its band.
function join(parts: Block[], axis: "row" | "column", gap = GAP): Block {
  const row = axis === "row";
  const w = row ? parts.reduce((x, p) => x + p.w + gap, -gap) : Math.max(...parts.map((p) => p.w));
  const h = row ? Math.max(...parts.map((p) => p.h)) : parts.reduce((y, p) => y + p.h + gap, -gap);
  const positions = new Map<string, Point>();
  let offset = 0;
  for (const part of parts) {
    const x = row ? offset : 0;
    const y = row ? (h - part.h) / 2 : offset;
    for (const [id, point] of part.positions) positions.set(id, { x: x + point.x, y: y + point.y });
    offset += (row ? part.w : part.h) + gap;
  }
  return { w, h, positions };
}

function grid(parts: Block[], limit: number, axis: "row" | "column") {
  const lines = [];
  for (let i = 0; i < parts.length; i += limit) lines.push(join(parts.slice(i, i + limit), axis));
  return join(lines, axis === "row" ? "column" : "row");
}

function reserve(round: Round, image: Size): Block {
  const { count, remaining } = round;
  const leaf = remaining === 1;
  const child = leaf ? image : reserve({ ...round, remaining: remaining - 1 }, image);
  const plan = planSize(count, true);
  const band = Math.max(image.h, child.h);
  return {
    w: plan.w + LINEAGE_GAP + (leaf ? count * (image.w + GAP) - GAP : image.w + LINEAGE_GAP + child.w),
    h: Math.max(plan.h, leaf ? band : count * (band + GAP) - GAP),
    positions: new Map(),
  };
}

function move(nodes: ImageNode[], block: Block, origin: Point, tidy = false) {
  return nodes.map((n) => {
    const offset = block.positions.get(n.id);
    if (!offset) return n;
    const position = { x: origin.x + offset.x, y: origin.y + offset.y };
    const data = tidy && n.data.runId && (n.data.manuallyPlaced || !n.data.tidied)
      ? { ...n.data, manuallyPlaced: undefined, tidied: true } : n.data;
    if (data === n.data && position.x === n.position.x && position.y === n.position.y) return n;
    return { ...n, position, data };
  });
}

// Keep dragged tiles anchored. Make space down the column, in order, so
// growing one tile can displace several siblings without swapping them.
function makeRoom(nodes: ImageNode[], grown: ImageNode, added: string[]) {
  const bounds = boxOf(grown);
  if (!nodes.some((n) => n !== grown && !added.includes(n.id) && overlaps(bounds, boxOf(n)))) return nodes;
  const below = nodes.filter((n) => n.data.runId === grown.data.runId && !added.includes(n.id) &&
    n.id !== grown.id && !n.dragging && !n.data.manuallyPlaced && n.position.y >= grown.position.y);
  const moving = below.sort((a, b) => a.position.y - b.position.y);
  if (!grown.dragging && !grown.data.manuallyPlaced) moving.unshift(grown);
  const movable = new Set(moving);
  const taken = nodes.filter((n) => !movable.has(n) && !added.includes(n.id)).map(boxOf);
  const positions = new Map<string, Point>();
  for (const node of moving) {
    const original = boxOf(node);
    const box = taken.some((b) => overlaps(original, b)) ? settle(original, taken) : original;
    taken.push(box);
    if (box.y !== node.position.y) positions.set(node.id, { x: box.x, y: box.y });
  }
  return nodes.map((n) => positions.has(n.id) ? { ...n, position: positions.get(n.id)! } : n);
}

/** Lay out only this run, in insertion order within each family. */
export function layoutRun(id: string, added: string[] = [], initial?: { refs: ImageNode[]; center: Point }) {
  const { nodes } = useBoard.getState();
  const runId = nodes.find((n) => n.id === id)?.data.runId;
  if (!runId) return;
  const family = nodes.filter((n) => n.data.runId === runId);
  // Once the user arranges a run, grow new branches around their work.
  if (family.some((n) => n.dragging || n.data.manuallyPlaced || n.data.tidied)) {
    const plan = family.find((n) => n.id === id)!;
    const parentId = added.includes(id) ? plan.data.runParent : id;
    const arranged = makeRoom(nodes, family.find((n) => n.id === parentId)!, added);
    if (!added.length) return useBoard.setState({ nodes: arranged });
    const parent = arranged.find((n) => n.id === parentId)!;
    const variants = family.filter((n) => n.id !== id && added.includes(n.id)).map(tile);
    const row = plan.data.round?.remaining === 1 && plan.data.round.level > 1;
    const group = join(variants, row ? "row" : "column");
    const block = parentId === id ? group : join([tile(plan), group], "row", LINEAGE_GAP);
    const x = parent.position.x + parent.data.w + LINEAGE_GAP;
    const y = parent.position.y + (parent.data.h - block.h) / 2;
    const taken = arranged.filter((n) => !block.positions.has(n.id)).map(boxOf);
    const origin = settle({ x, y, w: block.w, h: block.h }, taken, parentId === id ? "y" : "x");
    useBoard.setState({ nodes: move(arranged, block, origin) });
    return;
  }
  const children = new Map<string, ImageNode[]>();
  for (const n of family) {
    const parent = n.data.runParent;
    if (parent) children.set(parent, [...(children.get(parent) ?? []), n]);
  }
  const branch = (node: ImageNode): Block => {
    const kids = children.get(node.id);
    const { plan, round } = node.data;
    const self = tile(node);
    if (!kids) {
      if (!plan && round && node.data.status !== "ready") return join([self, reserve(round, self)], "row", LINEAGE_GAP);
      return self;
    }
    const parts = kids.map(branch);
    const group = plan && round?.remaining === 1
      ? round.level === 1 ? grid(parts, 4, "column") : join(parts, "row")
      : join(parts, "column");
    return join([self, group], "row", LINEAGE_GAP);
  };

  // If a plan was removed, its surviving branches are independent obstacles.
  const byId = new Map(family.map((n) => [n.id, n]));
  let root = byId.get(id)!;
  while (root.data.runParent && byId.has(root.data.runParent)) root = byId.get(root.data.runParent)!;
  const plain = !root.data.plan && !root.data.runParent && !root.data.round;
  const block = plain ? join(family.map(tile), root.data.request?.refIds.length ? "column" : "row") : branch(root);
  const first = plain ? family[0] : root;
  let x = first.position.x;
  let y = first.position.y + first.data.h / 2 - block.h / 2;
  if (plain) y = Math.min(...family.map((n) => n.position.y));
  if (initial) {
    const { refs, center } = initial;
    x = refs.length ? Math.max(...refs.map((n) => n.position.x + n.data.w)) + LINEAGE_GAP : center.x - block.w / 2;
    y = (refs.length ? refs.reduce((sum, n) => sum + n.position.y + n.data.h / 2, 0) / refs.length : center.y) - block.h / 2;
  }
  const taken = nodes.filter((n) => !block.positions.has(n.id)).map(boxOf);
  // Keep a plan aligned with its reference even if a taller result makes
  // the tree outgrow the space between two earlier pieces of work.
  const beside = root.data.plan && root.data.request?.refIds.length;
  const origin = settle({ x, y, w: block.w, h: block.h }, taken, beside ? "x" : "y");
  useBoard.setState({ nodes: move(nodes, block, origin) });
}

/** Tidy uses the same centred bands, with the first reference as parent. */
export function tidyBoard() {
  const { nodes, edges } = useBoard.getState();
  const previous = placements(nodes);
  if (!nodes.length) return previous;

  const byId = new Map(nodes.map((n) => [n.id, n]));
  const children = new Map<string, ImageNode[]>();
  const attached = new Set<string>();
  for (const { source, target } of edges) {
    const child = byId.get(target);
    if (!child || !byId.has(source) || attached.has(target)) continue;
    attached.add(target);
    children.set(source, [...(children.get(source) ?? []), child]);
  }
  const byPosition = (a: ImageNode, b: ImageNode) => a.position.y - b.position.y || a.position.x - b.position.x;
  const branch = (node: ImageNode): Block => {
    const kids = children.get(node.id);
    if (!kids) return tile(node);
    const parts = kids.sort(byPosition).map(branch);
    const group = kids.every((k) => !children.has(k.id)) ? grid(parts, 8, "row") : join(parts, "column");
    return join([tile(node), group], "row", LINEAGE_GAP);
  };
  const roots = nodes.filter((n) => !attached.has(n.id)).sort(byPosition);
  const loose = roots.filter((n) => !children.has(n.id));
  const trees = roots.filter((n) => children.has(n.id)).map(branch);
  if (loose.length) trees.unshift(grid(loose.map(tile), 8, "row"));
  const origin = { x: Math.min(...nodes.map((n) => n.position.x)), y: Math.min(...nodes.map((n) => n.position.y)) };
  useBoard.setState({ nodes: move(nodes, join(trees, "column", GAP * 2), origin, true) });
  return previous;
}
