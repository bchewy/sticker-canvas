import { GoogleGenAI } from "@google/genai";
import { ProviderError, type ProviderFn } from "./shared";
import { generateWith } from "./vertex";

export const geminiConfigured = () => Boolean(process.env.GEMINI_API_KEY);

/** Google's image models through the Gemini API, authenticated with an AI Studio key. */
export const generateGemini: ProviderFn = async (req, signal) => {
  if (!geminiConfigured()) throw new ProviderError("GEMINI_API_KEY is not set.");
  return generateWith(new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY }), req, signal);
};
