"use client";

import type { ExpandResponse } from "@/app/api/expand/route";
import { useKeys } from "./api-keys";
import { getBlob, stageBlob } from "./blobs";
import { references, requestBody, retryTotal, transparentRequest, type Generation } from "./generation";
import { fromBase64, NODE_WIDTH, nodeSize, planSize, prepareImage } from "./image-utils";
import { boxOf, GAP, layoutRun, settle, type Point } from "./layout";
import { describePrompt, promptFromRequest } from "./prompt";
import { recordCharges } from "./ledger";
import { aspectRatio, isGoogle, type GenerateRequest, type GenerateResponse, type Provider } from "./models";
import { addUploads, checkRevision, generationBlocked, useBoard, type ImageNode, type NodeRequest, type Round, type Run } from "./store";

const PASSWORD_KEY = "sticker-canvas:password";
const newId = () => crypto.randomUUID();
const find = (id: string) => useBoard.getState().nodes.find((n) => n.id === id);
function message(error: unknown) {
  if (error instanceof TypeError && error.message === "Failed to fetch") return "Interrupted. Check your connection and retry.";
  return error instanceof Error ? error.message : "Request failed.";
}

/** fetch() that carries the optional access password and asks for it on a 401. */
export async function api(path: string, init: RequestInit = {}, beforeSend?: () => Promise<void>): Promise<Response> {
  const send = async () => {
    if (beforeSend) await beforeSend();
    const blocked = generationBlocked(useBoard.getState());
    if (init.method === "POST" && blocked) throw new Error(blocked);
    init.signal?.throwIfAborted();
    return fetch(path, {
      ...init,
      headers: { ...init.headers, "x-canvas-password": localStorage.getItem(PASSWORD_KEY) ?? "" },
    });
  };

  let response = await send();
  if (response.status === 401) {
    const password = window.prompt("This canvas is password protected. Enter the password:");
    if (password) {
      localStorage.setItem(PASSWORD_KEY, password);
      response = await send();
    }
  }
  return response;
}

export async function addImageFiles(files: File[], at: Point) {
  const decoded = await Promise.all(files.map((file) => prepareImage(file).catch(() => null)));
  const board = useBoard.getState();
  const taken = [...board.nodes, ...board.uploads].map(boxOf);
  const nodes: ImageNode[] = [];
  const failed: string[] = [];
  let x = at.x - (files.length * NODE_WIDTH + (files.length - 1) * GAP) / 2;

  files.forEach((file, index) => {
    const prepared = decoded[index];
    if (!prepared) {
      failed.push(file.name);
      return;
    }
    const size = nodeSize(prepared.ratio);
    const box = settle({ x, y: at.y - size.h / 2, ...size }, taken);
    const blobId = newId();
    stageBlob(blobId, file, prepared.thumb);
    taken.push(box);
    x = box.x + box.w + GAP;
    nodes.push({ id: newId(), type: "image", position: { x: box.x, y: box.y }, data: { status: "ready", name: file.name, blobId, ...size } });
  });

  if (nodes.length) addUploads(nodes);
  board.setNotice(failed.length ? `Couldn’t open ${failed.join(", ")}.` : undefined);
}

const controllers = new Map<string, AbortController>();

// Both toolbar and keyboard deletion go through the board. A deleted job can
// also be awaiting an IndexedDB read, a queue slot or a response body.
useBoard.subscribe((state, previous) => {
  if (state.nodes.length >= previous.nodes.length) return;
  const live = new Set(state.nodes.map((n) => n.id));
  for (const [id, controller] of controllers) {
    if (!live.has(id)) controller.abort();
  }
});

export function stopRun(runId: string) {
  const board = useBoard.getState();
  const pending = board.nodes.filter((n) => n.data.runId === runId && (n.data.status === "loading" || n.data.plan?.review === "pending"));
  board.removeNodes(pending.map((n) => n.id));
  useBoard.setState({ runs: board.runs.map((run) => run.id === runId ? { ...run, stopped: true } : run) });
}

function showRun(run: Run) {
  useBoard.setState(({ runs, nodes }) => ({
    runs: [run, ...runs.filter((r) => r.id !== run.id && nodes.some((n) => n.data.runId === r.id && n.data.status !== "ready"))],
    notice: undefined,
  }));
}

