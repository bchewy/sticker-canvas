"use client";

import { get, getMany } from "idb-keyval";
import { useEffect, useState } from "react";
import { createThumbnail } from "./image-utils";

export type StoredMedia = { blob: Blob; thumb?: Blob };

export const blobKey = (id: string) => `blob:${id}`;
export const thumbKey = (id: string) => `thumb:${id}`;

// Commit bytes with the board that first refers to them. Other tabs can
// collect orphans without racing an upload, and a failed save remains retryable.
const pending = new Map<string, Blob>();
const pendingThumbs = new Map<string, Blob>();

// Drops, pastes and attachments can finish decoding out of order.
const canvasFiles = new WeakSet<Blob>();
const attachments = new Set<string>();
const arrivals = new Set<string>();

// Exactly one canvas image load can celebrate a new upload, paste or result.
// Reloads, undo/redo and thumbnail upgrades never stage a new arrival.
export function takeArrival(id: string) {
  return arrivals.delete(id);
}

// Generation counter per blobId invalidates stale async reads or backfills across delete/undo/redo.
const generations = new Map<string, number>();
const nextGen = (id: string) => {
  const gen = (generations.get(id) ?? 0) + 1;
  generations.set(id, gen);
  return gen;
};
const currentGen = (id: string) => generations.get(id) ?? 0;

// In-flight deduplication for full-size blob reads.
const fullBlobInFlight = new Map<string, Promise<Blob | undefined>>();

// Ref-counted full-size object URLs (only held while Viewer or high-zoom tile displays them).
const FULL_REVOKE_GRACE_MS = 150;
const fullUrls = new Map<string, string>();
const fullInFlight = new Map<string, Promise<string | undefined>>();
const fullRefCounts = new Map<string, number>();
const fullRevokeTimers = new Map<string, ReturnType<typeof setTimeout>>();

// Canvas thumbnail object URLs (small 2x-retina WebP blobs kept for tiles/chips/panel).
const thumbUrls = new Map<string, { url: string; blob: Blob }>();
// Temporary original-blob fallback URLs while a legacy board backfills its thumbnail.
const thumbFallbacks = new Map<string, string>();
const thumbInFlight = new Map<string, Promise<string | undefined>>();
const thumbListeners = new Map<string, Set<(url: string) => void>>();

// Microtask batching for thumbnail reads (turns N separate IDB transactions into 1 getMany).
const pendingThumbBatch = new Map<string, { gen: number; resolve: (url: string | undefined) => void }[]>();
let batchScheduled = false;

// Background thumbnail backfill queue for legacy boards without thumb:<id>.
const BACKFILL_CONCURRENCY = 4;
const BACKFILL_WRITE_BATCH = 8;
const backfillQueue: { id: string; blob: Blob; gen: number }[] = [];
const backfillQueued = new Set<string>();
const backfillWriteBuffer: [string, Blob][] = [];
let backfillActive = 0;
let thumbWriter: ((entries: [string, Blob][]) => Promise<void>) | null = null;

// Listeners notified when a blob is released (e.g. to evict cached encoded references).
const releaseListeners = new Set<(id: string) => void>();

export function onBlobRelease(listener: (id: string) => void) {
  releaseListeners.add(listener);
  return () => {
    releaseListeners.delete(listener);
  };
}

export function setThumbWriter(writer: (entries: [string, Blob][]) => Promise<void>) {
  thumbWriter = writer;
}

export function fromCanvas(files: File[]) {
  for (const file of files) canvasFiles.add(file);
  return files;
}

export function isAttachment(id: string) {
  return attachments.has(id);
}

function revokeFallback(id: string, delayMs = 0) {
  const url = thumbFallbacks.get(id);
  if (!url) return;
  thumbFallbacks.delete(id);
  if (delayMs > 0) setTimeout(() => URL.revokeObjectURL(url), delayMs);
  else URL.revokeObjectURL(url);
}

function revokeThumb(id: string) {
  const entry = thumbUrls.get(id);
  if (!entry) return;
  thumbUrls.delete(id);
  URL.revokeObjectURL(entry.url);
}

