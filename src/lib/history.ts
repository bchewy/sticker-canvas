import type { Edge } from "@xyflow/react";
import { shallow } from "zustand/shallow";
import { releaseBlob, stageBlob, type StoredMedia } from "./blobs";
import { boxOf, overlaps, placement, settle } from "./layout";
import { MAX_REFS } from "./models";
import type { ImageNode } from "./store";

type Board = { nodes: ImageNode[]; edges: Edge[]; uploads: ImageNode[]; refsLocked: boolean; refIds: string[] };
export type Positions = Map<string, ReturnType<typeof placement>>;
type Move = { kind: "move" | "tidy"; before: Positions; after: Positions };
type ImageEdit = ({ kind: "delete" } | { kind: "paste"; attach: boolean }) & {
  nodes: [number, ImageNode][];
  edges: [number, Edge][];
  images: Map<string, StoredMedia>;
  references: [number, string][];
};
type Step = (Move | ImageEdit) & { existing: Map<string, ReturnType<typeof boxOf>> };
export type History = { past: Step[]; future: Step[] };
const HISTORY_LIMIT = 50;

function record(history: History, nodes: ImageNode[], edit: Move | ImageEdit): History {
  const step = { ...edit, existing: new Map(nodes.map((n) => [n.id, boxOf(n)])) };
  return { past: [...history.past, step].slice(-HISTORY_LIMIT), future: [] };
}

export function recordMove(history: History, nodes: ImageNode[], kind: Move["kind"], start: Positions) {
  const before: Positions = new Map();
  const after: Positions = new Map();
  for (const node of nodes) {
    const { id, position } = node;
    const from = start.get(id);
    if (!from || (from.position.x === position.x && from.position.y === position.y &&
      from.manuallyPlaced === node.data.manuallyPlaced && from.tidied === node.data.tidied)) continue;
    before.set(id, from);
    after.set(id, placement(node));
  }
  return before.size ? record(history, nodes, { kind, before, after }) : history;
}

export function withoutEntrance(edge: Edge): Edge {
  if (edge.className !== "edge-enter") return edge;
  const copy = { ...edge };
  delete copy.className;
  return copy;
}

export function recordPaste(history: History, nodes: ImageNode[], added: ImageNode[], images: Map<string, StoredMedia>, attach: boolean) {
  const start = nodes.length - added.length;
  return record(history, nodes, {
    kind: "paste", attach, nodes: added.map((node, i) => [start + i, node]), edges: [], images, references: [],
  });
}

export function recordDelete(history: History, board: Board, gone: Set<string>, images: Map<string, StoredMedia>) {
  const nodes: ImageEdit["nodes"] = [];
  const edges: ImageEdit["edges"] = [];
  const restore = new Set<string>();
  board.nodes.forEach(({ id, type, data, position }, index) => {
    // Review slots have no active job. They belong to a saved, editable plan.
    if (!gone.has(id) || (data.status === "loading" && data.stage !== "review")) return;
    nodes.push([index, { id, type, data, position }]);
    restore.add(id);
  });
  if (!nodes.length) return history;
  board.edges.forEach((edge, index) => {
    if (restore.has(edge.source) || restore.has(edge.target)) edges.push([index, withoutEntrance(edge)]);
  });
  const references: ImageEdit["references"] = [];
  if (board.refsLocked) board.refIds.forEach((id, index) => {
    if (restore.has(id)) references.push([index, id]);
  });
  return record(history, board.nodes, { kind: "delete", nodes, edges, images, references });
}

