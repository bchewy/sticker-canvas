"use client";

import { arrangeBoard, GAP, join, LINEAGE_GAP, referenceRight, resultGrid, ROW_GAP, tile, type Block, type Point, type Size } from "./arrange";
import { boardFrame } from "./board-frame";
import { planSize } from "./image-utils";
import { MAX_REFS } from "./models";
import { useBoard, type ImageNode, type Round } from "./store";

export { GAP, type Point } from "./arrange";
type Box = Point & Size;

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

function reserve(round: Round, image: Size): Block {
  const { count, remaining } = round;
  const leaf = remaining === 1;
  const child = leaf ? image : reserve({ ...round, remaining: remaining - 1 }, image);
  const plan = planSize(count, true);
  const band = Math.max(image.h, child.h);
  return {
    w: plan.w + LINEAGE_GAP + (leaf ? count * (image.w + GAP) - GAP : image.w + LINEAGE_GAP + child.w),
    h: Math.max(plan.h, leaf ? band : count * (band + ROW_GAP) - ROW_GAP),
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
function makeRoom(nodes: ImageNode[], grown: ImageNode, added: string[], uploads: ImageNode[]) {
  const bounds = boxOf(grown);
  if (![...nodes, ...uploads].some((n) => n !== grown && !added.includes(n.id) && overlaps(bounds, boxOf(n)))) return nodes;
  const below = nodes.filter((n) => n.data.runId === grown.data.runId && !added.includes(n.id) &&
    n.id !== grown.id && !n.dragging && !n.data.manuallyPlaced && n.position.y >= grown.position.y);
  const moving = below.sort((a, b) => a.position.y - b.position.y);
  if (!grown.dragging && !grown.data.manuallyPlaced) moving.unshift(grown);
  const movable = new Set(moving);
  const taken = [...nodes, ...uploads].filter((n) => !movable.has(n) && !added.includes(n.id)).map(boxOf);
  const positions = new Map<string, Point>();
  for (const node of moving) {
    const original = boxOf(node);
    const box = taken.some((b) => overlaps(original, b)) ? settle(original, taken) : original;
    taken.push(box);
    if (box.y !== node.position.y) positions.set(node.id, { x: box.x, y: box.y });
  }
  return nodes.map((n) => positions.has(n.id) ? { ...n, position: positions.get(n.id)! } : n);
}

// Grow an already arranged family into the nearest free space. Trying the
// right edge of each existing column keeps late rounds from forming a strip.
function placeBranch(box: Box, family: ImageNode[], taken: Box[], view: Size) {
  if (!taken.some((other) => overlaps(box, other, GAP / 2))) return box;
  const left = Math.min(...family.map((n) => n.position.x));
  const top = Math.min(...family.map((n) => n.position.y));
  const right = Math.max(...family.map((n) => n.position.x + n.data.w));
  const bottom = Math.max(...family.map((n) => n.position.y + n.data.h));
  const candidates = [settle(box, taken, "x"), settle(box, taken)];
  const columns = new Set(family.map((n) => n.position.x + n.data.w + GAP));
  for (const x of columns) {
    if (x > box.x) candidates.push(settle({ ...box, x }, taken));
  }
  const score = (b: Box) => {
    const w = Math.max(right, b.x + b.w) - Math.min(left, b.x);
    const h = Math.max(bottom, b.y + b.h) - Math.min(top, b.y);
    const travel = Math.hypot((b.x - box.x) / view.w, (b.y - box.y) / view.h);
    return Math.max(w / view.w, h / view.h) + travel * 0.06;
  };
  return candidates.reduce((best, next) => score(next) < score(best) ? next : best);
}

/** Lay out only this run, in insertion order within each family. */
export function layoutRun(id: string, added: string[] = [], initial?: { refs: ImageNode[]; center: Point }) {
  const { nodes, uploads } = useBoard.getState();
  const runId = nodes.find((n) => n.id === id)?.data.runId;
  if (!runId) return;
  const family = nodes.filter((n) => n.data.runId === runId);
  const { view } = boardFrame();
  // Once the user arranges a run, grow new branches around their work.
  if (family.some((n) => n.dragging || n.data.manuallyPlaced || n.data.tidied)) {
    const plan = family.find((n) => n.id === id)!;
    const addingPlan = added.includes(id);
    const anchor = addingPlan ? family.find((n) => n.id === plan.data.runParent) : plan;
    const arranged = anchor ? makeRoom(nodes, anchor, added, uploads) : nodes;
    if (!added.length) return useBoard.setState({ nodes: arranged });
    const parent = arranged.find((n) => n.id === anchor?.id);
    const variants = family.filter((n) => n.id !== id && added.includes(n.id)).map(tile);
    if (!variants.length) return;
    const group = resultGrid(variants, view, plan.data.w + LINEAGE_GAP);
    const block = addingPlan ? join([tile(plan), group], "row", LINEAGE_GAP) : group;
    const x = parent ? parent.position.x + parent.data.w + LINEAGE_GAP : plan.position.x;
    const y = parent ? parent.position.y + (parent.data.h - block.h) / 2 : plan.position.y;
    const fixed = arranged.filter((n) => !block.positions.has(n.id));
    const taken = [...fixed, ...uploads].map(boxOf);
    const origin = placeBranch({ x, y, w: block.w, h: block.h }, fixed.filter((n) => n.data.runId === runId), taken, view);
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
      ? round.level === 1 ? resultGrid(parts, view, self.w + LINEAGE_GAP) : join(parts, "row", GAP, true)
      : join(parts, "column", ROW_GAP);
    return join([self, group], "row", LINEAGE_GAP);
  };

  // If a plan was removed, its surviving branches are independent obstacles.
  const byId = new Map(family.map((n) => [n.id, n]));
  let root = byId.get(id)!;
  while (root.data.runParent && byId.has(root.data.runParent)) root = byId.get(root.data.runParent)!;
  const plain = !root.data.plan && !root.data.runParent && !root.data.round;
  const block = plain ? resultGrid(family.map(tile), view, root.data.request?.refIds.length ? root.data.w + LINEAGE_GAP : 0) : branch(root);
  const first = plain ? family[0] : root;
  let x = first.position.x;
  let y = first.position.y + first.data.h / 2 - block.h / 2;
  if (plain) y = Math.min(...family.map((n) => n.position.y));
  if (initial) {
    const { refs, center } = initial;
    x = refs.length ? referenceRight(nodes, refs) + LINEAGE_GAP : center.x - block.w / 2;
    y = (refs.length ? refs.reduce((sum, n) => sum + n.position.y + n.data.h / 2, 0) / refs.length : center.y) - block.h / 2;
  }
  const taken = [...nodes, ...uploads].filter((n) => !block.positions.has(n.id)).map(boxOf);
  // Keep a plan aligned with its reference even if a taller result makes
  // the tree outgrow the space between two earlier pieces of work.
  const beside = root.data.plan && root.data.request?.refIds.length;
  const origin = settle({ x, y, w: block.w, h: block.h }, taken, beside ? "x" : "y");
  useBoard.setState({ nodes: move(nodes, block, origin) });
}

export function tidyBoard(view: Size) {
  const { nodes, edges, uploads, refIds } = useBoard.getState();
  const previous = placements(nodes);
  if (!nodes.length) return previous;
  const block = arrangeBoard(nodes, edges, view, refIds.length <= MAX_REFS ? refIds : undefined);
  const origin = settle({
    x: Math.min(...nodes.map((n) => n.position.x)), y: Math.min(...nodes.map((n) => n.position.y)),
    w: block.w, h: block.h,
  }, uploads.map(boxOf));
  const arranged = move(nodes, block, origin, true);
  if (arranged.some((n, i) => n !== nodes[i])) useBoard.setState({ nodes: arranged });
  return previous;
}
