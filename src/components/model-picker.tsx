"use client";

import { Check, ChevronDown, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { labFor } from "@/lib/lab-icons";
import { PROVIDERS, PROVIDER_LABEL, SETUP_HINT, type ModelInfo, type ProviderStatus } from "@/lib/models";
import { useBoard } from "@/lib/store";
import { LabIcon } from "./lab-icon";

type Props = {
  models: ModelInfo[];
  configured: ProviderStatus;
  value: ModelInfo | undefined;
  onChange: (model: ModelInfo) => void;
};

export function ModelPicker({ models, configured, value, onChange }: Props) {
  const providersOff = useBoard((state) => state.settings.providersOff);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return PROVIDERS.map((provider) => ({
      provider,
      models: models.filter(
        (model) =>
          model.provider === provider &&
          (!needle || model.label.toLowerCase().includes(needle) || model.model.toLowerCase().includes(needle)),
      ),
    })).filter((group) => group.models.length);
  }, [models, query]);

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        onClick={() => setOpen((was) => !was)}
        className="press flex h-8 max-w-56 items-center gap-1.5 rounded-lg px-2 text-xs text-zinc-300 hover:bg-white/10 hover:text-white"
      >
        {value && <LabIcon lab={labFor(value.provider, value.model)} size={14} />}
        <span className="text-zinc-500">{value ? PROVIDER_LABEL[value.provider] : "Model"}</span>
        <span className="truncate">{value?.label ?? "Loading…"}</span>
        <ChevronDown size={12} className="shrink-0 text-zinc-500" />
      </button>

      {open && (
        <div className="popover absolute bottom-full left-0 mb-2 flex max-h-96 w-80 flex-col overflow-hidden rounded-xl border border-white/10 bg-zinc-900 shadow-2xl">
          <label className="flex items-center gap-2 border-b border-white/10 px-3 py-2 text-zinc-500">
            <Search size={14} />
            <input
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search models"
              className="w-full bg-transparent text-sm text-zinc-100 outline-none placeholder:text-zinc-600"
            />
          </label>
          <div className="overflow-y-auto p-1">
            {groups.map(({ provider, models: list }) => (
              <div key={provider}>
                <div className="flex items-baseline justify-between px-2 pb-1 pt-2 text-[11px] uppercase tracking-wide text-zinc-500">
                  <span>{PROVIDER_LABEL[provider]}</span>
                  {!configured[provider] && (
                    <span className="normal-case tracking-normal text-amber-400/80">
                      {providersOff.includes(provider) ? "Switched off in Settings" : SETUP_HINT[provider]}
                    </span>
                  )}
                </div>
                {list.map((model) => (
                  <button
                    key={model.key}
                    type="button"
                    disabled={!configured[provider]}
                    onClick={() => {
                      onChange(model);
                      setOpen(false);
                      setQuery("");
                    }}
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-sm text-zinc-200 hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <LabIcon lab={labFor(model.provider, model.model)} />
                      <span className="truncate">{model.label}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2 text-[11px] text-zinc-500">
                      {!model.refs && "text only"}
                      {model.key === value?.key && <Check size={14} className="text-white" />}
                    </span>
                  </button>
                ))}
              </div>
            ))}
            {!groups.length && <p className="px-2 py-6 text-center text-sm text-zinc-500">No models match.</p>}
          </div>
        </div>
      )}
    </div>
  );
}