function revokeFullImmediate(id: string) {
  const timer = fullRevokeTimers.get(id);
  if (timer) {
    clearTimeout(timer);
    fullRevokeTimers.delete(id);
  }
  const url = fullUrls.get(id);
  if (url) {
    fullUrls.delete(id);
    URL.revokeObjectURL(url);
  }
}

function notifyThumbListeners(id: string, url: string) {
  const listeners = thumbListeners.get(id);
  if (!listeners) return;
  for (const listener of listeners) listener(url);
}

function addThumbListener(id: string, listener: (url: string) => void) {
  let set = thumbListeners.get(id);
  if (!set) {
    set = new Set();
    thumbListeners.set(id, set);
  }
  set.add(listener);
}

function removeThumbListener(id: string, listener: (url: string) => void) {
  const set = thumbListeners.get(id);
  if (!set) return;
  set.delete(listener);
  if (!set.size) thumbListeners.delete(id);
}

async function flushBackfillWrites() {
  if (!thumbWriter || !backfillWriteBuffer.length) return;
  const batch = backfillWriteBuffer.splice(0, backfillWriteBuffer.length);
  await thumbWriter(batch).catch(() => {});
}

function enqueueBackfill(id: string, blob: Blob, gen: number) {
  if (backfillQueued.has(id) || thumbUrls.has(id)) return;
  backfillQueued.add(id);
  backfillQueue.push({ id, blob, gen });
  drainBackfillQueue();
}

function drainBackfillQueue() {
  while (backfillActive < BACKFILL_CONCURRENCY && backfillQueue.length > 0) {
    const task = backfillQueue.shift()!;
    if (currentGen(task.id) !== task.gen || thumbUrls.has(task.id)) {
      backfillQueued.delete(task.id);
      continue;
    }
    backfillActive++;
    void createThumbnail(task.blob)
      .then((thumb) => {
        if (currentGen(task.id) !== task.gen) return;
        const url = URL.createObjectURL(thumb);
        thumbUrls.set(task.id, { url, blob: thumb });
        if (pending.has(task.id)) pendingThumbs.set(task.id, thumb);
        notifyThumbListeners(task.id, url);
        // Keep the fallback URL alive briefly so <img> finishes swapping src with zero flash.
        revokeFallback(task.id, 1500);
        backfillWriteBuffer.push([task.id, thumb]);
        if (backfillWriteBuffer.length >= BACKFILL_WRITE_BATCH) void flushBackfillWrites();
      })
      .catch(() => {})
      .finally(() => {
        backfillQueued.delete(task.id);
        backfillActive--;
        if (backfillQueue.length > 0) drainBackfillQueue();
        else if (backfillActive === 0) void flushBackfillWrites();
      });
  }
}

export function stageBlob(id: string, blob: Blob, thumb?: Blob, source: "new" | "history" = "new") {
  if (source === "new") arrivals.add(id);
  const gen = nextGen(id);
  revokeThumb(id);
  revokeFallback(id);
  revokeFullImmediate(id);
  thumbInFlight.delete(id);
  fullInFlight.delete(id);
  backfillQueued.delete(id);

  pending.set(id, blob);
  // Only this drop came from the board. The same file can be attached again.
  if (!canvasFiles.delete(blob)) attachments.add(id);
  else attachments.delete(id);

  if (thumb) {
    pendingThumbs.set(id, thumb);
    const url = URL.createObjectURL(thumb);
    thumbUrls.set(id, { url, blob: thumb });
    notifyThumbListeners(id, url);
  } else {
    // Show the original immediately until the background thumbnail is ready.
    const fallbackUrl = URL.createObjectURL(blob);
    thumbFallbacks.set(id, fallbackUrl);
    notifyThumbListeners(id, fallbackUrl);
    enqueueBackfill(id, blob, gen);
  }
}

export function pendingBlobs(ids: Set<string>) {
  // Snapshot before the revision read. A deletion can release a staged blob
  // while a save of the previous board is still in progress.
  return [...pending].filter(([id]) => ids.has(id));
}

export function pendingThumbBlobs(ids: Set<string>) {
  return [...pendingThumbs].filter(([id]) => ids.has(id));
}

export function markSaved(savedBlobs: [string, Blob][], savedThumbs: [string, Blob][]) {
  for (const [id, blob] of savedBlobs) {
    if (pending.get(id) === blob) pending.delete(id);
  }
  for (const [id, thumb] of savedThumbs) {
    if (pendingThumbs.get(id) === thumb) pendingThumbs.delete(id);
  }
}

