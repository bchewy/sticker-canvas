"use client";

import { useReactFlow } from "@xyflow/react";
import { ArrowUp, KeyRound, Paperclip } from "lucide-react";
import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { addImageFiles, startGeneration } from "@/lib/actions";
import { acceptsKey, editKey, useKeys, WRITERS } from "@/lib/api-keys";
import { isAttachment } from "@/lib/blobs";
import { CONFIRM_ABOVE, generationSettings } from "@/lib/generation";
import { imageFiles } from "@/lib/image-utils";
import { estimate, useLedger } from "@/lib/ledger";
import { MAX_FAN_DEPTH, MAX_REFS, type ModelInfo, type ProviderStatus } from "@/lib/models";
import { describePrompt } from "@/lib/prompt";
import { generationBlocked, useBoard } from "@/lib/store";
import { canvasCenter, useReveal } from "@/lib/use-reveal";
import { GenerationOptions } from "./generation-options";
import { ModelPicker } from "./model-picker";
import { PromptField } from "./prompt-field";
import "./composer.css";

const emptyDirections = Array<string>(MAX_FAN_DEPTH - 1).fill("");

type Props = { models: ModelInfo[]; configured: ProviderStatus; fanOutModel: string | null; modelsError?: string };

function ComposerView({ models, configured, fanOutModel: serverWriter, modelsError }: Props) {
  const draft = useBoard((state) => state.prompt);
  const refIds = useBoard((state) => state.refIds);
  const { text: prompt, missing } = describePrompt(draft, refIds);
  const canRestore = useBoard((state) => !!missing.length && refIds.length + missing.length <= MAX_REFS &&
    missing.every((id) => state.nodes.some((node) => node.id === id && node.data.blobId)));
  const settings = useBoard((state) => state.settings);
  const notice = useBoard((state) => state.notice);
  const setSettings = useBoard((state) => state.setSettings);
  const { screenToFlowPosition } = useReactFlow();
  const reveal = useReveal();
  const dock = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const model = models.find((m) => m.key === settings.modelKey);
  const browserKeys = useKeys((state) => state.browserKeys);
  const needsKey = browserKeys && !Object.values(configured).some(Boolean);
  const fanOutModel = browserKeys && model && acceptsKey(model.provider) ? WRITERS[model.provider] : serverWriter;
  const usable = Boolean(model && configured[model.provider]);
  const [directions, setDirections] = useState(emptyDirections);
  const config = generationSettings(settings, model, refIds, fanOutModel, directions);
  const { fanOut, count, total, reviewPrompts } = config;
  const error = config.error ?? (missing.length ? canRestore ? "Your prompt mentions an unattached image." : "Reattach the highlighted image or delete its mention."
    : fanOut && prompt.length > 8000 ? "Use at most 8,000 characters for the direction." : undefined);
  const expected = useLedger((ledger) => estimate(ledger.entries, config));
  const spendError = useLedger((ledger) => ledger.error);
  const blocked = useBoard(generationBlocked);
  const canSend = !blocked && usable && prompt.trim().length > 0 && !error;
  const [confirmed, setConfirmed] = useState<string>();
  const needsConfirm = !reviewPrompts && total > CONFIRM_ABOVE;
  const key = needsConfirm ? JSON.stringify([prompt, config]) : undefined;
  const confirming = needsConfirm && key === confirmed;
  // Editing then reverting the prompt or options still requires a fresh confirmation.
  if (confirmed && !confirming) setConfirmed(undefined);
  const sendLabel = reviewPrompts ? `Write ${count} prompts`
    : total > 1 ? `${confirming ? "Confirm" : "Generate"} ${total} images` : "Generate";

  // Fall back to the first usable model if the saved one is gone or unconfigured.
  useEffect(() => {
    if (!models.length || usable) return;
    const fallback = models.find((m) => configured[m.provider]);
    if (fallback) setSettings({ modelKey: fallback.key });
  }, [models, configured, usable, setSettings]);

  // Reserve exactly the space used by the dock, including references and notices.
  useLayoutEffect(() => {
    const element = dock.current!;
    const container = element.parentElement!;
    const observer = new ResizeObserver(() => {
      container.style.setProperty("--composer-height", `${element.offsetHeight}px`);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // A large attachment batch can extend below the prompt. Frame the newly
  // committed images only when they landed outside the usable canvas.
  useEffect(() => useBoard.subscribe((state, previous) => {
    const count = previous.uploads.length - state.uploads.length;
    if (count <= 0) return;
    const added = previous.uploads.slice(0, count).filter((n) => n.data.blobId && isAttachment(n.data.blobId));
    if (added.length) reveal(added.map((node) => node.id));
  }), [reveal]);

  const viewportCenter = () => screenToFlowPosition(canvasCenter());
  const send = () => {
    if (needsKey) return editKey(model?.provider);
    if (!canSend || !model) return;
    if (needsConfirm && !confirming) return setConfirmed(key);
    setConfirmed(undefined);
    const ids = startGeneration(config, viewportCenter());
    if (ids.length) setDirections(emptyDirections);
    reveal(ids, !fanOut && refIds.length > 1);
  };

  return (
    <div id="composer" ref={dock}>
      <div className="composer-shell" role="group" aria-label="Image composer">
        <PromptField fanOut={fanOut} upload={() => fileInput.current?.click()} submit={() => { if (!confirming) send(); }} />
        <div className="composer-actions">
          <button
            type="button"
            title="Add reference images"
            aria-label="Add reference images"
            onClick={() => fileInput.current?.click()}
            className="composer-attach press"
          >
            <Paperclip size={17} />
          </button>
          <input
            id="canvas-upload"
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
          <ModelPicker models={models} configured={configured} value={model}
            onChange={(next) => setSettings({ modelKey: next.key })} />
          <GenerationOptions config={config} fanOutModel={fanOutModel} directions={directions}
            onDirection={(i, text) => setDirections(directions.map((old, index) => index === i ? text : old))} />
        </div>
        {expected && !error && usable && (
          <span className="composer-cost" title="Estimated from up to 20 recent calls per model">
            <span className="sr-only">Estimated cost </span>≈{expected}
          </span>
        )}
        {needsKey ? (
          <button type="button" aria-label="Add API key" aria-haspopup="dialog" className="composer-send press connect-key" onClick={send}>
            <KeyRound size={15} /> <span>Add API key</span>
          </button>
        ) : <button
          type="button"
          aria-label={sendLabel}
          title={blocked ?? sendLabel}
          disabled={!canSend}
          onClick={(event) => { if (event.detail <= 1) send(); }}
          onKeyDown={(event) => { if (event.repeat && event.key === "Enter") event.preventDefault(); }}
          className="composer-send press"
          data-confirm={confirming || undefined}
          data-review={reviewPrompts || undefined}
        >
          {reviewPrompts ? <span>Write {count}<span className="option-unit"> prompts</span></span>
            : <span>{confirming ? `Confirm ${total}` : "Generate"}</span>}
          <ArrowUp size={17} strokeWidth={2.2} />
        </button>}
        <div className="composer-messages">
          {confirming && <p role="status">Confirm to generate {total} images. Requests may be billed individually.</p>}
          {modelsError && <p role="alert">{modelsError}</p>}
          {model?.provider === "vertex" && total > 2 && (
            <p>Vertex AI allows about one image per minute on this project.</p>
          )}
          {spendError && <p role="alert">{spendError}</p>}
          {notice && <p role="alert" className="text-red-300">{notice}</p>}
          {error && (
            <p role="alert">
              {error}
              {canRestore && !config.error && (
                <button type="button" className="ml-2 min-h-6 font-medium underline underline-offset-2"
                  onClick={() => useBoard.getState().setReferences([...refIds, ...missing])}>
                  Reattach
                </button>
              )}
            </p>
          )}
          {!browserKeys && !modelsError && models.length > 0 && !Object.values(configured).some(Boolean) && (
            <p>Enable a provider in Settings or add a key to .env.local and restart.</p>
          )}
        </div>
      </div>
    </div>
  );
}

export const Composer = memo(ComposerView);
