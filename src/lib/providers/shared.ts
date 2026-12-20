import type { Usage } from "../pricing";
import type { Aspect, GenerateRequest } from "@/lib/models";

export type ProviderResult = { mime: string; b64: string; text?: string; usage: Usage | null };
export type ProviderFn = (req: GenerateRequest, signal: AbortSignal) => Promise<ProviderResult>;

/** Detect the image type from its leading bytes; providers don't always say. */
export function sniffMime(b64: string, fallback = "image/png"): string {
  const head = atob(b64.slice(0, 32));
  if (head.startsWith("\x89P")) return "image/png";
  if (head.startsWith("\xff\xd8")) return "image/jpeg";
  if (head.startsWith("RIFF") && head.slice(8, 12) === "WEBP") return "image/webp";
  if (head.startsWith("GIF")) return "image/gif";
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

// Sizes must be multiples of 16 and between 655,360 and 8,294,400 pixels.
const SIZE: Record<Aspect, string> = {
  auto: "auto",
  "1:1": "1024x1024",
  "3:2": "1536x1024",
  "2:3": "1024x1536",
  "4:3": "1408x1056",
  "3:4": "1056x1408",
  "16:9": "1536x864",
  "9:16": "864x1536",
};

export function openAIImage(req: GenerateRequest) {
  return {
    model: req.model,
    prompt: req.prompt,
    size: SIZE[req.aspect],
    quality: req.quality,
    output_format: req.transparent ? "png" : "webp",
    background: req.transparent ? "transparent" : "auto",
  } as const;
}
