"use client";

import { get, update } from "idb-keyval";
import { create } from "zustand";
import { UNITS_PER_USD, units, type Charge, type Cost } from "./cost";
import type { Generation } from "./generation";
import type { Provider, Quality } from "./models";

type Call = {
  provider: Provider;
  model: string;
  kind: "image" | "prompts";
  quality?: Quality;
  runId?: string;
  nodeId: string;
};

export type Entry = Call & {
  id: string;
  at: number;
  tokens?: number;
  usd: number | null;
  basis: Cost["basis"] | null;
};

type Ledger = {
  entries: Entry[];
  byNode: Map<string, Entry[]>;
  byRun: Map<string, Entry[]>;
  error?: string;
};

const KEY = "spend:v1";
export const useLedger = create<Ledger>(() => ({ entries: [], byNode: new Map(), byRun: new Map() }));
let channel: BroadcastChannel | undefined;

// A snapshot can arrive during an append, or after its broadcast. Merge by
// entry ID and preserve the arrays for tiles unaffected by this update.
function merge(rows: Entry[]) {
  const { entries, byNode, byRun } = useLedger.getState();
  const seen = new Set(entries.map((entry) => entry.id));
  const added = rows.filter((entry) => !seen.has(entry.id));
  if (!added.length) return;
  const nodes = new Map(byNode);
  const runs = new Map(byRun);
  for (const entry of added) {
    nodes.set(entry.nodeId, [...(nodes.get(entry.nodeId) ?? []), entry]);
    if (entry.runId) runs.set(entry.runId, [...(runs.get(entry.runId) ?? []), entry]);
  }
  useLedger.setState({ entries: entries.concat(added).sort((a, b) => a.at - b.at), byNode: nodes, byRun: runs });
}

export function watchLedger() {
  function load() {
    void get<Entry[]>(KEY).then((rows) => merge(rows ?? [])).catch(() => {
      useLedger.setState({ error: "Couldn’t load spend history. Totals may be incomplete." });
    });
  }
  if (typeof BroadcastChannel !== "undefined") {
    channel = new BroadcastChannel(KEY);
    channel.onmessage = (event) => merge(event.data);
  }
  load();
  window.addEventListener("focus", load);
  return () => {
    window.removeEventListener("focus", load);
    channel?.close();
    channel = undefined;
  };
}

export function recordCharges(call: Call, charges: Charge[]) {
  const rows = charges.map(({ cost, tokens }) => ({
    ...call, id: crypto.randomUUID(), at: Date.now(), tokens, usd: cost?.usd ?? null, basis: cost?.basis ?? null,
  }));
  merge(rows);
  // Only append this response. The current tab's snapshot can be stale.
  void update<Entry[]>(KEY, (saved = []) => saved.concat(rows))
    .then(() => channel?.postMessage(rows))
    .catch(() => useLedger.setState({ error: "Some spend couldn’t be saved. Export CSV before reloading." }));
}

export function summarize(entries: Entry[]) {
  let amount = 0;
  let unknown = 0;
  let computed = false;
  let tokens = 0;
  for (const entry of entries) {
    if (entry.usd === null) {
      unknown++;
      continue;
    }
    amount += units(entry.usd);
    computed ||= entry.basis === "computed";
    tokens += entry.tokens ?? 0;
  }
  return { usd: unknown > 0 && unknown === entries.length ? null : amount / UNITS_PER_USD, computed, unknown, tokens };
}

const small = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 3 });
const large = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export function formatCost(usd: number | null, computed = false) {
  if (usd === null) return "—";
  const value = usd > 0 && usd < 0.0005 ? "<$0.001" : (usd < 1 ? small : large).format(usd);
  return computed ? `≈${value}` : value;
}

function average(entries: Entry[], matches: (entry: Entry) => boolean) {
  let count = 0;
  let sum = 0;
  for (let i = entries.length - 1; i >= 0 && count < 20; i--) {
    const entry = entries[i];
    if (entry.usd === null || !matches(entry)) continue;
    sum += units(entry.usd);
    count++;
  }
  return count ? sum / count : null;
}

export function estimate(entries: Entry[], { model, quality, writer, total, calls, reviewPrompts }: Generation) {
  const prompts = writer && calls ? average(entries, (e) => e.kind === "prompts" && e.model === writer) : 0;
  if (reviewPrompts) return prompts === null ? null : formatCost(prompts / UNITS_PER_USD);
  const image = average(entries, (e) => e.kind === "image" && e.provider === model?.provider && e.model === model.model
    && (!e.quality || e.quality === quality));
  if (image === null) return null;
  const amount = image * total + (prompts ?? 0) * calls;
  return formatCost(amount / UNITS_PER_USD) + (prompts === null ? " for images" : "");
}

export function exportLedger(entries: Entry[]) {
  const columns = ["id", "at", "provider", "model", "kind", "quality", "tokens", "usd", "basis", "runId", "nodeId"] as const;
  const rows = entries.map((entry) => columns.map((key) => {
    const value = key === "at" ? new Date(entry.at).toISOString() : String(entry[key] ?? "");
    return `"${value.replaceAll('"', '""')}"`;
  }).join(","));
  const csv = [columns.join(","), ...rows].join("\r\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  link.download = "sticker-canvas-spend.csv";
  link.click();
  URL.revokeObjectURL(link.href);
}
