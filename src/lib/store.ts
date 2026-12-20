"use client";

import type { Edge, Node, OnEdgesChange, OnNodesChange, Viewport } from "@xyflow/react";
import { create } from "zustand";
import { isAttachment, releaseBlob, stageBlob, type StoredMedia } from "./blobs";
import { recordDelete, recordMove, recordPaste, replay, withoutEntrance, type History, type Positions } from "./history";
import { collectOrphans, loadBoard, NewerBoard, saveBoard, saveOnExit } from "./persistence";
import type { PromptPart } from "./prompt";
import { planSize } from "./image-utils";
import { DEFAULT_MODEL_KEY, type Aspect, type Provider, type Quality } from "./models";

/** Everything needed to run (or re-run) the generation behind a node. */
export type NodeRequest = {
  modelKey: string;
  modelLabel: string;
  prompt: string;
  aspect: Aspect;
  quality: Quality;
  transparent: boolean;
  refIds: string[];
};

/** The next round to start once an image is ready, or the current round on a plan. */
export type Round = {
  brief: string;
  /** Optional directions starting at round two. Empty entries inherit the original brief. */
  directions?: string[];
  reviewPrompts?: boolean;
  writer: string;
  count: number;
  level: number;
  remaining: number;
};

export type ImageData = {
  runId?: string;
  // Lineage within a run survives removal of a React Flow edge.
  runParent?: string;
  manuallyPlaced?: boolean;
  tidied?: boolean;
  round?: Round;
  status: "ready" | "loading" | "error";
  w: number;
  h: number;
  blobId?: string;
  name?: string;
  request?: NodeRequest;
  startedAt?: number;
  /** What a loading node is waiting on before its image request is in flight. */
  stage?: "prompting" | "review" | "queued" | "retrying";
  error?: string;
  /** Any text the model returned alongside the image. */
  note?: string;
  plan?: PlanInfo;
};

/** A fan-out's planning step: one model turning a direction into prompts for another. */
export type PlanInfo = {
  brief: string;
  /** Model id that writes the prompts. */
  writer: string;
  /** Label of the image model the prompts are sent to. */
  imageModel: string;
  count: number;
  /** 1 for a fan-out started from the composer, 2 for one branching from its results, and so on. */
  level?: number;
  /** The prompt behind the image this plan branches from, when it is not the first level. */
  parentPrompt?: string;
  /** What the writer produced, in the same order as the variants. */
  prompts?: string[];
  names?: string[];
  review?: "pending";
  /** Keys keep the writer's labels attached to unchanged prompts after rows move. */
  draft?: { key: number; text: string }[];
};

/** "plan" nodes reuse the same data shape, with `plan` set and no image. */
export type ImageNode = Node<ImageData, "image" | "plan">;

export type BoardSettings = {
  background: "ascii" | "still" | "dots";
  scroll: "auto" | "mouse" | "trackpad";
  showFps: boolean;
  showHints: boolean;
  showMap: boolean;
  providersOff: Provider[];
  modelKey: string;
  aspect: Aspect;
  quality: Quality;
  count: number;
  transparent: boolean;
  /** Overlay every generated image with the prompt that made it. */
  showPrompts: boolean;
  /** Treat the composer text as a direction and write a separate prompt per variant. */
  fanOut: boolean;
  fanCount: number;
  /** How many levels a fan-out goes: 2 fans out again from every result. */
  fanDepth: number;
  reviewPrompts: boolean;
};

export type Run = { id: string; label: string; total: number; stopped?: boolean };

