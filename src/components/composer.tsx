"use client";

import { estimate, useLedger } from "@/lib/ledger";
import { useReactFlow } from "@xyflow/react";
import { ArrowUp, Lock, LockOpen, Minus, Paperclip, Plus, Split, X } from "lucide-react";
import { memo, useEffect, useRef, useState } from "react";
import { addImageFiles, startGeneration } from "@/lib/actions";
import { useThumbUrl } from "@/lib/blobs";
import { CONFIRM_ABOVE, generationSettings } from "@/lib/generation";
import { imageFiles } from "@/lib/image-utils";
import {
  ASPECTS,
  MAX_FAN_DEPTH,
  MAX_REFS,
  prettyModelId,
  isGoogle,
  QUALITIES,
  type ModelInfo,
  type ProviderStatus,
} from "@/lib/models";
import { generationBlocked, useBoard } from "@/lib/store";
import { useReveal } from "@/lib/use-reveal";
import { ModelPicker } from "./model-picker";

function RefChip({ id, index }: { id: string; index: number }) {
  const blobId = useBoard((state) => state.nodes.find((n) => n.id === id)?.data.blobId);
  const url = useThumbUrl(blobId);
  const remove = () => {
    const board = useBoard.getState();
    board.setReferences(board.refIds.filter((other) => other !== id));
  };

  return (
    <div className="group relative h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-zinc-800 outline outline-1 outline-white/15">
      {/* eslint-disable-next-line @next/next/no-img-element -- blob: URL */}
      {url && <img src={url} decoding="async" alt={`Reference ${index + 1}`} className="h-full w-full object-cover" />}
      <span className="absolute left-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-white px-1 text-[10px] font-semibold text-black">
        {index + 1}
      </span>
      <button
        type="button"
        aria-label={`Remove reference ${index + 1}`}
        onClick={remove}
        className="absolute inset-0 flex items-center justify-center bg-black/60 text-white opacity-0 transition group-hover:opacity-100 focus-visible:opacity-100"
      >
        <X size={14} />
      </button>
    </div>
  );
}

function Select<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly T[];
  onChange: (value: T) => void;
}) {
  return (
    <label className="flex h-8 items-center gap-1 rounded-lg px-2 text-xs text-zinc-300 transition hover:bg-white/10">
      <span className="text-zinc-500">{label}</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value as T)}
        className="cursor-pointer appearance-none bg-transparent pr-1 outline-none [&>option]:bg-zinc-900"
      >
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </label>
  );
}

const emptyDirections = Array<string>(MAX_FAN_DEPTH - 1).fill("");

type Props = { models: ModelInfo[]; configured: ProviderStatus; fanOutModel: string | null; modelsError?: string };

