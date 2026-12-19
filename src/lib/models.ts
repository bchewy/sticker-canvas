import type { Charge } from "./cost";

export const PROVIDERS = ["openai", "gemini", "vertex", "openrouter"] as const;
export type Provider = (typeof PROVIDERS)[number];

export type ModelInfo = {
  /** Unique across providers: `${provider}:${model}` */
  key: string;
  provider: Provider;
  model: string;
  label: string;
  /** Whether the model accepts reference images. */
  refs: boolean;
};

export type ProviderStatus = Record<Provider, boolean>;

export const PROVIDER_LABEL: Record<Provider, string> = {
  openai: "OpenAI",
  gemini: "Gemini API",
  vertex: "Vertex AI",
  openrouter: "OpenRouter",
};

export const SETUP_HINT: Record<Provider, string> = {
  openai: "Set OPENAI_API_KEY",
  gemini: "Set GEMINI_API_KEY",
  vertex: "Set GOOGLE_CLOUD_PROJECT",
  openrouter: "Set OPENROUTER_API_KEY",
};

export const ASPECTS = ["auto", "1:1", "3:2", "2:3", "4:3", "3:4", "16:9", "9:16"] as const;
export type Aspect = (typeof ASPECTS)[number];

export const QUALITIES = ["auto", "low", "medium", "high"] as const;
export type Quality = (typeof QUALITIES)[number];

function m(provider: Provider, model: string, label: string, refs = true): ModelInfo {
  return { key: `${provider}:${model}`, provider, model, label, refs };
}

export const OPENAI_MODELS: ModelInfo[] = [
  m("openai", "gpt-image-2.6-sunburst", "GPT Image 2.6 Sunburst"),
  m("openai", "gpt-image-2.6-flare", "GPT Image 2.6 Flare"),
  m("openai", "gpt-image-2.5-sunburst", "GPT Image 2.5 Sunburst"),
  m("openai", "gpt-image-2.5-flare", "GPT Image 2.5 Flare"),
  m("openai", "gpt-image-2", "GPT Image 2"),
];

export const VERTEX_MODELS: ModelInfo[] = [
  m("vertex", "gemini-nano-banana-3", "Nano Banana 3"),
  m("vertex", "gemini-nano-banana-2.1", "Nano Banana 2.1"),
  m("vertex", "gemini-3-pro-image", "Nano Banana Pro (Gemini 3 Pro Image)"),
  m("vertex", "gemini-3.1-flash-image", "Nano Banana 2 (Gemini 3.1 Flash Image)"),
  m("vertex", "gemini-3.1-flash-lite-image", "Nano Banana 2 Lite"),
  m("vertex", "gemini-2.5-flash-image", "Gemini 2.5 Flash Image"),
];

// The same Google models through the Gemini API (an AI Studio key). Its rate
// limits are far higher than Vertex's shared pool allows a small project.
export const GEMINI_MODELS: ModelInfo[] = VERTEX_MODELS.map(({ model, label, refs }) => m("gemini", model, label, refs));

/** Providers that serve Google's image models, which share request options. */
export const isGoogle = (provider: Provider | undefined) => provider === "gemini" || provider === "vertex";

export const DEFAULT_MODEL_KEY = OPENAI_MODELS[1].key;

/** Width / height for an aspect preset; `auto` falls back to the given ratio. */
export function aspectRatio(aspect: Aspect, fallback = 1): number {
  if (aspect === "auto") return fallback;
  const [w, h] = aspect.split(":").map(Number);
  return w / h;
}

export type GenerateRequest = {
  provider: Provider;
  model: string;
  prompt: string;
  aspect: Aspect;
  quality: Quality;
  transparent: boolean;
  refs: { mime: string; b64: string }[];
};

export type GenerateResponse =
  | ({ ok: true; image: { mime: string; b64: string }; text?: string } & Charge)
  | { ok: false; error: string; busy?: boolean };

export const MAX_REFS = 8;
export const MAX_FAN_OUT = 16;
export const MAX_FAN_DEPTH = 3;
/** Ceiling on images from one fan-out, so a deep tree can't run away with credits. */
export const MAX_FAN_TOTAL = 64;

/** Images a fan-out produces: `count` at the first level, `count` more from each of those, and so on. */
export function fanOutTotal(count: number, depth: number): number {
  let total = 0;
  for (let level = 1; level <= depth; level++) total += count ** level;
  return total;
}

/** "gpt-6.3-astra" -> "GPT-6.3 Astra", "gemini-3.8-flash" -> "Gemini 3.8 Flash". */
export function prettyModelId(id: string): string {
  const [family, ...rest] = id.split("-");
  const words = rest.map((word) => (/^\d/.test(word) ? word : word[0].toUpperCase() + word.slice(1)));
  return family === "gpt" ? `GPT-${words.join(" ")}` : [family[0].toUpperCase() + family.slice(1), ...words].join(" ");
}