type State = {
  loadError?: boolean;
  saveStatus: "saved" | "saving" | "error" | "conflict";
  runs: Run[];
  uploads: ImageNode[];
  hydrated: boolean;
  nodes: ImageNode[];
  edges: Edge[];
  viewport?: Viewport;
  history: History;
  refsLocked: boolean;
  selectedIds: string[];
  /** Ready images in prompt order, independent of selection while locked. */
  refIds: string[];
  /** Derived selection & review state so HUD components and tiles avoid scanning all nodes. */
  soleSelectedId: string | null;
  soleSelectedPlanId: string | null;
  hasPendingReview: boolean;
  prompt: PromptPart[];
  /** A problem to show in the composer, such as a failed fan-out. */
  notice?: string;
  settings: BoardSettings;

  hydrate: () => Promise<void>;
  onNodesChange: OnNodesChange<ImageNode>;
  onEdgesChange: OnEdgesChange;
  setViewport: (viewport: Viewport) => void;
  addNodes: (nodes: ImageNode[], edges?: Edge[], select?: boolean) => void;
  patchNode: (id: string, data: Partial<ImageData>) => void;
  removeNodes: (ids: string[], prepared?: Map<string, StoredMedia | undefined>) => void;
  recordPositions: (kind: "move" | "tidy", start: Positions) => void;
  applyHistory: (redo: boolean) => void;
  toggleLock: () => void;
  setReferences: (ids: string[]) => void;
  setNotice: (notice?: string) => void;
  settleEdges: (targetId: string) => void;
  select: (ids: string[]) => void;
  setPrompt: (prompt: PromptPart[]) => void;
  setSettings: (settings: Partial<BoardSettings>) => void;
};

export const generationBlocked = (state: State) =>
  state.saveStatus === "conflict" ? "Reload the newer board to generate." : undefined;

const SETTINGS_KEY = "sticker-canvas:settings";

const DEFAULT_SETTINGS: BoardSettings = {
  background: "ascii",
  scroll: "auto",
  showFps: true,
  showHints: true,
  showMap: true,
  providersOff: [],
  modelKey: DEFAULT_MODEL_KEY,
  aspect: "auto",
  quality: "auto",
  count: 1,
  transparent: false,
  showPrompts: false,
  fanOut: false,
  fanCount: 6,
  fanDepth: 1,
  reviewPrompts: false,
};

function derivedNodeState(nodes: ImageNode[]) {
  let selectedCount = 0;
  let sole: ImageNode | undefined;
  let hasPendingReview = false;
  for (const n of nodes) {
    if (n.selected) {
      selectedCount++;
      sole = n;
    }
    if (n.data.plan?.review === "pending") hasPendingReview = true;
  }
  const soleSelectedId = selectedCount === 1 ? sole!.id : null;
  const soleSelectedPlanId = selectedCount === 1 && sole!.type === "plan" && sole!.data.plan ? sole!.id : null;
  return { soleSelectedId, soleSelectedPlanId, hasPendingReview };
}

// Reviews and retries can resume after reload, when move history is gone.
function markPlaced(nodes: ImageNode[], moved: Set<string>) {
  return nodes.map((n) => n.data.runId && moved.has(n.id) && !n.data.manuallyPlaced
    ? { ...n, data: { ...n.data, manuallyPlaced: true, tidied: undefined } }
    : n);
}

function referencesForSelection(state: State, nodes: ImageNode[]) {
  // Keep tracking click order while locked so unlocking follows the current selection.
  const selectedIds = selectionOrder(state.selectedIds, nodes);
  const derived = derivedNodeState(nodes);
  if (!state.refsLocked) return { selectedIds, refIds: selectedIds, ...derived };
  const live = new Set(nodes.filter((n) => n.data.status === "ready" && n.data.blobId).map((n) => n.id));
  const refIds = state.refIds.every((id) => live.has(id)) ? state.refIds : state.refIds.filter((id) => live.has(id));
  return { selectedIds, refIds, ...derived };
}

function insertNodes(state: State, added: ImageNode[], select: boolean, attached: ImageNode[] = []) {
  // Composer attachments extend the current selection. A canvas drop or paste replaces it.
  const replace = select && attached.length !== added.length;
  const previous = replace ? state.nodes.map((n) => n.selected ? { ...n, selected: false } : n) : state.nodes;
  const nodes = [...previous, ...(select ? added.map((n) => ({ ...n, selected: true })) : added)];
  const selection = referencesForSelection(state, nodes);
  if (state.refsLocked && attached.length) selection.refIds = [...selection.refIds, ...attached.map((n) => n.id)];
  return { nodes, ...selection };
}

function selectionOrder(previous: string[], nodes: ImageNode[]): string[] {
  const selected = new Set(nodes.filter((n) => n.selected && n.data.status === "ready" && n.data.blobId).map((n) => n.id));
  const kept = previous.filter((id) => selected.has(id));
  const added = [...selected].filter((id) => !kept.includes(id));
  return added.length || kept.length !== previous.length ? [...kept, ...added] : previous;
}

/**
 * Plan cards saved before they recorded their prompts can be filled in from
 * the board itself: the variants they point at hold the prompts, and the image
 * they hang off holds the prompt they built on.
 */
