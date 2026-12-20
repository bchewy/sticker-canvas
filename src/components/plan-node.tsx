"use client";

import { NodeCost } from "./cost-label";
import { Handle, NodeToolbar, Position, useReactFlow, type NodeProps } from "@xyflow/react";
import { CornerDownLeft, Sparkles, Trash2 } from "lucide-react";
import { memo } from "react";
import { RetryButton } from "./run-summary";
import { reusePrompt } from "@/lib/actions";
import { prettyModelId } from "@/lib/models";
import type { ImageNode } from "@/lib/store";

function Label({ children }: { children: React.ReactNode }) {
  return <p className="truncate text-[10px] font-medium uppercase leading-[14px] tracking-wide text-violet-300/70">{children}</p>;
}

function PlanNodeToolbar({ id, brief, refIds }: { id: string; brief: string; refIds?: string[] }) {
  const { deleteElements } = useReactFlow();
  const button = "press flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs text-zinc-300 transition hover:bg-white/10 hover:text-white";
  return (
    <NodeToolbar isVisible position={Position.Top} offset={10}>
      <div className="flex items-center gap-0.5 rounded-xl border border-white/10 bg-zinc-900/95 p-1 shadow-xl backdrop-blur">
        <button type="button" className={button} title="Put this direction back in the composer" onClick={() => reusePrompt(brief, refIds)}>
          <CornerDownLeft size={14} /> Reuse direction
        </button>
        <button type="button" className={button} title="Delete" aria-label="Delete" onClick={() => void deleteElements({ nodes: [{ id }] })}>
          <Trash2 size={14} />
        </button>
      </div>
    </NodeToolbar>
  );
}

function PlanNodeView({ id, data, selected }: NodeProps<ImageNode>) {
  const plan = data.plan;
  if (!plan) return null;

  const writing = data.status === "loading";
  const status = writing ? "writing…" : data.status === "error" ? `round ${plan.level ?? 1} failed` : `round ${plan.level ?? 1}`;

  return (
    <div className="relative" style={{ width: data.w, height: data.h }}>
      <Handle type="target" position={Position.Left} isConnectable={false} />
      <Handle type="source" position={Position.Right} isConnectable={false} />

      {selected && <PlanNodeToolbar id={id} brief={plan.brief} refIds={data.request?.refIds} />}

      <div className="tile-body h-full w-full">
        <div
          className={`plan-card flex h-full flex-col gap-1.5 overflow-hidden rounded-2xl border border-violet-400/25 bg-[#1a1030] p-3 text-xs leading-[18px] outline outline-offset-2 transition-[outline-color] ${
            selected ? "shadow-2xl outline-2 outline-white" : "outline-1 outline-transparent"
          }`}
        >
          <div className="flex items-center gap-1.5 font-medium text-violet-200">
            <Sparkles size={13} className={`shrink-0 ${writing && plan.prompts ? "motion-safe:animate-pulse" : ""}`} />
            <span className="truncate">{prettyModelId(plan.writer)}</span>
            {data.status === "ready" && <NodeCost id={id} />}
            <span className="ml-auto shrink-0 font-normal text-violet-300/80">{status}</span>
          </div>

          <div className="plan-card-details">
            <Label>Direction</Label>
            <p className="line-clamp-2 break-words leading-4 text-zinc-100">“{plan.brief}”</p>
          </div>

          {plan.parentPrompt && (
            <div className="plan-card-details">
              <Label>Building on the image made from</Label>
              <p className="line-clamp-2 break-words leading-4 text-zinc-400">{plan.parentPrompt}</p>
            </div>
          )}

          {data.status === "error" ? (
            <div className="flex items-center gap-2 text-red-200">
              <p className="line-clamp-2 min-w-0 flex-1 break-words" title={data.error}>{data.error}</p>
              {data.request && <RetryButton ids={[id]} />}
            </div>
          ) : (
            <div className="plan-card-details">
              {plan.review === "pending" ? (
                <p className="text-xs font-medium text-amber-200">Waiting for your review</p>
              ) : <Label>
                {writing ? "Writing" : "Wrote"} {plan.count} prompt{plan.count === 1 ? "" : "s"} for {plan.imageModel}
              </Label>}
              {plan.prompts ? (
                <ol className="mt-0.5">
                  {plan.prompts.map((prompt, index) => (
                    <li key={index} className="flex gap-1.5 text-zinc-200" title={prompt}>
                      <span className="w-3 shrink-0 text-right tabular-nums text-violet-300/60">{index + 1}</span>
                      {plan.names?.[index] && <span className="max-w-[60%] shrink-0 truncate font-medium text-violet-200">{plan.names[index]}</span>}
                      <span className="truncate">{prompt}</span>
                    </li>
                  ))}
                </ol>
              ) : (
                <div className={`mt-1 flex flex-col gap-2 ${writing ? "motion-safe:animate-pulse" : ""}`}>
                  {Array.from({ length: plan.count }, (_, index) => (
                    <div key={index} className="h-3 rounded bg-violet-300/10" />
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export const PlanNode = memo(PlanNodeView);
