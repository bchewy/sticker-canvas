import { formatCost, summarize, useLedger, type Entry } from "@/lib/ledger";

export function CostLabel({ entries, compact = false }: { entries: Entry[]; compact?: boolean }) {
  const { usd, computed, tokens, unknown } = summarize(entries);
  const mixed = computed && entries.some((entry) => entry.basis === "reported");
  const source = usd === null ? "Cost unavailable"
    : !entries.length ? "No calls recorded"
    : mixed ? "OpenRouter charges plus costs computed at list prices"
    : computed ? `Computed from ${tokens ? tokens.toLocaleString("en-US") + " tokens" : "reported tokens"} at list price`
    : "Charged by OpenRouter";
  return (
    <span className="pointer-events-auto shrink-0 tabular-nums" title={unknown && usd !== null ? `${source}. Excludes ${unknown} unknown.` : source}>
      {formatCost(usd, computed)}
      {unknown > 0 && usd !== null && (compact ? <span className="text-amber-200">*</span>
        : <span className="text-[11px] font-normal text-zinc-400"> + {unknown} unknown</span>)}
    </span>
  );
}

export function NodeCost({ id }: { id: string }) {
  const entries = useLedger((ledger) => ledger.byNode.get(id));
  return entries ? <CostLabel entries={entries} /> : <span className="pointer-events-auto" title="Cost unavailable">—</span>;
}

export function RunCost({ id }: { id: string }) {
  const entries = useLedger((ledger) => ledger.byRun.get(id));
  return entries ? <> · <CostLabel entries={entries} /></> : null;
}