function describePlans(nodes: ImageNode[], edges: Edge[]): ImageNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const levelOf = (planId: string, guard = 0): number => {
    const source = edges.find((e) => e.target === planId)?.source;
    const above = source && edges.find((e) => e.target === source && byId.get(e.source)?.data.plan)?.source;
    return above && guard < 10 ? levelOf(above, guard + 1) + 1 : 1;
  };

  return nodes.map((node) => {
    const plan = node.data.plan;
    if (!plan || plan.prompts || node.data.status !== "ready") return node;
    const prompts = edges
      .filter((e) => e.source === node.id)
      .map((e) => byId.get(e.target)?.data.request?.prompt)
      .filter((prompt): prompt is string => Boolean(prompt));
    if (!prompts.length) return node;

    const sourceId = edges.find((e) => e.target === node.id)?.source;
    const parentPrompt = sourceId ? byId.get(sourceId)?.data.request?.prompt : undefined;
    return {
      ...node,
      data: {
        ...node.data,
        ...planSize(prompts.length, parentPrompt !== undefined),
        plan: { ...plan, prompts, count: prompts.length, parentPrompt, level: levelOf(node.id) },
      },
    };
  });
}

// An unwritten variant has no image prompt to retry. Older boards stored the
// direction on the placeholder, so recover that request on its plan instead.
function interrupted(nodes: ImageNode[], edges: Edge[]) {
  const pending = new Map(nodes.filter((n) => n.data.stage === "prompting").map((n) => [n.id, n]));
  const restored = nodes.filter((n) => !pending.has(n.id)).map((node): ImageNode => {
    if (node.data.status !== "loading" || node.data.stage === "review") return node;
    const data: ImageData = {
      ...node.data, status: "error", stage: undefined, startedAt: undefined, error: "Interrupted. Retry to run it again.",
    };
    if (data.plan) {
      const { brief, writer, count, level } = data.plan;
      const children = edges.filter((e) => e.source === node.id && pending.has(e.target));
      data.request ??= pending.get(children[0]?.target)?.data.request;
      data.round ??= { brief, writer, count, level: level ?? 1, remaining: 1 };
      if (children.length) data.plan = { ...data.plan, count: children.length };
    }
    return { ...node, data };
  });
  return {
    nodes: restored,
    edges: edges.filter((e) => !pending.has(e.target) && !pending.has(e.source))
      .map((e) => ({ ...withoutEntrance(e), animated: false, selected: false, selectable: false, deletable: false })),
  };
}

let revision = 0;
let loading = false;

// A closing draft can be promoted without a BroadcastChannel notification.
// Read the board metadata only, leaving image bytes in IndexedDB.
export async function checkRevision() {
  if (useBoard.getState().saveStatus === "conflict") return;
  const saved = await loadBoard();
  if ((saved?.revision ?? 0) !== revision) useBoard.setState({ saveStatus: "conflict" });
}

// Parents precede their children. Walk through finished ancestors to reach
// active grandchildren without cancelling independent branches.
export function pendingBranches(nodes: ImageNode[], ids: Iterable<string>) {
  const branches = new Set(ids);
  return nodes.filter(({ id, data }) => {
    if (data.runParent && branches.has(data.runParent)) branches.add(id);
    return branches.has(id) && data.status === "loading";
  });
}

