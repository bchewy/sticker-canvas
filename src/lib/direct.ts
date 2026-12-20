"use client";

import type { GenerateContentResponse } from "@google/genai";
import type { ImagesResponse } from "openai/resources/images";
import type { Response as OpenAIResponse } from "openai/resources/responses/responses";
import type { ExpandResponse } from "@/app/api/expand/route";
import { acceptsKey, callProvider, keyFor, WRITERS, type KeyProvider } from "./api-keys";
import { fromBase64 } from "./image-utils";
import { PROVIDER_LABEL, type GenerateRequest, type GenerateResponse } from "./models";
import { googleUsage, imageUsage, price, routerUsage, writerUsage } from "./pricing";
import { routerImage } from "./providers/openrouter";
import { extFor, openAIImage, ProviderError, type ProviderResult } from "./providers/shared";
import { openAIPrompt, SCHEMA, SYSTEM, writeVariants, type ExpandRequest } from "./variants";

// Provider responses can quote erroneous credentials. Never display or
// persist a raw provider error on a public canvas.
async function read<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const code = body?.error?.code;
    const quota = code === "insufficient_quota" || code === "billing_hard_limit_reached" ||
      /free[_ ]tier|billing hard limit/i.test(body?.error?.message ?? "");
    throw new ProviderError("Request failed.", quota ? 402 : response.status);
  }
  return response.json() as Promise<T>;
}

function googleInput(req: { refs: GenerateRequest["refs"] }, text: string) {
  return [{ role: "user", parts: [
    ...req.refs.map((ref) => ({ inlineData: { mimeType: ref.mime, data: ref.b64 } })),
    { text },
  ] }];
}

async function image(provider: KeyProvider, key: string, req: GenerateRequest, signal: AbortSignal): Promise<ProviderResult> {
  if (provider === "openrouter") return routerImage(req, signal, key);
  if (provider === "gemini") {
    const result = await read<GenerateContentResponse>(await callProvider(provider, key,
      `models/${encodeURIComponent(req.model)}:generateContent`, signal, {
        contents: googleInput(req, req.prompt),
        generationConfig: {
          responseModalities: ["TEXT", "IMAGE"],
          ...(req.aspect !== "auto" && { imageConfig: { aspectRatio: req.aspect } }),
        },
      }));
    const parts = result.candidates?.[0]?.content?.parts ?? [];
    const data = parts.find((part) => part.inlineData?.data)?.inlineData;
    if (!data?.data) throw new ProviderError("No image.");
    return {
      b64: data.data, mime: data.mimeType || "image/png",
      text: parts.filter((p) => !p.thought).map((p) => p.text).filter(Boolean).join("\n").trim() || undefined,
      usage: googleUsage(result.usageMetadata, "image"),
    };
  }
  const options = openAIImage(req);
  let payload: object = options;
  if (req.refs.length) {
    const form = new FormData();
    for (const [field, value] of Object.entries(options)) form.set(field, value);
    for (const [index, ref] of req.refs.entries()) {
      const blob = await fromBase64(ref.mime, ref.b64);
      form.append("image[]", blob, `reference-${index + 1}.${extFor(ref.mime)}`);
    }
    payload = form;
  }
  const path = req.refs.length ? "images/edits" : "images/generations";
  const result = await read<ImagesResponse>(await callProvider(provider, key, path, signal, payload));
  const b64 = result.data?.[0]?.b64_json;
  if (!b64) throw new ProviderError("No image.");
  return { b64, mime: `image/${options.output_format}`, usage: imageUsage(result.usage) };
}

async function expand(provider: KeyProvider, key: string, req: ExpandRequest, signal: AbortSignal) {
  const model = WRITERS[provider];
  return writeVariants(req, signal, provider, model, async (_, text) => {
    if (provider === "openai") {
      const result = await read<OpenAIResponse>(await callProvider(provider, key, "responses", signal, openAIPrompt(req, text, model)));
      const raw = result.output.flatMap((item) => item.type === "message"
        ? item.content.map((part) => part.type === "output_text" ? part.text : "") : []).join("");
      return { raw, charge: price(provider, model, writerUsage(result.usage, result.service_tier)) };
    }
    if (provider === "gemini") {
      const result = await read<GenerateContentResponse>(await callProvider(provider, key, `models/${model}:generateContent`, signal, {
        systemInstruction: { parts: [{ text: SYSTEM }] },
        contents: googleInput(req, text),
        generationConfig: { responseMimeType: "application/json", responseJsonSchema: SCHEMA },
      }));
      const raw = result.candidates?.[0]?.content?.parts?.filter((p) => !p.thought).map((p) => p.text).join("");
      return { raw, charge: price(provider, model, googleUsage(result.usageMetadata, "prompts")) };
    }
    const result = await read<{
      choices: { message: { content: string } }[];
      usage?: Parameters<typeof routerUsage>[0];
    }>(await callProvider(provider, key, "chat/completions", signal, {
      model,
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: [
          ...req.refs.map((ref) => ({ type: "image_url", image_url: { url: `data:${ref.mime};base64,${ref.b64}` } })),
          { type: "text", text },
        ] },
      ],
      response_format: { type: "json_schema", json_schema: { name: "prompts", strict: true, schema: SCHEMA } },
    }));
    return { raw: result.choices?.[0]?.message?.content, charge: price(provider, model, routerUsage(result.usage)) };
  });
}

export async function directRequest(
  provider: string, generate: boolean, body: string, signal: AbortSignal,
): Promise<GenerateResponse | ExpandResponse> {
  if (!acceptsKey(provider)) return { ok: false, error: "Choose a supported provider to generate this image." };
  const label = PROVIDER_LABEL[provider];
  const key = keyFor(provider);
  if (!key) return { ok: false, error: `Add your ${label} key in Settings and try again.` };
  try {
    const req = JSON.parse(body);
    if (!generate) return { ok: true, ...await expand(provider, key, req, signal) };
    const { mime, b64, text, usage } = await image(provider, key, req, signal);
    return { ok: true, image: { mime, b64 }, text, ...price(provider, req.model, usage) };
  } catch (error) {
    signal.throwIfAborted();
    const status = error instanceof ProviderError ? error.status : undefined;
    const reason = status === 401 || status === 403 ? "Check your API key and model permissions in Settings."
      : status === 402 ? "Check your account’s billing and credit balance."
      : status === 400 || status === 404 ? "Check the model, prompt and reference images."
      : error instanceof TypeError ? "Couldn’t reach the provider. Check your connection."
      : generate ? "No image returned. Try a different prompt or model." : "Couldn’t write prompts. Try a different direction.";
    return { ok: false, error: `${label} · ${reason}`, busy: status === 429 || status === 503 };
  }
}
