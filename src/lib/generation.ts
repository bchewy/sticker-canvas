"use client";

import { getBlob, onBlobRelease } from "./blobs";
import { isPassthroughCandidate, toReference } from "./image-utils";
import { fanOutTotal, MAX_FAN_DEPTH, MAX_FAN_OUT, MAX_FAN_TOTAL, MAX_REFS, OPENAI_MODELS, type ModelInfo } from "./models";
import { useBoard, type BoardSettings, type NodeRequest, type Round } from "./store";

export const CONFIRM_ABOVE = 20;

export function generationSettings(
  settings: BoardSettings, model: ModelInfo | undefined, selected: string[], writer: string | null, directions: string[] = [],
) {
  const fanOut = Boolean(settings.fanOut && writer);
  const minCount = fanOut ? 2 : 1;
  const maxCount = fanOut ? MAX_FAN_OUT : 4;
  const count = Math.min(maxCount, Math.max(minCount, Math.trunc(fanOut ? settings.fanCount : settings.count) || minCount));
  const rounds = fanOut && model?.refs ? Math.min(MAX_FAN_DEPTH, Math.max(1, Math.trunc(settings.fanDepth) || 1)) : 1;
  const total = fanOutTotal(count, rounds);
  const calls = fanOut ? total / count : 0;
  const refIds = model?.refs ? selected : [];
  const error = model && !model.refs && selected.length ? "This model only accepts text. Choose a different model or clear the images."
    : refIds.length > MAX_REFS ? `Use at most ${MAX_REFS} reference images.`
    : total > MAX_FAN_TOTAL ? `The limit is ${MAX_FAN_TOTAL} images. Reduce variants or rounds.` : undefined;
  return { model, writer: fanOut ? writer : null, fanOut, count, rounds, total, calls, minCount, maxCount, refIds, error,
    reviewPrompts: fanOut && settings.reviewPrompts, directions: directions.slice(0, rounds - 1).map((text) => text.trim()),
    aspect: settings.aspect, quality: settings.quality, transparent: settings.transparent };
}

export type Generation = ReturnType<typeof generationSettings>;

export function transparentRequest(sourceId: string): NodeRequest {
  const model = OPENAI_MODELS.find((m) => m.key === "openai:gpt-image-2.6-flare")!;
  return {
    modelKey: model.key, modelLabel: model.label,
    prompt: "Reproduce this image's main subject exactly as it is: same design, colours, proportions and details. Remove everything behind it so the background is fully transparent. Do not add, restyle or crop anything.",
    aspect: "auto", quality: "medium", transparent: true, refIds: [sourceId],
  };
}

export function retryTotal(round?: Round, variants?: number) {
  if (!round) return 1;
  const descendants = fanOutTotal(round.count, round.remaining);
  return variants === undefined ? 1 + descendants : variants * (descendants / round.count);
}

const MAX_BODY_BYTES = 4_000_000;
const REF_CACHE_LIMIT = 64;
const missing = (index: number) => `Reference ${index + 1} is missing. Reuse the prompt with new references.`;

type EncodedRef = { mime: string; b64: string };
const encodedRefCache = new Map<string, Promise<EncodedRef>>();

onBlobRelease((blobId) => {
  const prefix = `${blobId}:`;
  for (const key of encodedRefCache.keys()) {
    if (key.startsWith(prefix)) encodedRefCache.delete(key);
  }
});

function encodeReferenceCached(blobId: string, blob: Blob, attempt: number): Promise<EncodedRef> {
  const key = `${blobId}:${attempt}`;
  const cached = encodedRefCache.get(key);
  if (cached) {
    // Refresh LRU order.
    encodedRefCache.delete(key);
    encodedRefCache.set(key, cached);
    return cached;
  }
  const promise = toReference(blob, attempt).catch((error) => {
    if (encodedRefCache.get(key) === promise) encodedRefCache.delete(key);
    throw error;
  });
  encodedRefCache.set(key, promise);
  while (encodedRefCache.size > REF_CACHE_LIMIT) {
    const oldest = encodedRefCache.keys().next().value;
    if (oldest !== undefined) encodedRefCache.delete(oldest);
  }
  return promise;
}

export function references({ refIds }: NodeRequest) {
  if (refIds.length > MAX_REFS) throw new Error(`Use at most ${MAX_REFS} reference images.`);
  const { nodes } = useBoard.getState();
  return refIds.map((id, i) => {
    const ref = nodes.find((n) => n.id === id);
    if (!ref?.data.blobId) throw new Error(missing(i));
    return ref;
  });
}

// Check the complete UTF-8 body, including base64 expansion and the prompt.
// Re-encode from the originals to avoid compounding compression artefacts.
export async function requestBody(request: NodeRequest, fields: object, signal: AbortSignal) {
  const entries = await Promise.all(references(request).map(async (ref, i) => {
    const blobId = ref.data.blobId!;
    const blob = await getBlob(blobId).catch(() => undefined);
    if (!blob) throw new Error(missing(i));
    return { blobId, blob };
  }));

  const encoder = new TextEncoder();
  const baseBytes = encoder.encode(JSON.stringify({ ...fields, refs: [] })).length;
  // Passthrough candidates are not re-encoded on attempt 0; if their base64
  // size alone already exceeds 4 MB, skip attempt 0 directly to attempt 1.
  const passthroughBase64Bytes = entries.reduce(
    (sum, { blob }) => sum + (isPassthroughCandidate(blob) ? Math.ceil(blob.size / 3) * 4 : 0),
    0,
  );
  const startAttempt = entries.length > 0 && baseBytes + passthroughBase64Bytes > MAX_BODY_BYTES ? 1 : 0;

  for (let attempt = startAttempt; attempt < 4; attempt++) {
    signal.throwIfAborted();
    const refs = await Promise.all(entries.map(({ blobId, blob }) => encodeReferenceCached(blobId, blob, attempt)));
    signal.throwIfAborted();
    const body = JSON.stringify({ ...fields, refs });
    if (encoder.encode(body).length <= MAX_BODY_BYTES) {
      references(request);
      return body;
    }
    if (!entries.length) break;
  }
  throw new Error("Request exceeds 4 MB. Use smaller or fewer references or shorten the prompt.");
}