export async function getBlob(id: string): Promise<Blob | undefined> {
  const local = pending.get(id);
  if (local) return local;
  const active = fullBlobInFlight.get(id);
  if (active) return active;
  const promise = get<Blob>(blobKey(id)).finally(() => fullBlobInFlight.delete(id));
  fullBlobInFlight.set(id, promise);
  return promise;
}

export function releaseBlob(id: string) {
  arrivals.delete(id);
  nextGen(id);
  revokeFullImmediate(id);
  fullRefCounts.delete(id);
  fullInFlight.delete(id);
  revokeThumb(id);
  revokeFallback(id);
  thumbInFlight.delete(id);
  backfillQueued.delete(id);
  pending.delete(id);
  pendingThumbs.delete(id);
  attachments.delete(id);

  for (const listener of releaseListeners) listener(id);
}

/** Keep the original and thumbnail usable after their source tile is deleted. */
export async function snapshotMedia(id: string) {
  let blob = await getBlob(id);
  if (!blob) return;
  if (blob instanceof File) {
    // A File can still depend on its original path, even after a database
    // round trip. Keep an independent copy for the lifetime of this step.
    blob = new Blob([await blob.arrayBuffer()], { type: blob.type });
  }
  const thumb = pendingThumbs.get(id) ?? thumbUrls.get(id)?.blob;
  // Small uploads reuse the file itself as their thumbnail.
  return { blob, thumb: thumb instanceof File ? blob : thumb };
}

function retainFullUrl(id: string) {
  const timer = fullRevokeTimers.get(id);
  if (timer) {
    clearTimeout(timer);
    fullRevokeTimers.delete(id);
  }
  fullRefCounts.set(id, (fullRefCounts.get(id) ?? 0) + 1);
}

function releaseFullUrl(id: string) {
  const next = (fullRefCounts.get(id) ?? 1) - 1;
  if (next > 0) {
    fullRefCounts.set(id, next);
    return;
  }
  fullRefCounts.delete(id);
  if (fullRevokeTimers.has(id)) return;
  fullRevokeTimers.set(
    id,
    setTimeout(() => {
      fullRevokeTimers.delete(id);
      if ((fullRefCounts.get(id) ?? 0) > 0) return;
      const url = fullUrls.get(id);
      if (url) {
        fullUrls.delete(id);
        URL.revokeObjectURL(url);
      }
    }, FULL_REVOKE_GRACE_MS),
  );
}

function resolveFullUrl(id: string): Promise<string | undefined> {
  const cached = fullUrls.get(id);
  if (cached) return Promise.resolve(cached);
  const active = fullInFlight.get(id);
  if (active) return active;

  const gen = currentGen(id);
  const promise = getBlob(id)
    .then((blob) => {
      if (!blob || currentGen(id) !== gen) return undefined;
      if ((fullRefCounts.get(id) ?? 0) === 0) return undefined;
      const existing = fullUrls.get(id);
      if (existing) return existing;
      const url = URL.createObjectURL(blob);
      fullUrls.set(id, url);
      return url;
    })
    .finally(() => {
      fullInFlight.delete(id);
    });

  fullInFlight.set(id, promise);
  return promise;
}