// Reserve unchanged targets first. New work and taller results may need
// extra space, but deliberate overlaps on the old board should survive.
function place(nodes: ImageNode[], uploads: ImageNode[], positions: Positions, existing: Step["existing"]) {
  const placed = nodes.map((node) => {
    const target = positions.get(node.id);
    if (!target) return node;
    const { position, manuallyPlaced, tidied } = target;
    const data = manuallyPlaced === node.data.manuallyPlaced && tidied === node.data.tidied
      ? node.data : { ...node.data, manuallyPlaced, tidied };
    return { ...node, position, data };
  });

  // Compare both tiles at the requested end of the edit, before settling either.
  const boxes = [...placed, ...uploads].map((node) => {
    const target = positions.get(node.id);
    const old = target ? { ...target.position, w: target.w, h: target.h } : existing.get(node.id);
    return { id: node.id, box: boxOf(node), old, target };
  });
  const changed = boxes.filter(({ box, old, target }) => !target &&
    (!old || old.x !== box.x || old.y !== box.y || old.w !== box.w || old.h !== box.h));
  const blocked = new Set<string>();
  for (const { id, box, old, target } of boxes) {
    if (!target || !old) continue;
    const obstacles = box.w > old.w || box.h > old.h ? boxes : changed;
    if (obstacles.some((b) => b.id !== id && overlaps(box, b.box) && (!b.old || !overlaps(old, b.old)))) {
      blocked.add(id);
    }
  }
  if (!blocked.size) return placed;
  const taken = [...placed.filter((n) => !blocked.has(n.id)), ...uploads].map(boxOf);
  return placed.map((node) => {
    if (!blocked.has(node.id)) return node;
    const box = settle(boxOf(node), taken);
    taken.push(box);
    return { ...node, position: { x: box.x, y: box.y } };
  });
}

export function replay(board: Board & { history: History }, redo: boolean) {
  const { past, future } = board.history;
  const step = (redo ? future : past).at(-1);
  if (!step) return;
  const history = redo
    ? { past: [...past, step], future: future.slice(0, -1) }
    : { past: past.slice(0, -1), future: [...future, step] };
  if ("before" in step) {
    return { history, nodes: place(board.nodes, board.uploads, redo ? step.after : step.before, step.existing) };
  }

  // Undoing a paste removes a batch. Redoing it restores that same batch.
  const removing = step.kind === "delete" ? redo : !redo;
  if (removing) {
    const targets = new Map(step.nodes.map(([, n]) => [n.id, n.data]));
    const incident = (e: Edge) => targets.has(e.source) || targets.has(e.target);
    // Replaying placement flags can recreate identical data. A retry or
    // new branch, however, can change a restored node without an undo step.
    if (board.nodes.some((n) => targets.has(n.id) && !shallow(targets.get(n.id), n.data)) ||
        board.edges.some((e) => incident(e) && !step.edges.some(([, old]) => old.id === e.id))) {
      const operation = redo ? "redo delete" : "undo paste";
      return {
        history: { past: redo ? past : past.slice(0, -1), future: [] }, nodes: board.nodes,
        notice: `Can’t ${operation}. These images have changed.`,
      };
    }
    for (const id of step.images.keys()) releaseBlob(id);
    return { history, nodes: board.nodes.filter((n) => !targets.has(n.id)), edges: board.edges.filter((e) => !incident(e)) };
  }

  // Insertion order determines branch traversal, reference order and plan rows.
  const replace = step.kind === "paste" && !step.attach;
  const nodes = board.nodes.map((node) => replace && node.selected ? { ...node, selected: false } : node);
  const edges = board.edges.slice();
  const positions: Positions = new Map();
  for (const [index, node] of step.nodes) {
    // A plan may already have been approved after a single review slot was deleted.
    if (node.data.stage === "review" && !nodes.some((n) => n.id === node.data.runParent && n.data.plan?.review === "pending")) continue;
    nodes.splice(index, 0, step.kind === "paste" ? { ...node, selected: true } : node);
    positions.set(node.id, placement(node));
  }
  const live = new Map(nodes.map((n) => [n.id, n]));
  for (const [index, edge] of step.edges) {
    const target = live.get(edge.target);
    if (target && live.has(edge.source)) {
      edges.splice(index, 0, { ...edge, selected: false, animated: edge.animated && target.data.status === "loading" });
    }
  }
  for (const [id, media] of step.images) stageBlob(id, media.blob, media.thumb, "history");
  const refIds = board.refIds.slice();
  if (board.refsLocked && step.kind === "paste" && step.attach) {
    refIds.push(...step.nodes.map(([, node]) => node.id));
  } else if (board.refsLocked) {
    for (const [index, id] of step.references) {
      if (refIds.length >= MAX_REFS) break;
      if (!refIds.includes(id)) refIds.splice(index, 0, id);
    }
  }
  return { history, nodes: place(nodes, board.uploads, positions, step.existing), edges, refIds };
}
