import "server-only";
import { openAIPrompt, SCHEMA, SYSTEM, writeVariants, type ExpandRequest } from "./variants";
import { googleUsage, price, writerUsage } from "./pricing";
import { GoogleGenAI } from "@google/genai";
import OpenAI from "openai";
import { openaiConfigured } from "./providers/openai";
import { ProviderError } from "./providers/shared";
import { vertexConfigured } from "./providers/vertex";

export { MAX_FAN_OUT } from "./models";

export type { ExpandRequest } from "./variants";

const OPENAI_TEXT_MODEL = process.env.OPENAI_TEXT_MODEL || "gpt-6.3-astra";
const VERTEX_TEXT_MODEL = process.env.VERTEX_TEXT_MODEL || "gemini-3.8-flash";

async function expandOpenAI(req: ExpandRequest, text: string, signal: AbortSignal) {
  const response = await new OpenAI().responses.create(openAIPrompt(req, text, OPENAI_TEXT_MODEL), { signal });
  return {
    raw: response.output_text,
    charge: price("openai", OPENAI_TEXT_MODEL, writerUsage(response.usage, response.service_tier)),
  };
}

async function expandVertex(req: ExpandRequest, text: string, signal: AbortSignal) {
  const json = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  const client = new GoogleGenAI({
    vertexai: true,
    project: process.env.GOOGLE_CLOUD_PROJECT,
    location: process.env.GOOGLE_CLOUD_LOCATION || "global",
    ...(json ? { googleAuthOptions: { credentials: JSON.parse(json) } } : {}),
  });
  const response = await client.models.generateContent({
    model: VERTEX_TEXT_MODEL,
    contents: [
      {
        role: "user",
        parts: [...req.refs.map((ref) => ({ inlineData: { mimeType: ref.mime, data: ref.b64 } })), { text }],
      },
    ],
    config: { abortSignal: signal, systemInstruction: SYSTEM, responseMimeType: "application/json", responseJsonSchema: SCHEMA },
  });
  return {
    raw: response.text,
    charge: price("vertex", VERTEX_TEXT_MODEL, googleUsage(response.usageMetadata, "prompts")),
  };
}

/** The model that will write fan-out prompts, or null when neither provider is set up. */
export const expandModel = () => (openaiConfigured() ? OPENAI_TEXT_MODEL : vertexConfigured() ? VERTEX_TEXT_MODEL : null);

export async function expandPrompts(req: ExpandRequest, signal: AbortSignal) {
  if (openaiConfigured()) return writeVariants(req, signal, "openai", OPENAI_TEXT_MODEL, expandOpenAI);
  if (vertexConfigured()) return writeVariants(req, signal, "vertex", VERTEX_TEXT_MODEL, expandVertex);
  throw new ProviderError("Fan-out needs OpenAI or Vertex AI configured to write the prompts.");
}