// How a new batch arrives on the canvas (see "Batch entrance" in globals.css).
// "full" is a run the user just started; "quiet" is a later round the system adds.
// The classes are never stored: saving and undo keep only id, type, position and
// data, so a reloaded or restored tile appears without them.
type Entrance = "full" | "quiet" | undefined;
let burst = { at: 0, count: 0 };

/** At most 20 tiles enter with motion in any 400ms burst. The rest appear at once. */
function entrance(count: number, later = false): Entrance {
  const now = performance.now();
  if (now - burst.at > 400) burst = { at: now, count: 0 };
  burst.count += count;
  if (burst.count > 20) return undefined;
  return later ? "quiet" : "full";
}

/** The plan card leads at step 0; tiles follow, and the fifth onward arrive together. */
function enterClass(enter: Entrance, step = 0) {
  if (!enter) return undefined;
  if (enter === "quiet") return "tile-enter-quiet";
  return step ? `tile-enter enter-${Math.min(step, 5)}` : "tile-enter";
}

function connect(source: string, target: string, enter?: Entrance) {
  return {
    id: `${source}->${target}`, source, target, animated: true, selectable: false, deletable: false,
    className: enter ? "edge-enter" : undefined,
  };
}

function variants(runId: string, request: NodeRequest, count: number, refs: ImageNode[], plan?: ImageNode, enter?: Entrance, name?: string) {
  const ratio = refs.length ? refs[0].data.w / refs[0].data.h : 1;
  const size = nodeSize(aspectRatio(request.aspect, ratio));
  const round = plan?.data.round;
  const next = round && round.remaining > 1 ? { ...round, remaining: round.remaining - 1, level: round.level + 1 } : undefined;
  const nodes = Array.from({ length: count }, (_, index): ImageNode => ({
    id: newId(), type: "image", position: { x: 0, y: 0 }, className: enterClass(enter, plan ? index + 1 : index),
    data: {
      ...size, runId, name, runParent: plan?.id, round: next, status: "loading",
      // Until expansion succeeds, there is no valid image request to retry.
      request: plan ? undefined : request, stage: plan ? "prompting" : "queued",
    },
  }));
  const sources = plan ? [plan] : refs;
  useBoard.getState().addNodes(nodes, nodes.flatMap((n) => sources.map((source) => connect(source.id, n.id, enter))));
  return nodes.map((n) => n.id);
}

function start(
  request: NodeRequest, count: number, total: number, center: Point, { round, name }: { round?: Round; name?: string } = {},
) {
  if (generationBlocked(useBoard.getState())) return [];
  try {
    const refs = references(request);
    const runId = newId();
    showRun({ id: runId, label: name ?? request.prompt, total });
    const ids = round ? addPlan(runId, request, round, refs, center) : variants(runId, request, count, refs, undefined, entrance(count), name);
    if (!round) {
      layoutRun(ids[0], ids, { refs, center });
      for (const id of ids) void draw(id);
    }
    return [...refs.map((ref) => ref.id), ...ids];
  } catch (error) {
    useBoard.getState().setNotice(message(error));
    return [];
  }
}

export function startGeneration(config: Generation, center: Point) {
  const { model, writer, count, rounds, total, refIds, aspect, quality, transparent, error } = config;
  const board = useBoard.getState();
  const { text, missing } = describePrompt(board.prompt, refIds);
  const prompt = text.trim();
  if (!model || !prompt || error || missing.length) return [];
  const request = { modelKey: model.key, modelLabel: model.label, prompt, aspect, quality, transparent, refIds };
  const round = writer ? {
    brief: prompt, writer, count, remaining: rounds, level: 1, directions: config.directions, reviewPrompts: config.reviewPrompts,
  } : undefined;
  const ids = start(request, count, total, center, { round });
  if (ids.length) board.setPrompt([]);
  return ids;
}

export function reusePrompt(text: string, refIds: string[] = []) {
  const board = useBoard.getState();
  const draft = promptFromRequest(text, refIds);
  // A prompt with numbered images only makes sense with its original inputs.
  // Deleted inputs remain visibly missing in the editor until replaced.
  if (draft.some((part) => typeof part !== "string")) {
    board.setReferences(refIds.filter((id) => find(id)?.data.blobId));
  }
  board.setPrompt(draft);
  document.getElementById("canvas-prompt")?.focus({ preventScroll: true });
}

