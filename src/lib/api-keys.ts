"use client";

import { create } from "zustand";
import { PROVIDER_LABEL, type Provider, type ProviderStatus } from "./models";

export const KEY_PROVIDERS = ["openai", "gemini", "openrouter"] as const;
export type KeyProvider = (typeof KEY_PROVIDERS)[number];

export const WRITERS: Record<KeyProvider, string> = {
  openai: "gpt-6.3-astra",
  gemini: "gemini-3.8-flash",
  openrouter: "google/gemini-3.8-flash",
};

const apiBase = {
  openai: "https://api.openai.com/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta",
  openrouter: "https://openrouter.ai/api/v1",
};

export function acceptsKey(provider: string): provider is KeyProvider {
  return KEY_PROVIDERS.some((p) => p === provider);
}

// Only availability goes into the UI store. Never put a key in board data,
// localStorage, a generation request, a URL, or the spend history.
type KeyState = {
  browserKeys: boolean | null;
  configured: ProviderStatus;
  editing: KeyProvider | null;
};
const keys = new Map<KeyProvider, string>();
const keyName = (provider: KeyProvider) => `sticker-canvas:key:${provider}`;
export const useKeys = create<KeyState>(() => ({
  browserKeys: null,
  configured: { openai: false, gemini: false, vertex: false, openrouter: false },
  editing: null,
}));

export function initKeys(browserKeys: boolean) {
  keys.clear();
  const configured = { openai: false, gemini: false, vertex: false, openrouter: false };
  if (browserKeys) {
    try {
      for (const p of KEY_PROVIDERS) {
        const value = sessionStorage.getItem(keyName(p));
        if (value) {
          keys.set(p, value);
          configured[p] = true;
        }
      }
    } catch { /* Storage may be disabled. Keys still work in memory. */ }
  }
  useKeys.setState({ browserKeys, configured });
}

export function editKey(provider: Provider = "openai") {
  useKeys.setState({ editing: acceptsKey(provider) ? provider : "openai" });
}

export function saveKey(provider: KeyProvider, value: string | null) {
  const name = keyName(provider);
  // Remove the old value before attempting a write so a failed replacement
  // cannot silently restore a previous account on reload.
  try {
    sessionStorage.removeItem(name);
    if (value) sessionStorage.setItem(name, value);
  } catch { /* Private browsing can restrict storage. */ }
  if (value) keys.set(provider, value);
  else keys.delete(provider);
  useKeys.setState(({ configured }) => ({
    configured: { ...configured, [provider]: !!value },
    editing: null,
  }));
}

export function keyFor(provider: KeyProvider) {
  return keys.get(provider);
}

// Only provider-owned HTTPS endpoints can receive an API key. The path is
// appended to a fixed base, even when a model name came from a saved board.
export function callProvider(provider: KeyProvider, key: string, path: string, signal: AbortSignal, body?: object) {
  const headers = new Headers();
  if (provider === "gemini") headers.set("x-goog-api-key", key);
  else headers.set("Authorization", `Bearer ${key}`);
  if (body && !(body instanceof FormData)) headers.set("Content-Type", "application/json");
  return fetch(`${apiBase[provider]}/${path}`, {
    method: body ? "POST" : "GET",
    headers,
    body: body instanceof FormData ? body : JSON.stringify(body),
    signal, credentials: "omit", redirect: "error", cache: "no-store", referrerPolicy: "no-referrer",
  });
}

export function keyProblem(provider: KeyProvider, value: string) {
  if (!/^[!-~]{12,512}$/.test(value)) return "Paste the complete API key without spaces.";
  const likely = value.startsWith("sk-or-") ? "openrouter"
    : value.startsWith("sk-") ? "openai"
    : /^(AIza|AQ\.)/.test(value) ? "gemini" : undefined;
  if (likely && provider !== likely) return `This looks like a key for ${PROVIDER_LABEL[likely]}. Switch providers first.`;
}

/** Check credentials without generating, uploading a prompt, or making a paid call. */
export async function verifyKey(provider: KeyProvider, key: string, signal: AbortSignal) {
  const path = { openai: "models", gemini: "models?pageSize=1", openrouter: "key" }[provider];
  const response = await callProvider(provider, key, path, signal);
  // Some restricted keys can generate but have no permission to list models.
  if (response.status === 403) return "restricted";
  if (response.status === 401 || response.status === 400) return "invalid";
  if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) return "unavailable";
  return "verified";
}
