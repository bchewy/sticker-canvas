"use client";

import { snapshotMedia, type StoredMedia } from "./blobs";
import { imageFiles, nodeSize, prepareImage } from "./image-utils";
import { boxOf, GAP, settle, type Point } from "./layout";
import { addPaste, useBoard, type ImageData, type ImageNode } from "./store";

type Sticker = {
  position: Point;
  data: Pick<ImageData, "w" | "h" | "name" | "note" | "request">;
  media: StoredMedia;
};

// Only the latest copy lives in memory. Never infer a paste from the old
// selection or clipboard filenames. A fresh copy in another app takes priority.
const LOCAL_TYPE = "application/x-sticker-canvas";
let copied: { token: string; stickers: Promise<Sticker[]> } | undefined;

export function forgetCopiedImages() {
  copied = undefined;
}

export function copyingText() {
  const focused = document.activeElement;
  return !!window.getSelection()?.toString() ||
    (focused instanceof HTMLElement && (focused.isContentEditable || !!focused.closest("input, textarea, select")));
}

function bounds(stickers: Sticker[]) {
  const x = Math.min(...stickers.map((s) => s.position.x));
  const y = Math.min(...stickers.map((s) => s.position.y));
  const w = Math.max(...stickers.map((s) => s.position.x + s.data.w)) - x;
  const h = Math.max(...stickers.map((s) => s.position.y + s.data.h)) - y;
  return { x, y, w, h };
}

async function snapshot(node: ImageNode): Promise<Sticker> {
  const { blobId, w, h, name, note, request } = node.data;
  const media = blobId && await snapshotMedia(blobId);
  if (!media) throw new Error("Image unavailable");
  // Keep reusable prompts, without joining the original generation or costs.
  return { position: { ...node.position }, data: { w, h, name, note, request }, media };
}

// Native clipboards generally accept one image. Export a transparent sheet
// for a group, but keep the original pixels for a single image.
async function asPng(stickers: Sticker[]) {
  const single = stickers.length === 1;
  if (single && stickers[0].media.blob.type === "image/png") return stickers[0].media.blob;

  const box = bounds(stickers);
  const scale = Math.min(4, 4096 / Math.max(box.w, box.h));
  const canvas = document.createElement("canvas");
  if (!single) {
    canvas.width = Math.ceil(box.w * scale);
    canvas.height = Math.ceil(box.h * scale);
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Cannot draw image");

  // Decode one original at a time, even for large selections.
  for (const { position, data, media } of stickers) {
    const image = await createImageBitmap(media.blob);
    try {
      if (single) {
        canvas.width = image.width;
        canvas.height = image.height;
        ctx.drawImage(image, 0, 0);
      } else {
        const fit = Math.min(data.w / image.width, data.h / image.height);
        const w = image.width * fit, h = image.height * fit;
        const x = position.x - box.x + (data.w - w) / 2;
        const y = position.y - box.y + (data.h - h) / 2;
        ctx.drawImage(image, x * scale, y * scale, w * scale, h * scale);
      }
    } finally {
      image.close();
    }
  }
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Cannot encode image")), "image/png"));
}

// Rich-text apps get a usable image too. Only the random marker leaves the
// tab alongside the pixels, never prompts, board IDs or generation settings.
function asHtml(blob: Blob, token: string) {
  return new Promise<Blob>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(new Blob([
      `<img data-sticker-canvas="${token}" src="${reader.result}" alt="">`,
    ], { type: "text/html" }));
    reader.readAsDataURL(blob);
  });
}

async function writeClipboard(png: Promise<Blob>, html?: Promise<Blob>) {
  const item = new ClipboardItem(html ? { "image/png": png, "text/html": html } : { "image/png": png });
  await navigator.clipboard.write([item]);
}

export async function copyImages(nodes: ImageNode[], transfer?: DataTransfer | null) {
  const token = crypto.randomUUID();
  // The synchronous copy event covers an immediate ⌘V while the PNG encodes.
  let local = false;
  if (transfer) {
    try {
      transfer.setData(LOCAL_TYPE, token);
      local = transfer.types.includes(LOCAL_TYPE);
    } catch {
      // Some browsers allow standard images but restrict custom clipboard types.
    }
  }
  const stickers = Promise.all(nodes.map(snapshot));
  copied = { token, stickers };
  // Delayed ClipboardItem promises can settle out of order. Reject stale
  // encodings before the browser commits them over a newer copy or cut.
  const current = (blob: Blob) => {
    if (copied?.token !== token) throw new DOMException("Copy superseded", "AbortError");
    return blob;
  };
  try {
    if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") throw new Error("Clipboard unavailable");
    const png = stickers.then(asPng).then(current);
    const html = ClipboardItem.supports?.("text/html") === false ? undefined : png.then((blob) => asHtml(blob, token)).then(current);
    // Start the write during the user gesture, before the first await (Safari).
    await Promise.all([png, html, writeClipboard(png, html)]);
    if (copied?.token !== token) return;
    return nodes.length === 1 ? "Image copied" : `${nodes.length} images copied`;
  } catch (error) {
    await stickers;
    if (copied?.token !== token) return;
    if (!local) throw error;
    return "Copied in this tab only";
  }
}

async function fromFiles(files: File[]) {
  const results = await Promise.allSettled(files.map(async (file) => {
    // A clipboard File can lose its backing store. Own the bytes for redo.
    const blob = new Blob([await file.arrayBuffer()], { type: file.type });
    const { ratio, thumb } = await prepareImage(blob);
    return { media: { blob, thumb }, data: { ...nodeSize(ratio), name: file.name || undefined } };
  }));
  const images: Sticker[] = [];
  let x = 0;
  for (const result of results) {
    if (result.status === "rejected") continue;
    const { data, media } = result.value;
    images.push({ data, media, position: { x, y: -data.h / 2 } });
    x += data.w + GAP;
  }
  return { images, failed: files.length - images.length };
}

/** Read DataTransfer synchronously. Browsers clear it once the paste handler returns. */
export function pastedImages(transfer: DataTransfer) {
  if (copied && (transfer.getData(LOCAL_TYPE) === copied.token ||
    transfer.getData("text/html").includes(`data-sticker-canvas="${copied.token}"`))) {
    return copied.stickers.then((images) => ({ images, failed: 0 }));
  }

  const files = imageFiles(transfer.items);
  if (!files.length) files.push(...imageFiles(transfer.files));
  return files.length ? fromFiles(files) : undefined;
}

export function pasteImages(stickers: Sticker[], center: Point, attach = false) {
  const board = useBoard.getState();
  const taken = [...board.nodes, ...board.uploads].map(boxOf);
  const box = bounds(stickers);
  const target = { ...box, x: center.x - box.w / 2, y: center.y - box.h / 2 };
  // Keep the group together and choose the nearer clear spot in this view.
  const right = settle(target, taken, "x");
  const down = settle(target, taken);
  const origin = right.x - target.x <= down.y - target.y ? right : down;
  const media = new Map<string, StoredMedia>();
  const nodes = stickers.map((sticker): ImageNode => {
    const blobId = crypto.randomUUID();
    media.set(blobId, sticker.media);
    return {
      id: crypto.randomUUID(), type: "image",
      position: { x: origin.x + sticker.position.x - box.x, y: origin.y + sticker.position.y - box.y },
      data: { ...sticker.data, status: "ready", blobId },
    };
  });
  addPaste(nodes, media, attach);
  return nodes.map((node) => node.id);
}
