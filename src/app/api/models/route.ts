import { hasAccess } from "@/lib/access";
import { expandModel } from "@/lib/expand";
import { GEMINI_MODELS, OPENAI_MODELS, VERTEX_MODELS, type ModelInfo, type ProviderStatus } from "@/lib/models";
import { geminiConfigured } from "@/lib/providers/gemini";
import { openaiConfigured } from "@/lib/providers/openai";
import { listOpenRouterModels, openrouterConfigured } from "@/lib/providers/openrouter";
import { vertexConfigured } from "@/lib/providers/vertex";

export type ModelsResponse = {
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
    console.error("[models] OpenRouter list failed", error);
    return cache?.models ?? [];
  }
}

export async function GET(request: Request) {
  if (!hasAccess(request)) return Response.json({ error: "Wrong or missing password." }, { status: 401 });

  const body: ModelsResponse = {
    models: [...OPENAI_MODELS, ...GEMINI_MODELS, ...VERTEX_MODELS, ...(await openrouterModels())],
    configured: {
      openai: openaiConfigured(),
      gemini: geminiConfigured(),
      vertex: vertexConfigured(),
      openrouter: openrouterConfigured(),
    },
    fanOutModel: expandModel(),
  };
  return Response.json(body);
}
