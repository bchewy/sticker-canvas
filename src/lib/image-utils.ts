"use client";

export const NODE_WIDTH = 280;

/** Display size for a node, keeping extreme ratios from producing slivers. */
export function nodeSize(ratio: number): { w: number; h: number } {
  const clamped = Math.min(3, Math.max(1 / 3, ratio || 1));
  return { w: NODE_WIDTH, h: Math.round(NODE_WIDTH / clamped) };
}

async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

const MAX_EDGE = 1536;
const MAX_BYTES = 1_200_000;
const PASSTHROUGH = new Set(["image/png", "image/jpeg", "image/webp"]);
const THUMB_MAX_WIDTH = 560;
const THUMB_MAX_HEIGHT = 840;
const THUMB_PASSTHROUGH_BYTES = 40_000;

export function isPassthroughCandidate(blob: Blob): boolean {
  return blob.size <= MAX_BYTES && PASSTHROUGH.has(blob.type);
}

async function thumbnailFromBitmap(bitmap: ImageBitmap, original: Blob): Promise<Blob> {
  const scale = Math.min(1, THUMB_MAX_WIDTH / bitmap.width, THUMB_MAX_HEIGHT / bitmap.height);
  if (scale === 1 && original.size <= THUMB_PASSTHROUGH_BYTES && PASSTHROUGH.has(original.type)) {
    return original;
  }

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) return original;
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

  // WebP keeps transparency; browsers that can't encode it fall back to PNG.
  const encoded = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((out) => resolve(out), "image/webp", 0.82),
  );
  return encoded && encoded.size > 0 ? encoded : original;
}

/** Generate a 2x-retina canvas thumbnail, preserving alpha for transparent stickers. */
export async function createThumbnail(blob: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(blob);
  try {
    return await thumbnailFromBitmap(bitmap, blob);
  } finally {
    bitmap.close();
  }
}

/** Decode once to measure aspect ratio and generate the canvas thumbnail. */
export async function prepareImage(blob: Blob): Promise<{ ratio: number; thumb: Blob }> {
  const bitmap = await createImageBitmap(blob);
  try {
    const ratio = bitmap.width / bitmap.height;
    const thumb = await thumbnailFromBitmap(bitmap, blob).catch(() => blob);
    return { ratio, thumb };
  } finally {
    bitmap.close();
  }
}

/**
 * Shrink a reference before upload. Hosted functions cap request bodies at a
 * few megabytes, and models gain nothing from references larger than this.
 */
export async function toReference(blob: Blob, attempt = 0): Promise<{ mime: string; b64: string }> {
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(1, (MAX_EDGE * 0.72 ** attempt) / Math.max(bitmap.width, bitmap.height));

  if (!attempt && scale === 1 && blob.size <= MAX_BYTES && PASSTHROUGH.has(blob.type)) {
    bitmap.close();
    return { mime: blob.type, b64: await toBase64(blob) };
  }

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();

  // WebP keeps transparency; browsers that can't encode it fall back to PNG.
  const encoded = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((out) => (out ? resolve(out) : reject(new Error("Could not encode image."))), "image/webp", 0.9 - attempt * 0.08),
  );
  return { mime: encoded.type, b64: await toBase64(encoded) };
}

export async function fromBase64(mime: string, b64: string): Promise<Blob> {
  const response = await fetch(`data:${mime};base64,${b64}`);
  return response.blob();
}

export function imageFiles(list: FileList | DataTransferItemList | null | undefined): File[] {
  if (!list) return [];
  const files: File[] = [];
  for (const entry of Array.from(list as ArrayLike<File | DataTransferItem>)) {
    const file = entry instanceof File ? entry : entry.kind === "file" ? entry.getAsFile() : null;
    if (file && file.type.startsWith("image/")) files.push(file);
  }
  return files;
}

/**
 * Size of a fan-out plan card: one line per prompt, plus the image it builds on
 * when it is not the first round. Keep these numbers in step with plan-node.tsx.
 */
export function planSize(count: number, nested: boolean): { w: number; h: number } {
  return { w: NODE_WIDTH, h: 122 + (nested ? 46 : 0) + count * 20 };
}
