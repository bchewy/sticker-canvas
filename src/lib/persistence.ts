"use client";

import type { Edge, Viewport } from "@xyflow/react";
import { createStore, promisifyRequest } from "idb-keyval";
import { blobKey, markSaved, pendingBlobs, pendingThumbBlobs, setThumbWriter, thumbKey } from "./blobs";
import type { ImageNode } from "./store";

const BOARD_KEY = "board:v1";
const DRAFT_KEY = "board:closing";
const writer = crypto.randomUUID();
const transaction = createStore("keyval-store", "keyval");
let connection: IDBDatabase | undefined;

type SavedBoard = { nodes: ImageNode[]; edges: Edge[]; viewport?: Viewport; revision?: number; writer?: string };

function blobIds(board: SavedBoard) {
  return new Set(board.nodes.flatMap((n) => n.data.blobId ? [n.data.blobId] : []));
}

// Chrome may discard an unloading document before the revision read returns.
// Queue a separate snapshot with no intervening reads. add() never replaces
// another closing tab's snapshot. Reconcile it under the normal write lock.
export async function saveOnExit(board: SavedBoard, revision: number) {
  // Reuse the open connection so commit is issued inside pagehide itself.
  if (!connection) throw new Error("No board connection.");
  const tx = connection.transaction("keyval", "readwrite");
  const store = tx.objectStore("keyval");
  try {
    const live = blobIds(board);
    store.add({ ...board, revision, writer }, DRAFT_KEY);
    for (const [id, blob] of pendingBlobs(live)) store.put(blob, blobKey(id));
    for (const [id, thumb] of pendingThumbBlobs(live)) store.put(thumb, thumbKey(id));
    tx.commit?.();
  } catch (error) {
    tx.abort();
    throw error;
  }
  await promisifyRequest(tx);
}

async function readCurrent(store: IDBObjectStore) {
  connection = store.transaction.db;
  const [saved, draft] = await Promise.all([BOARD_KEY, DRAFT_KEY].map((key) =>
    promisifyRequest<SavedBoard | undefined>(store.get(key)),
  ));
  for (const board of [saved, draft]) {
    if (board !== undefined && (!Array.isArray(board?.nodes) || !Array.isArray(board?.edges))) throw new Error("Invalid board");
  }
  if (!draft) return saved;
  const revision = saved?.revision ?? 0;
  // A normal save from this very tab may have finished during pagehide.
  if (draft.revision === revision || (draft.writer === saved?.writer && draft.revision === revision - 1)) {
    const recovered = { ...draft, revision: revision + 1 };
    store.put(recovered, BOARD_KEY);
    store.delete(DRAFT_KEY);
    return recovered;
  }
  store.delete(DRAFT_KEY);
  return saved;
}

export function loadBoard() {
  return transaction("readwrite", async (store) => {
    const board = await readCurrent(store);
    await promisifyRequest(store.transaction);
    return board;
  });
}

// Check the current board inside the same transaction as the deletes. A tab
// may have added images since our initial read.
export function collectOrphans() {
  return transaction("readwrite", async (store) => {
    const board = await readCurrent(store);
    const live = board ? blobIds(board) : new Set<string>();
    const [blobKeys, thumbKeys] = await Promise.all([
      promisifyRequest(store.getAllKeys(IDBKeyRange.bound("blob:", "blob:\uffff"))),
      promisifyRequest(store.getAllKeys(IDBKeyRange.bound("thumb:", "thumb:\uffff"))),
    ]);
    for (const key of blobKeys) {
      if (!live.has(String(key).slice(5))) store.delete(key);
    }
    for (const key of thumbKeys) {
      if (!live.has(String(key).slice(6))) store.delete(key);
    }
    await promisifyRequest(store.transaction);
  });
}

// Backfill thumbnails for legacy boards without modifying board:v1 or its
// revision, and without reviving thumbnails for blobs another tab removed.
async function saveBackfilledThumbs(entries: [string, Blob][]) {
  if (!entries.length) return;
  await transaction("readwrite", async (store) => {
    const board = await readCurrent(store);
    const live = board ? blobIds(board) : new Set<string>();
    for (const [id, thumb] of entries) {
      if (live.has(id)) store.put(thumb, thumbKey(id));
    }
    store.transaction.commit?.();
    await promisifyRequest(store.transaction);
  });
}

setThumbWriter(saveBackfilledThumbs);

export class NewerBoard extends Error {}

export async function saveBoard(board: SavedBoard, revision: number) {
  const live = blobIds(board);
  const images = pendingBlobs(live);
  const thumbs = pendingThumbBlobs(live);
  await transaction("readwrite", async (store) => {
    const previous = await readCurrent(store);
    if ((previous?.revision ?? 0) !== revision) throw new NewerBoard();

    try {
      for (const [id, blob] of images) store.put(blob, blobKey(id));
      for (const [id, thumb] of thumbs) store.put(thumb, thumbKey(id));
      store.put({ ...board, revision: revision + 1, writer }, BOARD_KEY);
      if (previous) {
        for (const id of blobIds(previous)) {
          if (!live.has(id)) {
            store.delete(blobKey(id));
            store.delete(thumbKey(id));
          }
        }
      }
      store.transaction.commit?.();
    } catch (error) {
      store.transaction.abort();
      throw error;
    }
    await promisifyRequest(store.transaction);
  });
  markSaved(images, thumbs);
}