async function flushThumbBatch() {
  batchScheduled = false;
  if (!pendingThumbBatch.size) return;

  const entries = [...pendingThumbBatch.entries()];
  pendingThumbBatch.clear();
  const ids = entries.map(([id]) => id);

  const settle = (id: string, waiters: { gen: number; resolve: (url: string | undefined) => void }[], url: string | undefined) => {
    for (const waiter of waiters) {
      waiter.resolve(currentGen(id) === waiter.gen ? url : undefined);
    }
  };

  try {
    const thumbs = await getMany<Blob | undefined>(ids.map(thumbKey));
    const missingEntries: [string, { gen: number; resolve: (url: string | undefined) => void }[]][] = [];

    entries.forEach(([id, waiters], index) => {
      const existing = thumbUrls.get(id)?.url;
      if (existing) {
        settle(id, waiters, existing);
        return;
      }
      const thumb = thumbs[index] ?? pendingThumbs.get(id);
      if (thumb) {
        const activeGen = currentGen(id);
        if (waiters.some((w) => w.gen === activeGen)) {
          const url = URL.createObjectURL(thumb);
          thumbUrls.set(id, { url, blob: thumb });
          settle(id, waiters, url);
        } else {
          settle(id, waiters, undefined);
        }
      } else {
        missingEntries.push([id, waiters]);
      }
    });

    if (!missingEntries.length) return;

    // Legacy boards saved before thumbnails existed: batch-read originals,
    // immediately show original fallback so no tile is blank, and backfill thumbnails.
    const missingIds = missingEntries.map(([id]) => id);
    const originals = await getMany<Blob | undefined>(missingIds.map(blobKey));

    missingEntries.forEach(([id, waiters], index) => {
      const existing = thumbUrls.get(id)?.url ?? thumbFallbacks.get(id);
      if (existing) {
        settle(id, waiters, existing);
        return;
      }
      const original = pending.get(id) ?? originals[index];
      if (!original) {
        settle(id, waiters, undefined);
        return;
      }
      const activeGen = currentGen(id);
      if (!waiters.some((w) => w.gen === activeGen)) {
        settle(id, waiters, undefined);
        return;
      }
      const fallbackUrl = URL.createObjectURL(original);
      thumbFallbacks.set(id, fallbackUrl);
      settle(id, waiters, fallbackUrl);
      enqueueBackfill(id, original, activeGen);
    });
  } catch {
    for (const [id, waiters] of entries) settle(id, waiters, undefined);
  }
}

function resolveThumbUrl(id: string): Promise<string | undefined> {
  const cached = thumbUrls.get(id)?.url ?? thumbFallbacks.get(id);
  if (cached) return Promise.resolve(cached);
  const active = thumbInFlight.get(id);
  if (active) return active;

  const gen = currentGen(id);
  const promise = new Promise<string | undefined>((resolve) => {
    const list = pendingThumbBatch.get(id);
    if (list) list.push({ gen, resolve });
    else pendingThumbBatch.set(id, [{ gen, resolve }]);

    if (!batchScheduled) {
      batchScheduled = true;
      queueMicrotask(() => void flushThumbBatch());
    }
  }).finally(() => {
    thumbInFlight.delete(id);
  });

  thumbInFlight.set(id, promise);
  return promise;
}

/** Full-resolution original object URL, ref-counted and revoked when no longer displayed. */
export function useBlobUrl(id: string | undefined): string | null | undefined {
  const [read, setRead] = useState<{ id: string; missing: boolean }>();

  useEffect(() => {
    if (!id) return;
    let live = true;
    retainFullUrl(id);
    if (!fullUrls.has(id)) {
      resolveFullUrl(id)
        .catch(() => undefined)
        .then((url) => {
          if (live) setRead({ id, missing: !url });
        });
    }
    return () => {
      live = false;
      releaseFullUrl(id);
    };
  }, [id]);

  if (!id) return undefined;
  // The tile can stay mounted after zooming out releases its URL. Only
  // return a live URL on re-entry, keeping the thumbnail until it is ready.
  return fullUrls.get(id) ?? (read?.id === id && read.missing ? null : undefined);
}

/** Small 2x-retina thumbnail object URL for canvas tiles, chips and plan thumbnails. */
export function useThumbUrl(id: string | undefined): string | null | undefined {
  const [loaded, setLoaded] = useState<{ id: string; url: string | null }>();

  useEffect(() => {
    if (!id) return;
    let live = true;
    const onUpdate = (url: string) => {
      if (live) setLoaded({ id, url });
    };
    addThumbListener(id, onUpdate);
    if (!thumbUrls.has(id) && !thumbFallbacks.has(id)) {
      resolveThumbUrl(id)
        .catch(() => undefined)
        .then((url) => {
          if (live) setLoaded({ id, url: url ?? null });
        });
    }
    return () => {
      live = false;
      removeThumbListener(id, onUpdate);
    };
  }, [id]);

  if (!id) return undefined;
  return thumbUrls.get(id)?.url ?? thumbFallbacks.get(id) ?? (loaded?.id === id ? loaded.url : undefined);
}