export function generateTransparent(id: string) {
  const source = find(id);
  if (source?.data.status !== "ready" || !source.data.blobId) return [];
  return start(transparentRequest(id), 1, 1, source.position, { name: "Transparent" });
}

export function regenerate(node: ImageNode) {
  if (!node.data.request) return [];
  return start(node.data.request, 1, 1, {
    x: node.position.x + node.data.w / 2, y: node.position.y + node.data.h * 1.5 + GAP,
  });
}

function addPlan(runId: string, request: NodeRequest, round: Round, refs: ImageNode[], center?: Point) {
  const { count, level, writer } = round;
  const brief = round.directions?.[level - 2] || round.brief;
  const parent = level > 1 ? refs[0] : undefined;
  const enter = entrance(count + 1, level > 1);
  const plan: ImageNode = {
    id: newId(), type: "plan", position: { x: 0, y: 0 }, className: enterClass(enter),
    data: {
      status: "loading", runId, runParent: parent?.id, round, request: { ...request, prompt: brief }, ...planSize(count, !!parent),
      plan: { brief, count, level, writer, imageModel: request.modelLabel, parentPrompt: parent?.data.request?.prompt },
    },
  };
  useBoard.getState().addNodes([plan], refs.map((ref) => connect(ref.id, plan.id, enter)));
  const ids = variants(runId, request, count, refs, plan, enter);
  layoutRun(plan.id, [plan.id, ...ids], center ? { refs, center } : undefined);
  void writePrompts(plan, ids);
  return [plan.id, ...ids];
}

function wait(ms: number, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    signal.addEventListener("abort", abort, { once: true });
  });
}

// Older routes forwarded the Vertex error as text inside a 502.
function vertexBusy(message: string) {
  if (/^(429 RESOURCE_EXHAUSTED|503 UNAVAILABLE)\b/i.test(message)) return true;
  if (message === "Resource exhausted. Please try again later.") return true;
  try {
    const code = JSON.parse(message).error?.code;
    return code === 429 || code === 503;
  } catch {
    return false;
  }
}

// Measured on this project: Vertex accepts roughly one image request a minute
// per model and refuses the rest at once, whether they arrive together or one
// at a time. Refusals are free and do not lengthen the wait, so the only thing
// to do is ask again steadily, one job at a time, for long enough to get through.
const VERTEX_RETRY_MS = 8000;
const VERTEX_ATTEMPTS = 75; // about ten minutes

let nextVertexStart = 0;

async function post<T extends ExpandResponse | GenerateResponse>(
  path: string, request: NodeRequest, fields: object, signal: AbortSignal, imageId?: string,
) {
  const body = await requestBody(request, fields, signal);
  const vertex = imageId && request.modelKey.startsWith("vertex:");
  const beforeSend = async () => {
    // Another Vertex job may start while IndexedDB is checking our revision.
    do {
      while (vertex && nextVertexStart > performance.now()) await wait(nextVertexStart - performance.now(), signal);
      await checkRevision();
    } while (vertex && nextVertexStart > performance.now());
    signal.throwIfAborted();
    references(request);
    if (vertex) nextVertexStart = performance.now() + 220;
  };
  for (let attempt = 0; ; attempt++) {
    let result: GenerateResponse | ExpandResponse;
    let status: number | undefined;
    const { browserKeys } = useKeys.getState();
    // A retry on a saved tile can run before the model catalog has loaded.
    // Never send it to the host until we know this is a private installation.
    if (browserKeys === null) throw new Error("Wait for the models to load and try again.");
    if (browserKeys) {
      const { directRequest } = await import("./direct");
      await beforeSend();
      const blocked = generationBlocked(useBoard.getState());
      if (blocked) throw new Error(blocked);
      const provider = request.modelKey.split(":")[0] as Provider;
      if (useBoard.getState().settings.providersOff.includes(provider)) throw new Error("Turn the provider on in Settings.");
      result = await directRequest(provider, !!imageId, body, signal);
    } else {
      const response = await api(path, { method: "POST", signal, headers: { "Content-Type": "application/json" }, body }, beforeSend);
      status = response.status;
      result = await response.json().catch(() => null);
      if (!result) throw new Error(`Request failed (${status}).`);
    }
    signal.throwIfAborted();
    if (result.ok) return result as Extract<T, { ok: true }>;

    const busy = "busy" in result ? result.busy === true : vertex && status === 502 && vertexBusy(result.error);
    if (!imageId || !busy) throw new Error(result.error);
    if (attempt >= (vertex ? VERTEX_ATTEMPTS : 7)) {
      throw new Error(vertex
        ? "Vertex AI kept refusing this for ten minutes. It allows this project about one image a minute; the same models under Gemini API have no such limit."
        : "The image model is busy. Try again in a moment or pick another model.");
    }
    useBoard.getState().patchNode(imageId, { stage: "retrying", startedAt: undefined });
    // Hold the queue slot throughout the wait. Other providers back off for about
    // a minute in total; Vertex is asked again at a steady pace until it has room.
    await wait(vertex ? VERTEX_RETRY_MS * (0.85 + Math.random() * 0.3) : Math.min(16, 2 ** attempt) * (850 + Math.random() * 300), signal);
    useBoard.getState().patchNode(imageId, { stage: undefined, startedAt: Date.now() });
  }
}

