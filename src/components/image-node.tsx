"use client";

import { TransparentButton } from "./transparent-button";
import { NodeCost } from "./cost-label";
import { Handle, NodeToolbar, Position, useReactFlow, useViewportStore, type NodeProps } from "@xyflow/react";
import { CornerDownLeft, Download, Expand, Minus, Plus, RotateCw, Sparkles, Trash2, TriangleAlert } from "lucide-react";
import { memo, useEffect, useState } from "react";
import { downloadNode, regenerate, retryNode, reusePrompt } from "@/lib/actions";
import { takeArrival, useBlobUrl, useThumbUrl } from "@/lib/blobs";
import { useHighZoomNode } from "@/lib/high-zoom";
import { ROW_RAIL } from "@/lib/lineage";
import { MAX_REFS } from "@/lib/models";
import { generationBlocked, useBoard, type ImageData, type ImageNode as ImageNodeType } from "@/lib/store";
import { useReveal } from "@/lib/use-reveal";
import { openViewer } from "@/lib/viewer";

function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(since);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <span className="tabular-nums">{Math.max(0, Math.round((now - since) / 1000))}s</span>;
}

const toolButton = "press flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs text-zinc-300 transition hover:bg-white/10 hover:text-white disabled:opacity-40";

function ToolButton({ label, onClick, children, blocked }: { label: string; blocked?: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      title={blocked ?? label}
      disabled={!!blocked}
      aria-label={label}
      onClick={onClick}
      className={toolButton}
    >
      {children}
    </button>
  );
}

function ImageNodeToolbar({ id, data, hasUrl, refIndex, x, y }: {
  id: string; data: ImageData; hasUrl: boolean; refIndex: number; x: number; y: number;
}) {
  const blocked = useBoard(generationBlocked);
  const refsLocked = useBoard((state) => state.refsLocked);
  const { deleteElements, getNode } = useReactFlow<ImageNodeType>();
  const reveal = useReveal();
  const self = () => getNode(id);
  const request = data.request;
  const refLabel = refIndex < 0 ? "Add as reference" : "Remove reference";
  // Only the selected image subscribes. Keep its actions clear of the
  // incoming arrow, the screen edges and the board controls.
  const offset = useViewportStore(({ transform: [dx, dy, zoom], width }) => {
    const cx = dx + (x + data.w / 2) * zoom;
    const gap = request ? Math.ceil(ROW_RAIL * zoom) + 8 : 10;
    const halfWidth = request ? 250 : 150;
    if (width <= 630 || zoom < 0.72 || cx < halfWidth || cx > width - halfWidth || dy + y * zoom < 112 + gap) return 0;
    return gap;
  });

  return (
    <NodeToolbar className="image-tools" data-docked={!offset || undefined} isVisible position={Position.Top} offset={offset}>
      <div className="flex items-center gap-0.5 rounded-xl border border-white/10 bg-zinc-900/95 p-1 shadow-xl backdrop-blur">
        {data.status === "ready" && hasUrl && (
          <ToolButton label="View" onClick={() => openViewer(id)}>
            <Expand size={14} /><span>View</span>
          </ToolButton>
        )}
        {data.status === "ready" && hasUrl && (
          <ToolButton label="Download" onClick={() => self() && void downloadNode(self()!)}>
            <Download size={14} />
          </ToolButton>
        )}
        {data.status === "ready" && hasUrl && <TransparentButton id={id} className={toolButton} />}
        {refsLocked && data.status === "ready" && hasUrl && (
          <ToolButton label={refLabel} onClick={() => {
            const { refIds, setReferences } = useBoard.getState();
            setReferences(refIndex < 0 ? [...refIds, id] : refIds.filter((other) => other !== id));
          }}>
            {refIndex < 0 ? <Plus size={14} /> : <Minus size={14} />}
            <span>{refLabel}</span>
          </ToolButton>
        )}
        {request && data.status !== "loading" && (
          <>
            <ToolButton label="Reuse prompt" onClick={() => reusePrompt(request.prompt, request.refIds)}>
              <CornerDownLeft size={14} /><span>Reuse prompt</span>
            </ToolButton>
            {data.status === "ready" ? (
              <ToolButton blocked={blocked} label="Generate another from the same prompt" onClick={() => self() && reveal(regenerate(self()!))}>
                <Sparkles size={14} /><span>Another</span>
              </ToolButton>
            ) : (
              <ToolButton blocked={blocked} label="Retry" onClick={() => void retryNode(id)}>
                <RotateCw size={14} /><span>Retry</span>
              </ToolButton>
            )}
          </>
        )}
        <ToolButton label="Delete" onClick={() => void deleteElements({ nodes: [{ id }] })}>
          <Trash2 size={14} />
        </ToolButton>
      </div>
    </NodeToolbar>
  );
}

// Only attached images need to follow zoom. Keep their numbers legible
// at fit-to-board scale without covering an entire tile on a huge board.
function ReferenceMarker({ number }: { number: number }) {
  const scale = useViewportStore(({ transform }) => Math.min(5, Math.max(0.5, 1 / transform[2])));
  return (
    <span className="reference-marker" style={{ outlineWidth: 2 * scale }}>
      <span style={{ transform: `scale(${scale}) translate(-20%, -20%)` }}>{number}</span>
    </span>
  );
}