export const useBoard = create<State>((setState, getState) => ({
  hydrated: false,
  saveStatus: "saved",
  runs: [],
  uploads: [],
  nodes: [],
  edges: [],
  history: { past: [], future: [] },
  refsLocked: false,
  selectedIds: [],
  refIds: [],
  soleSelectedId: null,
  soleSelectedPlanId: null,
  hasPendingReview: false,
  prompt: [],
  settings: DEFAULT_SETTINGS,

  hydrate: async () => {
    if (getState().hydrated || loading) return;
    loading = true;
    setState({ loadError: false });
    try {
      const saved = await loadBoard();
      let settings = DEFAULT_SETTINGS;
      try {
        settings = { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}") };
      } catch {}
      const edges = saved?.edges ?? [];
      const board = interrupted(describePlans(saved?.nodes ?? [], edges), edges);
      revision = saved?.revision ?? 0;
      setState({ hydrated: true, settings, viewport: saved?.viewport, ...board, ...derivedNodeState(board.nodes) });
      void collectOrphans().catch(() => getState().setNotice("Couldn’t clean up unused images."));
    } catch {
      setState({ loadError: true });
    } finally {
      loading = false;
    }
  },

  onNodesChange: (changes) => {
    const removed = changes.getByType("remove").map((change) => change.id);
    if (removed.length) getState().removeNodes(removed);
    setState((state) => {
      // React Flow reports keyboard moves here as well as drags.
      const moved = changes.getByType("position").filter((change) => change.position);
      const updated = changes.applyTo(state.nodes);
      const nodes = moved.length ? markPlaced(updated, new Set(moved.map((change) => change.id))) : updated;
      return { nodes, ...referencesForSelection(state, nodes) };
    });
  },

  onEdgesChange: (changes) => setState((state) => ({ edges: changes.applyTo(state.edges) })),

  setViewport: (viewport) =>
    setState((state) => {
      const current = state.viewport;
      if (current && current.x === viewport.x && current.y === viewport.y && current.zoom === viewport.zoom) {
        return state;
      }
      return { viewport };
    }),

  addNodes: (added, edges = [], select = false) =>
    setState((state) => ({ ...insertNodes(state, added, select), edges: [...state.edges, ...edges] })),

  patchNode: (id, data) =>
    setState((state) => {
      const nodes = state.nodes.map((n) => (n.id === id ? { ...n, data: { ...n.data, ...data } } : n));
      return { nodes, ...referencesForSelection(state, nodes) };
    }),

  removeNodes: (ids, prepared) =>
    setState((state) => {
      const gone = new Set(ids);
      for (const node of pendingBranches(state.nodes, ids)) gone.add(node.id);
      // No prompt-writing call is needed once its last variant is gone.
      const waiting = new Set(state.nodes.filter((n) => n.data.stage === "prompting" && !gone.has(n.id))
        .map((n) => n.data.runParent));
      const images = new Map<string, StoredMedia>();
      for (const node of state.nodes) {
        if (node.data.plan && node.data.status === "loading" && !waiting.has(node.id)) gone.add(node.id);
        if (gone.has(node.id) && node.data.blobId) {
          const media = prepared?.get(node.data.blobId);
          releaseBlob(node.data.blobId);
          if (media) images.set(node.data.blobId, media);
        }
      }
      const nodes = state.nodes.filter((n) => !gone.has(n.id));
      return {
        nodes,
        edges: state.edges.filter((e) => !gone.has(e.source) && !gone.has(e.target)),
        history: recordDelete(state.history, state, gone, images),
        ...referencesForSelection(state, nodes),
      };
    }),

  recordPositions: (kind, start) => setState((state) => ({
    history: recordMove(state.history, state.nodes, kind, start),
  })),

  applyHistory: (redo) => setState((state) => {
    const result = replay(state, redo);
    return result ? { ...result, ...referencesForSelection({ ...state, ...result }, result.nodes) } : state;
  }),

  toggleLock: () => setState((state) => ({
    refsLocked: !state.refsLocked,
    refIds: state.selectedIds,
  })),

  setReferences: (ids) => {
    if (getState().refsLocked) setState({ refIds: ids });
    else getState().select(ids);
  },

  setNotice: (notice) => setState({ notice }),

  settleEdges: (targetId) =>
    setState((state) => ({
      edges: state.edges.map((e) => (e.target === targetId && e.animated ? { ...withoutEntrance(e), animated: false } : e)),
    })),

  select: (ids) =>
    setState((state) => {
      const wanted = new Set(ids);
      const nodes = state.nodes.map((n) => (n.selected === wanted.has(n.id) ? n : { ...n, selected: wanted.has(n.id) }));
      // Honour the caller's order rather than board order.
      const ready = ids.filter((id) => {
        const data = nodes.find((n) => n.id === id)?.data;
        return data?.status === "ready" && data.blobId;
      });
      return { nodes, selectedIds: ready, refIds: state.refsLocked ? state.refIds : ready, ...derivedNodeState(nodes) };
    }),

  setPrompt: (prompt) => setState({ prompt }),

  setSettings: (patch) =>
    setState((state) => {
      const settings = { ...state.settings, ...patch };
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
      return { settings };
    }),
}));