async function writePrompts(plan: ImageNode, ids: string[]) {
  const { id, data } = plan;
  const info = data.plan!;
  const request = data.request!;
  const board = useBoard.getState();
  const controller = new AbortController();
  controllers.set(id, controller);
  try {
    const { brief, count, parentPrompt } = info;
    const { level, remaining, directions, reviewPrompts } = data.round!;
    const parent = data.runParent && find(data.runParent);
    const siblings = parent && parent.data.runParent
      ? board.nodes.flatMap((n) => n.data.runParent === parent.data.runParent && n.id !== parent.id && n.data.request
        ? [n.data.request.prompt] : [])
      : [];
    const result = await post<ExpandResponse>("/api/expand", request, {
      brief, count, parentPrompt, round: level, rounds: level + remaining - 1, siblings,
      origin: directions?.[level - 2] ? data.round!.brief : undefined,
    }, controller.signal);
    const { prompts, names = [] } = result;
    if (!prompts.length) throw new Error("No prompts returned. Try again.");
    recordCharges({
      provider: result.provider ?? (info.writer.startsWith("gemini-") ? "vertex" : "openai"),
      model: result.model ?? info.writer, kind: "prompts", runId: data.runId, nodeId: id,
    }, result.calls ?? [result]);
    applyPrompts(plan, ids, prompts, names, level === 1 && !!reviewPrompts);
  } catch (error) {
    if (controller.signal.aborted) return;
    const pending = ids.filter(find);
    if (!pending.length) return board.removeNodes([id]);
    board.patchNode(id, {
      status: "error", error: message(error), plan: { ...info, count: pending.length },
    });
    board.removeNodes(pending);
  } finally {
    controllers.delete(id);
    board.settleEdges(id);
  }
}

export function applyPrompts(plan: ImageNode, ids: string[], prompts: string[], names: string[], review = false) {
  const { id, data } = plan;
  const info = data.plan!;
  const request = data.request!;
  const board = useBoard.getState();
  const count = prompts.length;
  const originalCount = ids.length;
  // A waiting plan is its own durable summary, even after reloading the board.
  if (review) useBoard.setState({ runs: board.runs.filter((run) => run.id !== data.runId) });
  if (info.review === "pending") {
    // The edited first round changes the number of branches, not their later fan-out.
    const refs = references(request);
    const runId = data.runId!;
    showRun({ id: runId, label: info.brief, total: retryTotal(data.round, count) });
    if (count > ids.length) ids.push(...variants(runId, request, count - ids.length, refs, plan, entrance(count - ids.length)));
  }
  board.patchNode(id, {
    status: "ready", plan: { ...info, count, prompts, names, review: review ? "pending" : undefined, draft: undefined },
    ...planSize(count, !!info.parentPrompt),
  });
  if (count < ids.length) {
    const surplus = ids.slice(count);
    // Internal resizing must not leave orphaned review slots in undo history.
    if (info.review) surplus.forEach((child) => board.patchNode(child, { stage: undefined }));
    board.removeNodes(surplus);
  }
  if (info.review || count !== ids.length) layoutRun(id, ids.slice(originalCount));
  ids.slice(0, count).forEach((child, index) => {
    if (!find(child)) return;
    board.patchNode(child, {
      name: names[index] || undefined, stage: review ? "review" : "queued",
      request: review ? undefined : { ...request, prompt: prompts[index] },
    });
    if (review) board.settleEdges(child);
    else void draw(child);
  });
}

