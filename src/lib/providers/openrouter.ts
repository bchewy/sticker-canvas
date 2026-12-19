import { routerUsage } from "../pricing";
import type { ModelInfo } from "@/lib/models";
import { ProviderError, sniffMime, type ProviderFn } from "./shared";

const BASE = "https://openrouter.ai/api/v1";

export const openrouterConfigured = () => Boolean(process.env.OPENROUTER_API_KEY);

export const generateOpenRouter: ProviderFn = async (req, signal) => {
  if (!openrouterConfigured()) throw new ProviderError("OPENROUTER_API_KEY is not set.");

  const response = await fetch(`${BASE}/images`, {
    method: "POST",
    signal,
    headers: {
      Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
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
  const usage = body.usage?.cost == null && id ? await generationUsage(id, signal) : routerUsage(body.usage);
  return { mime: sniffMime(b64, body.data[0].media_type), b64, usage };
};

// The generation record can lag behind the image. A missing record must
// never turn a successful image into a retry.
async function generationUsage(id: string, signal: AbortSignal) {
  try {
    await new Promise((resolve) => setTimeout(resolve, 500));
    const response = await fetch(`${BASE}/generation?id=${encodeURIComponent(id)}`, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]),
      headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}` },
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
  const response = await fetch(`${BASE}/models?output_modalities=image`);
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