let timer: ReturnType<typeof setTimeout> | undefined;
let dirty = false;
let saving = false;
let flushAgain = false;
const channel = typeof window !== "undefined" && "BroadcastChannel" in window ? new BroadcastChannel("sticker-canvas") : null;

if (channel) {
  channel.onmessage = ({ data }) => {
    if (useBoard.getState().hydrated && data > revision) useBoard.setState({ saveStatus: "conflict" });
  };
}

/** Clipboard snapshots own their bytes, so the whole paste can be one undoable edit. */
export function addPaste(added: ImageNode[], images: Map<string, StoredMedia>, attach = false) {
  for (const [id, media] of images) stageBlob(id, media.blob, media.thumb);
  useBoard.setState((state) => {
    const inserted = insertNodes(state, added, true, attach ? added : []);
    return { ...inserted, history: recordPaste(state.history, inserted.nodes, added, images, attach), notice: undefined };
  });
}

// A File can still be copying into IndexedDB when the browser tears down
// its tab. Commit the batch before offering it as a ready reference.
export function addUploads(nodes: ImageNode[]) {
  const board = useBoard.getState();
  useBoard.setState({ uploads: [...board.uploads, ...nodes] });
  if (board.saveStatus === "conflict") return publishUploads(board.uploads.length + nodes.length);
  dirty = true;
  void flushBoard();
}

function publishUploads(count: number) {
  if (!count) return;
  useBoard.setState((state) => {
    const added = state.uploads.slice(0, count);
    const attached = added.filter((n) => n.data.blobId && isAttachment(n.data.blobId));
    return { ...insertNodes(state, added, true, attached), uploads: state.uploads.slice(count) };
  });
}

function snapshot({ nodes, uploads, edges, viewport }: State) {
  return {
    viewport,
    edges: edges.map(withoutEntrance),
    nodes: [...nodes, ...uploads].map(({ id, type, position, data }) => ({ id, type, position, data })),
  };
}

export function closeBoard(event: PageTransitionEvent) {
  const state = useBoard.getState();
  if (event.persisted) return void flushBoard();
  if (!state.hydrated || (!dirty && !saving) || state.saveStatus === "conflict") return;
  clearTimeout(timer);
  void saveOnExit(snapshot(state), revision).catch(() => useBoard.setState({ saveStatus: "error" }));
}

export async function flushBoard() {
  clearTimeout(timer);
  const { hydrated, saveStatus, uploads } = useBoard.getState();
  if (!hydrated || !dirty || saveStatus === "conflict") return;
  if (saving) {
    flushAgain = true;
    return;
  }
  saving = true;
  dirty = false;
  useBoard.setState({ saveStatus: "saving" });
  try {
    await saveBoard(snapshot(useBoard.getState()), revision);
    revision++;
    channel?.postMessage(revision);
    if (!dirty && useBoard.getState().saveStatus !== "conflict") useBoard.setState({ saveStatus: "saved" });
  } catch (error) {
    dirty = true;
    if (useBoard.getState().saveStatus !== "conflict") {
      useBoard.setState({ saveStatus: error instanceof NewerBoard ? "conflict" : "error" });
    }
  } finally {
    // On failure keep the files available in memory so Retry save can commit them.
    publishUploads(useBoard.getState().saveStatus === "conflict" ? useBoard.getState().uploads.length : uploads.length);
    saving = false;
    if (flushAgain) {
      flushAgain = false;
      void flushBoard();
    }
  }
}

useBoard.subscribe((state, previous) => {
  if (!previous.hydrated || state.saveStatus === "conflict" || state.uploads.length < previous.uploads.length) return;
  if (state.edges === previous.edges && state.viewport === previous.viewport) {
    // Selection and React Flow measurements are local to this tab.
    if (state.nodes === previous.nodes || (state.nodes.length === previous.nodes.length && state.nodes.every((n, i) => {
      const before = previous.nodes[i];
      return n.id === before.id && n.position === before.position && n.data === before.data;
    }))) return;
  }
  dirty = true;
  if (state.saveStatus !== "saving") useBoard.setState({ saveStatus: "saving" });
  clearTimeout(timer);
  // Start saving structural edits before the next paint. A tab can close
  // before the debounce expires or without delivering a pagehide event.
  if (document.hidden || state.nodes.length !== previous.nodes.length) queueMicrotask(flushBoard);
  else timer = setTimeout(flushBoard, 400);
});
