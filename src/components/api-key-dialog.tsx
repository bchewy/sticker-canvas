"use client";

import { ArrowUpRight, Check, Eye, EyeOff, LockKeyhole, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { editKey, KEY_PROVIDERS, keyProblem, saveKey, useKeys, verifyKey, type KeyProvider } from "@/lib/api-keys";
import { PROVIDER_LABEL, type ModelInfo } from "@/lib/models";
import { useBoard } from "@/lib/store";
import { LabIcon } from "./lab-icon";
import "./api-key-dialog.css";

const getKey = {
  openai: "https://platform.openai.com/api-keys",
  gemini: "https://aistudio.google.com/apikey",
  openrouter: "https://openrouter.ai/settings/keys",
};

export function ApiKeyDialog({ models }: { models: ModelInfo[] }) {
  const provider = useKeys((s) => s.editing);
  return provider && <KeyPanel provider={provider} models={models} />;
}

function KeyPanel({ provider, models }: { provider: KeyProvider; models: ModelInfo[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const configured = useKeys((s) => s.configured);

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  return (
    <dialog ref={dialog} className="key-dialog popover" closedby="any" aria-labelledby="keys-title"
      onClose={() => { if (!dialog.current?.open) useKeys.setState({ editing: null }); }}
      onPaste={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} onKeyUp={(e) => e.stopPropagation()}>
      <header>
        <h2 id="keys-title">Your API keys</h2>
        <button type="button" className="key-icon press" aria-label="Close API keys" onClick={() => dialog.current?.close()}>
          <X size={17} />
        </button>
      </header>
      <p>Choose a provider. You pay them directly for each generation.</p>
      <div className="key-providers" role="group" aria-label="API provider">
        {KEY_PROVIDERS.map((p) => (
          <button type="button" key={p} aria-pressed={provider === p} className="press" onClick={() => editKey(p)}>
            <span aria-hidden><LabIcon lab={p === "gemini" ? "google" : p} size={16} /></span>
            {p === "gemini" ? "Gemini" : PROVIDER_LABEL[p]}
            {configured[p] && <Check aria-label="Key added" size={13} />}
          </button>
        ))}
      </div>
      <KeyForm key={provider} provider={provider} models={models} added={configured[provider]} />
    </dialog>
  );
}

function KeyForm({ provider, models, added }: { provider: KeyProvider; models: ModelInfo[]; added: boolean }) {
  const label = PROVIDER_LABEL[provider];
  const [value, setValue] = useState("");
  const [show, setShow] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const [allowUnverified, setAllowUnverified] = useState(false);
  const check = useRef<AbortController | null>(null);
  useEffect(() => () => check.current?.abort(), []);

  const submit = async () => {
    if (checking) return;
    const key = value.trim();
    const problem = keyProblem(provider, key);
    if (problem) return setError(problem);
    const first = models.find((m) => m.provider === provider);
    if (!first) return setError("Couldn’t load this provider’s models. Reload the canvas and try again.");
    if (!allowUnverified) {
      const controller = new AbortController();
      check.current = controller;
      setChecking(true);
      const result = await verifyKey(provider, key, AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]))
        .catch(() => "unavailable");
      if (controller.signal.aborted) return;
      setChecking(false);
      if (result === "invalid") return setError(`${label} rejected this key. Check it and try again.`);
      if (result !== "verified") {
        setAllowUnverified(true);
        return setError(result === "restricted"
          ? "This key has limited permissions. You can still use it if it has image access."
          : "Couldn’t verify this key. You can still use it or try again later.");
      }
    }
    const { settings, setSettings } = useBoard.getState();
    const keepModel = models.some((m) => m.provider === provider && m.key === settings.modelKey);
    saveKey(provider, key);
    setSettings({
      modelKey: keepModel ? settings.modelKey : first.key,
      providersOff: settings.providersOff.filter((p) => p !== provider),
    });
  };

  return (
    <form onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <div className="key-label">
        <label htmlFor="provider-key">{provider === "gemini" ? "Gemini" : label} API key</label>
        <a href={getKey[provider]} target="_blank" rel="noreferrer">Get a key <ArrowUpRight size={13} /></a>
      </div>
      <div className="key-input">
        <input id="provider-key" type={show ? "text" : "password"} value={value} readOnly={checking}
          placeholder={added ? "Key added · Paste a replacement" : "Paste your API key"}
          autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false}
          maxLength={512} aria-describedby="key-privacy key-error"
          onChange={(e) => { setValue(e.target.value); setError(""); setAllowUnverified(false); }} />
        <button type="button" className="key-icon press" aria-label={show ? "Hide key" : "Show key"}
          onClick={() => setShow(!show)}>{show ? <EyeOff size={16} /> : <Eye size={16} />}</button>
      </div>
      <p role="alert" id="key-error">{error}</p>
      <div id="key-privacy">
        <LockKeyhole size={14} aria-hidden />
        <p>Saved for this tab’s session. Your key, prompts and reference images go directly to {label}.</p>
      </div>
      <footer>
        {added && <button type="button" className="key-remove press" onClick={() => saveKey(provider, null)}>Remove key</button>}
        <button type="submit" className="key-save press" disabled={checking || !value.trim()}>
          {checking ? "Checking…" : allowUnverified ? "Use anyway" : added ? "Replace key" : "Use key"}
        </button>
      </footer>
    </form>
  );
}
