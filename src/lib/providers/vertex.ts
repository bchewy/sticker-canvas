import { googleUsage } from "../pricing";
import { GoogleGenAI, Modality } from "@google/genai";
import type { GenerateRequest } from "@/lib/models";
import { ProviderError, type ProviderFn, type ProviderResult } from "./shared";

export const vertexConfigured = () => Boolean(process.env.GOOGLE_CLOUD_PROJECT);

function client() {
  // Locally this uses gcloud application-default credentials. On a host without
  // them, put a service-account key in GOOGLE_SERVICE_ACCOUNT_JSON.
  const json = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  return new GoogleGenAI({
    vertexai: true,
    project: process.env.GOOGLE_CLOUD_PROJECT,
    location: process.env.GOOGLE_CLOUD_LOCATION || "global",
    ...(json ? { googleAuthOptions: { credentials: JSON.parse(json) } } : {}),
  });
}

export const generateVertex: ProviderFn = async (req, signal) => {
  if (!vertexConfigured()) throw new ProviderError("GOOGLE_CLOUD_PROJECT is not set.");
  return generateWith(client(), req, signal);
};

/** One image from a Google image model, through whichever Google API the client talks to. */
export async function generateWith(google: GoogleGenAI, req: GenerateRequest, signal: AbortSignal): Promise<ProviderResult> {
  const response = await google.models.generateContent({
    model: req.model,
    contents: [
      {
        role: "user",
        parts: [
          ...req.refs.map((ref) => ({ inlineData: { mimeType: ref.mime, data: ref.b64 } })),
          { text: req.prompt },
        ],
      },
    ],
    config: {
      abortSignal: signal,
      httpOptions: { retryOptions: { attempts: 1 } },
      responseModalities: [Modality.TEXT, Modality.IMAGE],
      ...(req.aspect !== "auto" ? { imageConfig: { aspectRatio: req.aspect } } : {}),
    },
  });

  const parts = response.candidates?.[0]?.content?.parts ?? [];
  const image = parts.find((part) => part.inlineData?.data)?.inlineData;
  const text = parts
    .map((part) => part.text)
    .filter(Boolean)
    .join("\n")
    .trim();

  if (!image?.data) {
    const reason = response.candidates?.[0]?.finishReason ?? response.promptFeedback?.blockReason;
    throw new ProviderError(text || `Gemini returned no image${reason ? ` (${reason})` : ""}.`);
  }
  return { mime: image.mimeType || "image/png", b64: image.data, text: text || undefined, usage: googleUsage(response.usageMetadata, "image") };
}
