"use client";

import { reusePrompt } from "@/lib/actions";
import { NodeCost } from "./cost-label";
import { useReactFlow } from "@xyflow/react";
import { ArrowDownRight, Check, Copy, CornerDownLeft, Plus, Sparkles, Trash2, TriangleAlert, X } from "lucide-react";
import { memo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { useThumbUrl } from "@/lib/blobs";
import { boardFrame } from "@/lib/board-frame";
import { forgetCopiedImages } from "@/lib/clipboard";
import { CONFIRM_ABOVE, retryTotal } from "@/lib/generation";
import { prettyModelId } from "@/lib/models";
import { cameraMs } from "@/lib/motion";
import { approvePlan, discardPlan, reviewLimit } from "@/lib/plan-review";
import { generationBlocked, useBoard, type ImageData, type PlanInfo } from "@/lib/store";

const label = "text-[10px] font-medium uppercase tracking-wider text-violet-300";
const action = "press inline-flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-lg px-2 text-xs text-zinc-400 hover:bg-white/10 hover:text-white";
const countLabel = (count: number) => `${count} prompt${count === 1 ? "" : "s"}`;

function CopyPrompt({ prompt, number }: { prompt: string; number: number }) {
  const [status, setStatus] = useState("Copy");

  async function copy() {
    try {
      forgetCopiedImages();
      await navigator.clipboard.writeText(prompt);
      setStatus("Copied");
    } catch {
      setStatus("Copy failed");
    }
    setTimeout(() => setStatus("Copy"), 1800);
  }

  return (
    <button type="button" className={action} aria-label={`${status} prompt ${number}`} onClick={copy}>
      {status === "Copied" ? <Check size={12} /> : <Copy size={12} />}
      <span aria-live="polite">{status}</span>
    </button>
  );
}

function Variant({ data }: { data?: ImageData }) {
  const url = useThumbUrl(data?.blobId);
  if (!data) return <span className="text-zinc-400">Image deleted</span>;
  if (data.status === "error") return <span className="text-red-300">Failed</span>;
  if (data.status === "loading") {
    const status = data.stage === "prompting" ? "Writing…" : data.stage === "queued" ? "Queued"
      : data.stage === "retrying" ? "Busy, retrying…" : "Generating…";
    return <span className="text-violet-200">{status}</span>;
  }
  if (!data.blobId || url === null) return <span className="text-zinc-400">Image unavailable</span>;
  if (!url) return <span className="shimmer -order-1 size-10 rounded-lg" />;
  // eslint-disable-next-line @next/next/no-img-element -- local blob URL
  return <img src={url} decoding="async" alt="" className="checker -order-1 size-10 rounded-lg object-cover ring-1 ring-white/10" />;
}

function PromptList({ id, prompts, names }: { id: string; prompts: string[]; names?: string[] }) {
  const variantIds = useBoard(useShallow((state) =>
    state.edges.filter((edge) => edge.source === id).map((edge) => edge.target),
  ));
  const variantData = useBoard(useShallow((state) => {
    const byId = new Map(state.nodes.map((node) => [node.id, node.data]));
    return variantIds.map((targetId) => byId.get(targetId));
  }));
  const { fitView } = useReactFlow();

  // Deleting a variant removes its edge, shifting all subsequent targets.
  // Leave a gap until the next surviving image's prompt matches again.
  let next = 0;
  const rows = prompts.map((prompt, index) => {
    const targetId = variantIds[next];
    const data = variantData[next];
    const missing = prompts.length - index > variantIds.length - next;
    if (missing && data?.request?.prompt !== prompt) return undefined;
    next++;
    return targetId && data ? { id: targetId, data } : undefined;
  });

  function reveal(variantId: string) {
    useBoard.getState().select([variantId]);
    // Selecting an image can add a reference row to the composer.
    requestAnimationFrame(() => {
      void fitView({
        nodes: [{ id: variantId }],
        maxZoom: 1,
        duration: cameraMs(250),
        padding: boardFrame().padding,
      });
    });
  }

  return (
    <>
      <h3 className={label}>{countLabel(prompts.length)}</h3>
      <ol className="divide-y divide-white/10">
        {prompts.map((prompt, index) => {
          const variant = rows[index];
          return (
            <li key={index} className="relative py-1.5">
              <button
                type="button"
                disabled={!variant}
                title={variant ? "Show image on canvas" : undefined}
                className="-mx-2 block w-[calc(100%+1rem)] rounded-xl p-2 text-left enabled:cursor-pointer enabled:hover:bg-white/5"
                onClick={() => variant && reveal(variant.id)}
              >
                <span className="flex min-h-7 items-center gap-2 pr-24 text-xs">
                  <span className="text-violet-300">{names?.[index] || `Prompt ${index + 1}`}</span>
                  <Variant data={variant?.data} />
                  {variant?.data.status === "ready" && <NodeCost id={variant.id} />}
                </span>
                <span className="mt-1.5 block whitespace-pre-wrap text-zinc-200">{prompt}</span>
                {variant?.data.error && <span className="mt-1.5 block text-red-300">{variant.data.error}</span>}
              </button>
              <div className="absolute top-4 -right-2">
                <CopyPrompt prompt={prompt} number={index + 1} />
              </div>
            </li>
          );
        })}
      </ol>
    </>
  );
}

type Draft = NonNullable<PlanInfo["draft"]>;

function Editor({ prompts, update, plan, limit }: { prompts: Draft; update: (draft: Draft) => void; plan: PlanInfo; limit: number }) {
  const lastField = useRef<HTMLTextAreaElement>(null);
  return (
    <>
      <h3 className={label}>Review {countLabel(prompts.length)}</h3>
      <p className="mt-1 text-xs text-zinc-400">Nothing has been drawn yet.</p>
      <ol className="mt-3 space-y-3">
        {prompts.map(({ key, text }, index) => (
          <li key={key} className="grid grid-cols-[1fr_auto] items-start gap-x-2 gap-y-1">
            <span className="col-span-2 text-xs text-violet-300">
              {plan.prompts?.[key] === text.trim() && plan.names?.[key] ? `${index + 1}. ${plan.names[key]}` : `Prompt ${index + 1}`}
            </span>
            <textarea
              maxLength={8000}
              ref={index === prompts.length - 1 ? lastField : undefined}
              aria-label={`Prompt ${index + 1}`}
              rows={2}
              placeholder="Describe an image…"
              className="field-sizing-content min-h-14 min-w-0 flex-1 resize-none rounded-xl border border-white/10 bg-black/20 p-2 text-zinc-100 placeholder:text-zinc-500 focus:border-violet-400"
              value={text}
              onChange={(event) => update(prompts.map((item) => item.key === key ? { key, text: event.target.value } : item))}
            />
            <button
              type="button"
              className={`${action} -mr-2 mt-0.5 hover:text-red-300`}
              aria-label={`Remove prompt ${index + 1}`}
              onClick={() => update(prompts.filter((item) => item.key !== key))}
            >
              <Trash2 size={14} />
            </button>
          </li>
        ))}
      </ol>
      <button
        type="button"
        disabled={prompts.length >= limit}
        title={`Up to ${limit} prompts for this run`}
        className={`${action} mt-2 ml-3 text-violet-200 disabled:opacity-50`}
        onClick={() => {
          const key = Math.max(plan.count, (prompts.at(-1)?.key ?? -1) + 1);
          update([...prompts, { key, text: "" }]);
          requestAnimationFrame(() => lastField.current?.focus());
        }}
      >
        <Plus size={14} /> Add prompt
      </button>
    </>
  );
}

function Direction({ plan, refIds }: { plan: PlanInfo; refIds?: string[] }) {
  return (
    <div className="mb-4 border-b border-white/10 pb-4">
      <div className="-mr-2 flex items-center justify-between">
        <h3 className={label}>Direction</h3>
        <button type="button" className={action} onClick={() => reusePrompt(plan.brief, refIds)}>
          <CornerDownLeft size={13} /> Reuse direction
        </button>
      </div>
      <p className="whitespace-pre-wrap text-sm text-white">{plan.brief}</p>
      {plan.parentPrompt && (
        <>
          <h3 className={`${label} mt-4`}>Building on the image made from</h3>
          <p className="mt-1 whitespace-pre-wrap text-zinc-300">{plan.parentPrompt}</p>
        </>
      )}
    </div>
  );
}

function PlanPanelBody({ id }: { id: string }) {
  const blocked = useBoard(generationBlocked);
  const data = useBoard((state) => state.nodes.find((node) => node.id === id)?.data);
  const plan = data?.plan;

  const [confirmed, setConfirmed] = useState<PlanInfo>();
  if (!data || !plan) return null;
  const draft = plan.review === "pending" ? plan.draft ?? plan.prompts?.map((text, key) => ({ key, text })) : undefined;
  const edited = draft?.map(({ text }) => text.trim());
  const total = retryTotal(data.round, edited?.length ?? 0);
  const confirming = total > CONFIRM_ABOVE && confirmed === plan;

  return (
    <>
      <header className="flex items-start justify-between gap-2 border-b border-white/10 bg-violet-400/5 px-4 py-3">
        <div>
          <h2 className="flex items-center gap-2 font-medium text-violet-200">
            <Sparkles size={15} className="shrink-0" />
            <span className="truncate">{prettyModelId(plan.writer)}</span>
            {data.status === "ready" && <NodeCost id={id} />}
            <span className="shrink-0 text-xs font-normal text-violet-300/80">round {plan.level ?? 1}</span>
          </h2>
          <p className="mt-1 flex items-center gap-2 text-xs text-zinc-300">
            <ArrowDownRight size={15} className="shrink-0 text-zinc-500" />
            {plan.imageModel}
          </p>
        </div>
        <button type="button" aria-label="Close plan" className={`${action} -mr-2`} onClick={() => useBoard.getState().select([])}>
          <X size={16} />
        </button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-3 pb-4">
        <Direction plan={plan} refIds={data.request?.refIds} />
        {draft ? (
          <Editor prompts={draft} plan={plan} limit={reviewLimit(data.round)}
            update={(draft) => useBoard.getState().patchNode(id, { plan: { ...plan, draft } })} />
        ) : data.status === "error" ? (
          <p role="alert" className="flex items-start gap-2 text-red-300">
            <TriangleAlert size={15} className="mt-0.5 shrink-0" /> {data.error || "Couldn’t write prompts."}
          </p>
        ) : data.status === "loading" ? (
          <p role="status" className="flex items-center gap-2 text-violet-200">
            <Sparkles size={14} className="motion-safe:animate-pulse" /> Writing {countLabel(plan.count)}…
          </p>
        ) : plan.prompts?.length ? (
          <PromptList id={id} prompts={plan.prompts} names={plan.names} />
        ) : (
          <p className="text-zinc-400">No prompts available.</p>
        )}
      </div>

      {edited && (
        <footer className="flex items-center justify-between gap-3 border-t border-white/10 p-3">
          <button type="button" className={`${action} h-9 text-zinc-300`} onClick={() => discardPlan(id)}>Discard</button>
          <button
            type="button"
            title={blocked}
            disabled={!!blocked || !edited.length || edited.some((text) => !text)}
            className={`press h-9 flex-1 rounded-xl text-xs font-medium text-violet-950 disabled:opacity-40 ${confirming ? "bg-amber-300 hover:bg-amber-200" : "bg-violet-200 hover:bg-violet-100"}`}
            onClick={() => {
              if (total > CONFIRM_ABOVE && !confirming) return setConfirmed(plan);
              approvePlan(id, edited);
            }}
          >
            {confirming ? "Confirm" : "Draw"} {total} image{total === 1 ? "" : "s"}
          </button>
        </footer>
      )}
    </>
  );
}

function PlanPanelView() {
  const planId = useBoard((state) => state.soleSelectedPlanId);
  if (!planId) return null;
  // The shell stays mounted from one plan to the next, so its entrance plays
  // only when the panel opens. The key resets the contents for each plan.
  return (
    <aside
      aria-label="Fan-out plan"
      onKeyDown={(event) => event.stopPropagation()}
      onKeyUp={(event) => event.stopPropagation()}
      onPaste={(event) => event.stopPropagation()}
      className="plan-panel fixed top-20 right-4 bottom-4 z-20 flex w-[min(376px,calc(100vw-32px))] flex-col overflow-hidden
        rounded-2xl border border-white/10 bg-zinc-900 text-[13px] leading-5 wrap-anywhere shadow-2xl
        max-[630px]:top-[110px] max-[1456px]:bottom-(--composer-height)
        [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-violet-300"
    >
      <PlanPanelBody key={planId} id={planId} />
    </aside>
  );
}

export const PlanPanel = memo(PlanPanelView);
