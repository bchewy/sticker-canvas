"use client";

import { applyPrompts } from "./actions";
import { retryTotal } from "./generation";
import { MAX_FAN_OUT, MAX_FAN_TOTAL } from "./models";
import { generationBlocked, useBoard, type Round } from "./store";

export function reviewLimit(round?: Round) {
  return Math.min(MAX_FAN_OUT, Math.floor(MAX_FAN_TOTAL / retryTotal(round, 1)));
}

/** Draw the plan's variants from the given (possibly edited, possibly shorter) list of prompts. */
export function approvePlan(planId: string, prompts: string[]): void {
  const board = useBoard.getState();
  const node = board.nodes.find((n) => n.id === planId);
  const plan = node?.data.plan;
  if (generationBlocked(board) || !node || plan?.review !== "pending" || !node.data.request || !node.data.runId) return;
  const edited = prompts.map((text) => text.trim());
  if (!edited.length || edited.length > reviewLimit(node.data.round) || edited.some((text) => !text || text.length > 8000)) {
    return board.setNotice("Check the number and length of your prompts.");
  }
  const ids = board.nodes.filter((n) => n.data.runParent === planId).map((n) => n.id);
  const names = edited.map((text, index) => {
    const key = plan.draft?.[index]?.key ?? plan.prompts?.indexOf(text);
    return key !== undefined && plan.prompts?.[key] === text ? plan.names?.[key] ?? "" : "";
  });
  try {
    applyPrompts(node, ids, edited, names);
  } catch (error) {
    board.setNotice(error instanceof Error ? error.message : "Couldn’t start drawing.");
  }
}

/** Drop a plan that is waiting for review, along with its placeholders. */
export function discardPlan(planId: string): void {
  const board = useBoard.getState();
  const node = board.nodes.find((n) => n.id === planId);
  if (node?.data.plan?.review === "pending") board.removeNodes([planId]);
}
