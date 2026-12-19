import type { Usage } from "../pricing";
import type { GenerateRequest } from "@/lib/models";

export type ProviderResult = { mime: string; b64: string; text?: string; usage: Usage | null };
export type ProviderFn = (req: GenerateRequest, signal: AbortSignal) => Promise<ProviderResult>;

/** Detect the image type from its leading bytes; providers don't always say. */
export function sniffMime(b64: string, fallback = "image/png"): string {
  const head = Buffer.from(b64.slice(0, 32), "base64");
  if (head[0] === 0x89 && head[1] === 0x50) return "image/png";
  if (head[0] === 0xff && head[1] === 0xd8) return "image/jpeg";
  if (head.subarray(0, 4).toString("ascii") === "RIFF" && head.subarray(8, 12).toString("ascii") === "WEBP")
    return "image/webp";
  if (head.subarray(0, 3).toString("ascii") === "GIF") return "image/gif";
  return fallback;
}

export function extFor(mime: string): string {
  return mime === "image/jpeg" ? "jpg" : mime.replace("image/", "");
}

/** Message meant for the person using the canvas, not a stack trace. */
export class ProviderError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}
