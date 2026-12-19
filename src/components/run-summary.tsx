"use client";

import { RunCost } from "./cost-label";
import { useReactFlow } from "@xyflow/react";
import { X } from "lucide-react";
import { memo, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { retryNode, stopRun } from "@/lib/actions";
import { CONFIRM_ABOVE, retryTotal } from "@/lib/generation";
import { cameraMs } from "@/lib/motion";
import { composerHeight } from "@/lib/use-reveal";
import { generationBlocked, useBoard, type Run } from "@/lib/store";

const button = "press nodrag shrink-0 rounded-lg bg-white/10 px-2.5 py-1 text-xs text-white hover:bg-white/20";

export function RetryButton({ ids, bulk = false }: { ids: string[]; bulk?: boolean }) {
  const blocked = useBoard(generationBlocked);
  const [confirm, setConfirm] = useState<string>();
  const total = useBoard((state) => ids.reduce((sum, id) => {
    const data = state.nodes.find((n) => n.id === id)?.data;
    if (data?.plan && data.round?.level === 1 && data.round.reviewPrompts) return sum;
    return sum + retryTotal(data?.round, data?.plan?.count);
  }, 0));
  const key = ids.join();
  const label = bulk ? "Retry failed" : "Retry";
  return (
    <button type="button" disabled={!!blocked} title={blocked} className={`${button} disabled:opacity-40`} onClick={() => {
      if (total > CONFIRM_ABOVE && confirm !== key) return setConfirm(key);
      ids.forEach(retryNode);
    }}>
      {confirm === key ? `Confirm ${total} images` : total > CONFIRM_ABOVE ? `${label} · ${total} images` : label}
    </button>
  );
}

function WaitingRow({ id, multi, enter }: { id: string; multi: boolean; enter: boolean }) {
  const brief = useBoard((state) => state.nodes.find((n) => n.id === id)?.data.plan?.brief);
  const runId = useBoard((state) => state.nodes.find((n) => n.id === id)?.data.runId);
  const { setCenter } = useReactFlow();

  return (
    <div className={`${enter ? "run-row " : ""}pointer-events-auto flex flex-wrap items-center gap-2 rounded-xl border border-violet-300/20 bg-zinc-900/95 px-3 py-2 shadow-xl backdrop-blur`}>
      {multi && <span className="max-w-28 truncate text-zinc-400">{brief}</span>}
      <span role="status" className="mr-auto text-violet-200">Waiting for your review{runId && <RunCost id={runId} />}</span>
      <button className={button} onClick={() => {
        const board = useBoard.getState();
        const plan = board.nodes.find((n) => n.id === id);
        if (!plan) return;
        board.select([plan.id]);
        // Leave room for the editor on the right and the composer below.
        const offset = Math.min(200, window.innerWidth / 5);
        void setCenter(plan.position.x + plan.data.w / 2 + offset, plan.position.y + plan.data.h / 2 + 100,
          { zoom: 0.85, duration: cameraMs(250) });
      }}>Review</button>
      <button className={button} onClick={() => runId && stopRun(runId)}>Stop</button>
    </div>
  );
}

function RunRow({ run, multi }: { run: Run; multi: boolean }) {
  const { fitView } = useReactFlow();
  const stats = useBoard(useShallow((state) => {
    let members = 0;
    let pending = 0;
    let finished = 0;
    let generating = 0;
    let retrying = 0;
    let writing = false;
    const failedIds: string[] = [];
    for (const n of state.nodes) {
      if (n.data.runId !== run.id) continue;
      members++;
      if (n.data.status === "loading") {
        pending++;
        if (n.data.startedAt) generating++;
        if (n.data.stage === "retrying") retrying++;
        if (n.data.plan) writing = true;
      } else if (n.data.status === "error") {
        failedIds.push(n.id);
      } else if (!n.data.plan && n.data.status === "ready") {
        finished++;
      }
    }
    return { members, pending, finished, generating, retrying, writing, failedKey: failedIds.join(",") };
  }));

  const failedIds = stats.failedKey ? stats.failedKey.split(",") : [];
  const active = stats.pending > 0;
  const skipped = !active && !failedIds.length && !run.stopped ? run.total - stats.finished : 0;

  return (
    <div className="run-row pointer-events-auto rounded-xl border border-white/10 bg-zinc-900/95 px-3 py-2 shadow-xl backdrop-blur">
      <div className="flex flex-wrap items-center gap-2">
        {multi && <span className="max-w-28 truncate text-zinc-400" title={run.label}>{run.label}</span>}
        <span className="mr-auto tabular-nums" role="status">
          {run.stopped && "Stopped · "}{stats.finished} of {run.total} finished
          {stats.generating > 0 && ` · ${stats.generating} generating`}
          {stats.retrying > 0 && ` · ${stats.retrying} retrying`}
          {skipped > 0 && ` · ${skipped} skipped`}
          {stats.writing && " · Writing prompts…"}
          <RunCost id={run.id} />
          {failedIds.length > 0 && <span className="text-red-300"> · {failedIds.length} failed</span>}
        </span>
        {stats.members > 0 && (
          <button className={button} onClick={() => {
            const members = useBoard.getState().nodes.filter((n) => n.data.runId === run.id);
            void fitView({
              nodes: members, maxZoom: 1, duration: cameraMs(300), padding: { top: "100px", bottom: `${composerHeight()}px`, x: "60px" },
            });
          }}>Show results</button>
        )}
        {active ? (
          <button className={button} onClick={() => stopRun(run.id)}>Stop</button>
        ) : (
          <>
            {!!failedIds.length && <RetryButton ids={failedIds} bulk />}
            <button aria-label="Dismiss run" className="press p-1 text-zinc-400 hover:text-white"
              onClick={() => useBoard.setState((state) => ({ runs: state.runs.filter((r) => r.id !== run.id) }))}>
              <X size={14} />
            </button>
          </>
        )}
      </div>
      {active && <p className="mt-1 text-[11px] text-zinc-400">Requests already sent may still be billed.</p>}
    </div>
  );
}

function RunSummaryContent({ restored }: { restored: Set<string> }) {
  const runs = useBoard((state) => state.runs);
  const waitingKey = useBoard((state) =>
    state.nodes.filter((n) => n.data.plan?.review === "pending").map((n) => n.id).join(","),
  );
  const waitingIds = waitingKey ? waitingKey.split(",") : [];
  if (!runs.length && !waitingIds.length) return null;

  return (
    // The padding gives each pill's entrance and shadow room inside the scroll box.
    // The offsets take it back out, so pills sit where they did, and the box itself
    // lets pointer events through to the canvas.
    <div className="pointer-events-none absolute inset-x-0 top-1 z-10 mx-auto flex
      min-[900px]:max-[1360px]:inset-x-[9rem_28rem] min-[900px]:max-[1360px]:max-w-[calc(100vw-37rem)]
      max-h-[calc(25vh+3.25rem)] w-fit max-w-[calc(48vw+3rem)] flex-col gap-2 overflow-auto px-6 pt-3 pb-10 text-xs text-zinc-200">
      {waitingIds.map((id) => (
        <WaitingRow key={id} id={id} multi={waitingIds.length > 1} enter={!restored.has(id)} />
      ))}
      {runs.map((run) => (
        <RunRow key={run.id} run={run} multi={runs.length > 1} />
      ))}
    </div>
  );
}

function RunSummaryView() {
  const visible = useBoard((state) => state.runs.length > 0 || state.hasPendingReview);
  // A review that was already waiting when the board loaded shows without an entrance.
  const [restored] = useState(() => new Set(useBoard.getState().nodes.flatMap((n) => n.data.plan?.review === "pending" ? [n.id] : [])));
  return visible ? <RunSummaryContent restored={restored} /> : null;
}

export const RunSummary = memo(RunSummaryView);
