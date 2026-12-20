import { routerUsage } from "../pricing";
import type { GenerateRequest, ModelInfo } from "@/lib/models";
import { ProviderError, sniffMime, type ProviderFn } from "./shared";

const BASE = "https://openrouter.ai/api/v1";

export const openrouterConfigured = () => Boolean(process.env.OPENROUTER_API_KEY);

export const generateOpenRouter: ProviderFn = async (req, signal) => {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new ProviderError("OPENROUTER_API_KEY is not set.");
  return routerImage(req, signal, key);
};

export async function routerImage(req: GenerateRequest, signal: AbortSignal, key: string) {
  const response = await fetch(`${BASE}/images`, {
    method: "POST", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
    signal,
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      "X-Title": "Sticker Canvas",
    },
    body: JSON.stringify({
      model: req.model,
      prompt: req.prompt,
      response_format: "b64_json",
      ...(req.aspect !== "auto" ? { aspect_ratio: req.aspect } : {}),
      ...(req.quality !== "auto" ? { quality: req.quality } : {}),
      ...(req.transparent ? { background: "transparent", output_format: "png" } : {}),
      ...(req.refs.length
        ? {
            input_references: req.refs.map((ref) => ({
              type: "image_url",
              image_url: { url: `data:${ref.mime};base64,${ref.b64}` },
            })),
          }
        : {}),
    }),
  });

  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ProviderError(body?.error?.message ?? `OpenRouter request failed (${response.status}).`, response.status);
  }
  const b64: string | undefined = body?.data?.[0]?.b64_json;
  if (!b64) throw new ProviderError("OpenRouter returned no image.");
  const id = response.headers.get("X-Generation-Id");
  const usage = body.usage?.cost == null && id ? await generationUsage(id, signal, key) : routerUsage(body.usage);
  return { mime: sniffMime(b64, body.data[0].media_type), b64, usage };
}

// The generation record can lag behind the image. A missing record must
// never turn a successful image into a retry.
async function generationUsage(id: string, signal: AbortSignal, key: string) {
  try {
    await new Promise((resolve) => setTimeout(resolve, 500));
    const response = await fetch(`${BASE}/generation?id=${encodeURIComponent(id)}`, {
      credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
      signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]),
      headers: { Authorization: `Bearer ${key}` },
    });
    if (!response.ok) return null;
    const { data } = await response.json();
    return routerUsage({ cost: data?.total_cost, prompt_tokens: data?.native_tokens_prompt,
      completion_tokens: data?.native_tokens_completion, completion_tokens_details: { image_tokens: data?.native_tokens_completion_images } });
  } catch {
    return null;
  }
}

type OpenRouterModel = {
  id: string;
  name: string;
  architecture?: { input_modalities?: string[]; output_modalities?: string[] };
};

/** Live list of image-output models. The endpoint is public, so no key is needed. */
export async function listOpenRouterModels(): Promise<ModelInfo[]> {
  const response = await fetch(`${BASE}/models?output_modalities=image`, { signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error(`OpenRouter model list failed (${response.status}).`);
  const { data } = (await response.json()) as { data: OpenRouterModel[] };

  return data
    .filter((model) => !model.id.endsWith(":batch"))
    .filter((model) => model.architecture?.input_modalities?.includes("text"))
    .map((model) => ({
      key: `openrouter:${model.id}`,
      provider: "openrouter" as const,
      model: model.id,
      label: model.name.replace(/^[^:]+:\s*/, ""),
      refs: Boolean(model.architecture?.input_modalities?.includes("image")),
    }));
}
