import { browserKeysOnly, hasAccess } from "@/lib/access";
import { expandModel } from "@/lib/expand";
import { GEMINI_MODELS, OPENAI_MODELS, VERTEX_MODELS, type ModelInfo, type ProviderStatus } from "@/lib/models";
import { geminiConfigured } from "@/lib/providers/gemini";
import { openaiConfigured } from "@/lib/providers/openai";
import { listOpenRouterModels, openrouterConfigured } from "@/lib/providers/openrouter";
import { vertexConfigured } from "@/lib/providers/vertex";

export type ModelsResponse = {
  browserKeys: boolean;
  models: ModelInfo[];
  configured: ProviderStatus;
  /** Model that writes fan-out prompts; null when fan-out is unavailable. */
  fanOutModel: string | null;
};

let cache: { at: number; models: ModelInfo[] } | null = null;
const TTL_MS = 60 * 60 * 1000;

async function openrouterModels(): Promise<ModelInfo[]> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.models;
  try {
    cache = { at: Date.now(), models: await listOpenRouterModels() };
    return cache.models;
  } catch (error) {
    console.error("[models] OpenRouter list failed", error instanceof Error ? error.name : "Request error");
    return cache?.models ?? [];
  }
}

export async function GET(request: Request) {
  const browserKeys = browserKeysOnly();
  if (!browserKeys && !hasAccess(request)) return Response.json({ error: "Wrong or missing password." }, { status: 401 });

  const body: ModelsResponse = {
    browserKeys,
    models: [...OPENAI_MODELS, ...GEMINI_MODELS, ...(browserKeys ? [] : VERTEX_MODELS), ...(await openrouterModels())],
    configured: browserKeys ? { openai: false, gemini: false, vertex: false, openrouter: false } : {
      openai: openaiConfigured(),
      gemini: geminiConfigured(),
      vertex: vertexConfigured(),
      openrouter: openrouterConfigured(),
    },
    fanOutModel: browserKeys ? null : expandModel(),
  };
  return Response.json(body, { headers: { "Cache-Control": "private, no-store" } });
}