// Providers rate-limit bursts, so a big fan-out is fed through a few at a time.
function slots(limit: number) {
  let running = 0;
  const waiting: (() => void)[] = [];
  return {
    async acquire() {
      if (running >= limit) await new Promise<void>((resolve) => waiting.push(resolve));
      else running++;
    },
    release() {
      const next = waiting.shift();
      if (next) next();
      else running--;
    },
  };
}

const imageSlots = slots(6);
const vertexSlots = slots(1);

async function draw(id: string) {
  const node = find(id);
  const request = node?.data.request;
  if (!node || !request) return;
  const board = useBoard.getState();
  const controller = new AbortController();
  controllers.set(id, controller);
  const vertex = request.modelKey.startsWith("vertex:");
  if (vertex) await vertexSlots.acquire();
  await imageSlots.acquire();
  try {
    if (controller.signal.aborted) return;
    board.patchNode(id, { stage: undefined, startedAt: Date.now() });
    const separator = request.modelKey.indexOf(":");
    const fields: Omit<GenerateRequest, "refs"> = {
      provider: request.modelKey.slice(0, separator) as Provider,
      model: request.modelKey.slice(separator + 1),
      prompt: request.prompt, aspect: request.aspect, quality: request.quality, transparent: request.transparent,
    };
    const result = await post<GenerateResponse>("/api/generate", request, fields, controller.signal, id);
    recordCharges({
      provider: fields.provider, model: fields.model, kind: "image", runId: node.data.runId, nodeId: id,
      quality: isGoogle(fields.provider) ? undefined : fields.quality,
    }, [result]);
    const blob = await fromBase64(result.image.mime, result.image.b64);
    const { ratio, thumb } = await prepareImage(blob);
    const size = nodeSize(ratio);
    if (controller.signal.aborted) return;
    const blobId = newId();
    stageBlob(blobId, blob, thumb);
    board.patchNode(id, { status: "ready", blobId, note: result.text, startedAt: undefined, ...size });
    const { round, runId } = node.data;
    if (round && runId) {
      // Image 1 advances along this branch. Keep the other inputs in their
      // numbered slots, without drawing the same incoming edges at every level.
      const refIds = [id, ...request.refIds.slice(1)];
      addPlan(runId, { ...request, refIds }, round, [find(id)!]);
    } else if (size.h !== node.data.h) {
      layoutRun(id);
    }
  } catch (error) {
    if (!controller.signal.aborted) {
      board.patchNode(id, { status: "error", stage: undefined, startedAt: undefined, error: message(error) });
    }
  } finally {
    controllers.delete(id);
    imageSlots.release();
    if (vertex) vertexSlots.release();
    board.settleEdges(id);
  }
}

export function retryNode(id: string) {
  if (generationBlocked(useBoard.getState())) return;
  const node = find(id);
  if (!node || node.data.status !== "error" || !node.data.request) return;
  const { request, plan, round } = node.data;
  const board = useBoard.getState();
  try {
    const refs = references(request);
    const runId = node.data.runId ?? newId();
    const existing = board.runs.find((r) => r.id === runId);
    const total = existing?.total ?? board.nodes.filter((n) => n.id === id || n.data.runId === runId).reduce((sum, n) => {
      if (n.data.status === "ready") return sum + (n.data.plan ? 0 : 1);
      return sum + retryTotal(n.data.round, n.data.plan?.count);
    }, 0);
    showRun({ id: runId, label: round?.brief ?? request.prompt, total });
    board.patchNode(id, { runId, status: "loading", error: undefined, stage: plan ? undefined : "queued" });
    if (plan) {
      const updated = find(id)!;
      const ids = variants(runId, request, plan.count, refs, updated, entrance(plan.count, (round?.level ?? 1) > 1));
      layoutRun(id, ids);
      void writePrompts(updated, ids);
    } else {
      void draw(id);
    }
  } catch (error) {
    board.patchNode(id, { error: message(error) });
    board.setNotice(message(error));
  }
}

export async function downloadNode(node: ImageNode) {
  const blob = node.data.blobId ? await getBlob(node.data.blobId) : undefined;
  if (!blob) return;
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `canvas-${node.id.slice(0, 8)}.${blob.type.split("/")[1]?.replace("jpeg", "jpg") ?? "png"}`;
  link.click();
  URL.revokeObjectURL(url);
}