function ComposerView({ models, configured, fanOutModel, modelsError }: Props) {
  const prompt = useBoard((state) => state.prompt);
  const refIds = useBoard((state) => state.refIds);
  const refsLocked = useBoard((state) => state.refsLocked);
  const settings = useBoard((state) => state.settings);
  const notice = useBoard((state) => state.notice);
  const setSettings = useBoard((state) => state.setSettings);
  const { screenToFlowPosition } = useReactFlow();
  const reveal = useReveal();
  const textarea = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const model = models.find((m) => m.key === settings.modelKey);
  const usable = Boolean(model && configured[model.provider]);
  const ignoresRefs = Boolean(model && !model.refs && refIds.length);
  const canFanOut = fanOutModel !== null;
  const [directions, setDirections] = useState(emptyDirections);
  const config = generationSettings(settings, model, refIds, fanOutModel, directions);
  const { fanOut, count, minCount, maxCount, rounds, total, calls, error, reviewPrompts } = config;
  const expected = useLedger((ledger) => estimate(ledger.entries, config));
  const spendError = useLedger((ledger) => ledger.error);
  const blocked = useBoard(generationBlocked);
  const canSend = !blocked && usable && prompt.trim().length > 0 && !error;
  const [confirmed, setConfirmed] = useState<string>();
  const key = JSON.stringify([prompt, config]);
  const needsConfirm = !reviewPrompts && total > CONFIRM_ABOVE;
  const confirming = needsConfirm && key === confirmed;
  const sendLabel = reviewPrompts ? `Write ${count} prompts`
    : total > 1 ? `${confirming ? "Confirm" : "Generate"} ${total} images` : "Generate";
  const setCount = (next: number) => setSettings(fanOut ? { fanCount: next } : { count: next });

  // Fall back to the first usable model if the saved one is gone or unconfigured.
  useEffect(() => {
    if (!models.length || usable) return;
    const fallback = models.find((m) => configured[m.provider]);
    if (fallback) setSettings({ modelKey: fallback.key });
  }, [models, configured, usable, setSettings]);

  // Grow the textarea with its content.
  useEffect(() => {
    const element = textarea.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, 200)}px`;
  }, [prompt]);

  const viewportCenter = () => screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 - 80 });

  const send = () => {
    if (!canSend || !model) return;
    if (needsConfirm && !confirming) return setConfirmed(key);
    setConfirmed(undefined);
    const ids = startGeneration(config, viewportCenter());
    if (ids.length) setDirections(emptyDirections);
    reveal(ids);
  };

  return (
    <div id="composer" className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex justify-center p-4">
      <div className="pointer-events-auto w-full max-w-3xl rounded-3xl border border-white/10 bg-zinc-900/90 p-2 shadow-2xl backdrop-blur-xl">
        {(refIds.length > 0 || refsLocked) && (
          <div className="flex flex-wrap items-center gap-2 px-1 pt-1 text-xs">
            {refIds.length > 0 && (
              <div className="flex gap-2 overflow-x-auto p-1">
                {refIds.map((id, index) => <RefChip key={id} id={id} index={index} />)}
              </div>
            )}
            <p className="ml-1 min-w-28 flex-1 text-zinc-400">
              {ignoresRefs ? "This model ignores references."
                : !refIds.length ? "Select an image and choose Add as reference, or use the paperclip."
                : refIds.length >= MAX_REFS ? `${refIds.length} of ${MAX_REFS} references`
                : refsLocked ? "Selection won’t change these references."
                : refIds.length > 1 ? "Refer to these by number in your prompt."
                : "Variants will branch from this image."}
            </p>
            <div className="ml-auto flex items-center">
              {refIds.length > 0 && (
                <button type="button" onClick={() => useBoard.getState().setReferences([])}
                  className="press h-8 rounded-lg px-2 text-zinc-400 hover:bg-white/10 hover:text-white">
                  Clear
                </button>
              )}
              <button type="button" aria-pressed={refsLocked} aria-label={refsLocked ? "Unlock references" : "Lock references"}
                title={refsLocked ? "Use the current selection as references" : "Keep references when selection changes"}
                onClick={() => useBoard.getState().toggleLock()}
                className={`press flex h-8 items-center gap-1.5 rounded-lg px-2 transition ${refsLocked ? "bg-white text-black" : "text-zinc-300 hover:bg-white/10 hover:text-white"}`}>
                {refsLocked ? <Lock size={13} /> : <LockOpen size={13} />}
                {refsLocked ? "Locked" : "Lock"}
              </button>
            </div>
          </div>
        )}

        <textarea
          ref={textarea}
          maxLength={fanOut ? 8000 : undefined}
          rows={1}
          value={prompt}
          onChange={(event) => useBoard.getState().setPrompt(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              if (!event.repeat && !confirming) send();
            }
          }}
          placeholder={
            fanOut
              ? `Give a direction, like “as different movie genres”. I’ll write ${count} separate prompts from it…`
              : refIds.length
                ? "Describe the variation you want…"
                : "Describe an image, or select one on the canvas to riff on it…"
          }
          className="block w-full resize-none bg-transparent px-3 py-2.5 text-[15px] leading-6 text-zinc-100 outline-none placeholder:text-zinc-500"
        />

        {rounds > 1 && (
          <div className="mb-1 flex flex-wrap gap-2 px-2">
            {Array.from({ length: rounds - 1 }, (_, i) => (
              <label key={i} className="flex h-8 min-w-52 flex-1 items-center gap-2 rounded-lg bg-white/5 px-2 text-xs text-violet-200 focus-within:ring-1 focus-within:ring-violet-400">
                Round {i + 2}
                <input
                  aria-label={`Round ${i + 2} direction`}
                  placeholder="Use round 1 direction"
                  maxLength={8000}
                  value={directions[i]}
                  onChange={(event) => setDirections(directions.map((text, index) => index === i ? event.target.value : text))}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.repeat && !event.nativeEvent.isComposing && !confirming) send();
                  }}
                  className="min-w-0 flex-1 text-zinc-100 outline-none placeholder:text-zinc-500"
                />
              </label>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-0.5">
          <button
            type="button"
            title="Add reference images"
            aria-label="Add reference images"
            onClick={() => fileInput.current?.click()}
            className="press flex h-8 w-8 items-center justify-center rounded-lg text-zinc-300 transition hover:bg-white/10 hover:text-white"
          >
            <Paperclip size={16} />
          </button>
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(event) => {
              void addImageFiles(imageFiles(event.target.files), viewportCenter());
              event.target.value = "";
            }}
          />

          <ModelPicker
            models={models}
            configured={configured}
            value={model}
            onChange={(next) => setSettings({ modelKey: next.key })}
          />
          <Select label="Ratio" value={settings.aspect} options={ASPECTS} onChange={(aspect) => setSettings({ aspect })} />
          {!isGoogle(model?.provider) && (
            <Select label="Quality" value={settings.quality} options={QUALITIES} onChange={(quality) => setSettings({ quality })} />
          )}
          {!isGoogle(model?.provider) && (
            <label className="flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-xs text-zinc-300 transition hover:bg-white/10">
              <input
                type="checkbox"
                checked={settings.transparent}
                onChange={(event) => setSettings({ transparent: event.target.checked })}
                className="accent-white"
              />
              Transparent
            </label>
          )}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-2 border-t border-white/5 pt-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-pressed={fanOut}
              disabled={!canFanOut}
              title={
                !canFanOut
                  ? "Fan out needs OpenAI or Vertex AI configured to write the prompts"
                  : fanOut
                    ? "Fan out is on: your text is a direction, and each variant gets its own prompt"
                    : "Fan out: write a different prompt for every variant from one direction"
              }
              onClick={() => setSettings({ fanOut: !settings.fanOut })}
              className={`press flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs transition disabled:cursor-not-allowed disabled:opacity-40 ${
                fanOut ? "bg-white text-black" : "text-zinc-300 hover:bg-white/10 hover:text-white"
              }`}
            >
              <Split size={14} className="rotate-90" />
              Fan out
            </button>
            <div className="flex h-8 items-center rounded-lg text-xs text-zinc-300" title="Number of variants">
              <span className="pl-1 text-zinc-400">Variants</span>
              <button
                type="button"
                aria-label="Fewer variants"
                disabled={count <= minCount}
                onClick={() => setCount(count - 1)}
                className="flex h-8 w-6 items-center justify-center rounded-lg hover:bg-white/10 disabled:opacity-30"
              >
                <Minus size={12} />
              </button>
              <span className="w-5 text-center tabular-nums">{count}</span>
              <button
                type="button"
                aria-label="More variants"
                disabled={count >= maxCount}
                onClick={() => setCount(count + 1)}
                className="flex h-8 w-6 items-center justify-center rounded-lg hover:bg-white/10 disabled:opacity-30"
              >
                <Plus size={12} />
              </button>
            </div>
            {fanOut && (
              <div className="flex h-8 items-center rounded-lg text-xs text-zinc-300" title="Each round branches from every result in the previous round.">
                <span className="pl-1 pr-0.5 text-zinc-400">Rounds</span>
                <button
                  type="button"
                  aria-label="Fewer rounds"
                  disabled={rounds <= 1}
                  onClick={() => setSettings({ fanDepth: rounds - 1 })}
                  className="flex h-8 w-6 items-center justify-center rounded-lg hover:bg-white/10 disabled:opacity-30"
                >
                  <Minus size={12} />
                </button>
                <span className="w-4 text-center tabular-nums">{rounds}</span>
                <button
                  type="button"
                  aria-label="More rounds"
                  disabled={!model?.refs || rounds >= MAX_FAN_DEPTH}
                  onClick={() => setSettings({ fanDepth: rounds + 1 })}
                  className="flex h-8 w-6 items-center justify-center rounded-lg hover:bg-white/10 disabled:opacity-30"
                >
                  <Plus size={12} />
                </button>
              </div>
            )}
            {fanOut && (
              <label className="flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-xs text-zinc-300 hover:bg-white/10">
                <input type="checkbox" checked={reviewPrompts} className="accent-violet-300"
                  onChange={(event) => setSettings({ reviewPrompts: event.target.checked })} />
                Review prompts
              </label>
            )}
          </div>
          <div className="ml-auto flex items-center gap-2">
            {expected && !error && usable && (
              <span className="text-xs whitespace-nowrap text-zinc-400 tabular-nums" title="Based on up to 20 recent calls per model">
                about {expected}
              </span>
            )}
            <button
              type="button"
              aria-label={sendLabel}
              title={blocked}
              disabled={!canSend}
              onClick={send}
              className={`press flex h-9 items-center justify-center gap-1.5 rounded-full text-xs font-medium text-black transition disabled:bg-zinc-700 disabled:text-zinc-400 ${total > 1 ? "px-4" : "w-9"} ${confirming ? "bg-amber-300 hover:bg-amber-200" : "bg-white hover:bg-zinc-200"}`}
            >
              {total > 1 && sendLabel}
              <ArrowUp size={16} />
            </button>
          </div>
        </div>

        {modelsError && <p className="px-3 pb-1 pt-2 text-xs text-red-300">{modelsError}</p>}
        {fanOut && (
          <p className="px-3 pb-1 pt-2 text-xs text-zinc-400">
            {reviewPrompts && "Review round 1 before drawing · "}
            {rounds > 1
              ? `${["first", "second", "third"].slice(0, rounds).map((name, i) => `${count ** (i + 1)} ${name} round`).join(" + ")} · ${calls} prompt-writing calls`
              : `${fanOutModel && prettyModelId(fanOutModel)} writes a separate prompt for each variant.`}
            {model && !model.refs && " More rounds need a model that accepts reference images."}
          </p>
        )}
        {model?.provider === "vertex" && config.total > 2 && (
          <p className="px-3 pb-1 pt-2 text-xs text-amber-300/90">
            Vertex AI lets this project make about one image a minute, so {config.total} images will take a while.
            {configured.gemini ? " The same models under Gemini API are much faster." : " Add GEMINI_API_KEY to use the same models without that limit."}
          </p>
        )}
        {spendError && <p role="alert" className="px-3 pb-1 pt-2 text-xs text-amber-300">{spendError}</p>}
        {notice && <p role="alert" className="px-3 pb-1 pt-2 text-xs text-red-300">{notice}</p>}
        {error && <p role="alert" className="px-3 pb-1 pt-2 text-xs text-amber-300">{error}</p>}
        {!modelsError && models.length > 0 && !Object.values(configured).some(Boolean) && (
          <p className="px-3 pb-1 pt-2 text-xs text-amber-300/90">
            No provider is configured yet. Add keys to .env.local and restart the dev server.
          </p>
        )}
      </div>
    </div>
  );
}

export const Composer = memo(ComposerView);