function ImageNodeView({ id, data, selected, positionAbsoluteX, positionAbsoluteY }: NodeProps<ImageNodeType>) {
  const blocked = useBoard(generationBlocked);
  const thumbUrl = useThumbUrl(data.blobId);
  const highRes = useHighZoomNode(id);
  const fullUrl = useBlobUrl(highRes ? data.blobId : undefined);
  const url = fullUrl ?? thumbUrl;
  const refIndex = useBoard((state) => state.refIds.indexOf(id));
  const soleSelection = useBoard((state) => state.soleSelectedId === id);
  const showPrompts = useBoard((state) => state.settings.showPrompts);
  const request = data.request;
  // A caption below a packed tile can cover the next row or fall behind
  // the composer. Keep selected references readable inside their own tile.
  const insetPrompt = showPrompts || (selected && data.status === "ready" && (data.tidied || !soleSelection));
  const compactPrompt = data.h < 125 || (!showPrompts && !soleSelection);
  // Only a result that was loading in this session fades in. Saved tiles never do.
  const [arrived, setArrived] = useState(data.status === "loading");
  if (data.status === "loading" && !arrived) setArrived(true);

  return (
    <div className="group relative" style={{ width: data.w, height: data.h }}>
      <Handle type="target" position={Position.Left} isConnectable={false} />
      <Handle type="source" position={Position.Right} isConnectable={false} />

      {soleSelection && data.stage !== "review" && (
        <ImageNodeToolbar id={id} data={data} hasUrl={Boolean(url)} refIndex={refIndex}
          x={positionAbsoluteX} y={positionAbsoluteY} />
      )}

      {/* Everything that moves as one tile. The handles stay outside, so lines are measured from the resting place. */}
      <div className="tile-body relative h-full w-full">
        <div
          className={`tile-card h-full w-full overflow-hidden rounded-2xl bg-zinc-900 outline outline-offset-2 transition-[outline-color] ${
            selected ? "outline-2 outline-white" : "outline-1 outline-white/10 group-hover:outline-white/30"
          }`}
        >
          {data.status === "ready" && url && (
            // eslint-disable-next-line @next/next/no-img-element -- blob: URLs can't go through next/image
            <img
              src={url}
              decoding="async"
              onLoad={(event) => {
                if (data.blobId && takeArrival(data.blobId)) {
                  event.currentTarget.dispatchEvent(new Event("sticker-arrival", { bubbles: true }));
                }
              }}
              title={data.name}
              alt={data.name || request?.prompt || "Uploaded image"}
              draggable={false}
              data-arrived={arrived ? "image" : undefined}
              className="checker h-full w-full object-cover"
            />
          )}

          {data.status === "ready" && (!data.blobId || url === null) && (
            <div className="flex h-full items-center justify-center gap-2 text-sm text-amber-200">
              <TriangleAlert size={16} /> Image missing
            </div>
          )}

          {data.stage === "review" ? (
            <div className="flex h-full w-full flex-col items-center justify-center gap-1 border border-dashed border-violet-300/30 rounded-2xl bg-violet-400/5 text-sm text-violet-200">
              <span className="max-w-[90%] truncate font-medium">{data.name}</span>
              <span className="text-xs text-violet-300">Waiting for review</span>
            </div>
          ) : data.status === "loading" && (
            <div className="shimmer flex h-full w-full flex-col items-center justify-center gap-1 text-xs text-zinc-400">
              <span>{data.stage === "prompting" ? "Writing prompt…" : request?.modelLabel}</span>
              {data.stage === "queued" && <span>Queued</span>}
              {data.stage === "retrying" && <span>Busy, retrying…</span>}
              {data.startedAt && <Elapsed since={data.startedAt} />}
            </div>
          )}

          {data.status === "error" && (
            <div data-arrived={arrived ? "error" : undefined} className="flex h-full w-full flex-col items-center justify-center gap-2 bg-red-950/40 p-4 text-center text-xs text-red-200">
              <TriangleAlert size={18} />
              <p className="line-clamp-6 break-words">{data.error}</p>
              {request && (
                <button
                  type="button"
                  title={blocked}
                  disabled={!!blocked}
                  onClick={() => void retryNode(id)}
                  className="press nodrag rounded-lg bg-white/10 px-2.5 py-1 text-white hover:bg-white/20 disabled:opacity-40"
                >
                  Retry
                </button>
              )}
            </div>
          )}
        </div>

        {refIndex >= 0 && refIndex < MAX_REFS && <ReferenceMarker number={refIndex + 1} />}

        {insetPrompt && request && data.status !== "error" && (
          <div className="tile-prompt-overlay pointer-events-none absolute inset-x-0 bottom-0 rounded-b-2xl bg-gradient-to-t from-black/90 via-black/70 to-transparent px-3 pb-2.5 pt-6 text-xs leading-snug">
            {!compactPrompt && data.name && <p className="truncate text-sm font-semibold text-white">{data.name}</p>}
            <p className={`${compactPrompt ? "line-clamp-1" : "line-clamp-3"} wrap-anywhere text-zinc-100`}>{request.prompt}</p>
            {(showPrompts || soleSelection) && <p className="mt-0.5 flex gap-1.5 text-[11px] text-zinc-300">
              <span className="truncate">{request.modelLabel}</span>
              {data.status === "ready" && <NodeCost id={id} />}
            </p>}
          </div>
        )}

        {!insetPrompt && selected && request && (
          <div className="tile-prompt-overlay pointer-events-none absolute left-0 top-full mt-2 w-full rounded-xl bg-zinc-950/95 px-2.5 py-2 text-xs leading-relaxed">
            {data.name && <p className="truncate font-semibold text-white">{data.name}</p>}
            <p className="line-clamp-4 text-zinc-300">{request.prompt}</p>
            <p className="mt-1 flex gap-1.5 text-zinc-400">
              <span className="truncate">{request.modelLabel}</span>
              {data.status === "ready" && <NodeCost id={id} />}
            </p>
            {data.note && <p className="mt-1 line-clamp-3 italic text-zinc-500">{data.note}</p>}
          </div>
        )}
      </div>
    </div>
  );
}

export const ImageNode = memo(ImageNodeView);
