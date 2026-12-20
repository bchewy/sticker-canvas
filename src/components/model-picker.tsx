"use client";

import { Check, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { acceptsKey, editKey, useKeys } from "@/lib/api-keys";
import { labFor } from "@/lib/lab-icons";
import { PROVIDERS, PROVIDER_LABEL, SETUP_HINT, type ModelInfo, type ProviderStatus } from "@/lib/models";
import { useBoard } from "@/lib/store";
import { ComposerPopover } from "./composer-popover";
import { LabIcon } from "./lab-icon";

type Props = {
  models: ModelInfo[];
  configured: ProviderStatus;
  value: ModelInfo | undefined;
  onChange: (model: ModelInfo) => void;
};

export function ModelPicker(props: Props) {
  const { value } = props;
  const provider = value && PROVIDER_LABEL[value.provider];
  return (
    <ComposerPopover name="models" label="Image model"
      summary={value ? `${value.label} · ${provider}` : "Choose model"}
      trigger={<>
        {value && <LabIcon lab={labFor(value.provider, value.model)} size={15} />}
        <span className="truncate">{value?.label ?? "Choose model"}</span>
        {value && value.provider !== "openai" && <span className="model-provider">{provider}</span>}
      </>}>
      {(close) => <ModelList {...props} close={close} />}
    </ComposerPopover>
  );
}

function ModelList({ models, configured, value, onChange, close }: Props & { close: () => void }) {
  const browserKeys = useKeys((state) => state.browserKeys);
  const providersOff = useBoard((state) => state.settings.providersOff);
  const [query, setQuery] = useState("");
  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return PROVIDERS.map((provider) => ({
      provider,
      models: models.filter(
        (model) =>
          model.provider === provider &&
          `${PROVIDER_LABEL[provider]} ${model.label} ${model.model}`.toLowerCase().includes(needle),
      ),
    })).filter((group) => group.models.length);
  }, [models, query]);

  return (
    <div className="flex min-h-0 flex-col" onKeyDown={(event) => {
      if (event.nativeEvent.isComposing || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      const choices = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("input, button[aria-pressed]:enabled"));
      const index = choices.indexOf(event.target as HTMLElement);
      event.preventDefault();
      choices[index + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
    }}>
      <div className="model-search flex items-center gap-2.5 border-b border-white/10 px-4 py-2 text-zinc-400">
        <Search size={15} />
        <input
          type="search"
          aria-label="Search models"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search models or providers"
          className="min-w-0 flex-1 bg-transparent text-sm text-zinc-100 placeholder:text-zinc-400"
        />
        <button type="button" aria-label="Close model picker" onClick={close}
          className="press -mr-1 rounded-lg px-2 py-1.5 text-xs text-zinc-300 hover:bg-white/10 hover:text-white">
          Close
        </button>
      </div>
      <div className="overflow-y-auto overscroll-contain p-1.5">
        {groups.map(({ provider, models: list }) => (
          <div key={provider}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-1 px-2 pb-1 pt-2 text-[11px] font-medium text-zinc-400">
              <span>{PROVIDER_LABEL[provider]}</span>
              {!configured[provider] && browserKeys && acceptsKey(provider) ? (
                <button type="button" className="rounded px-1 py-1 text-zinc-200 hover:bg-white/10"
                  onClick={() => { close(); editKey(provider); }}>
                  {providersOff.includes(provider) ? "Manage key" : "Add key"}
                </button>
              ) : !configured[provider] && (
                <span className="font-normal text-amber-300/90">
                  {providersOff.includes(provider) ? "Switched off in Settings" : SETUP_HINT[provider]}
                </span>
              )}
            </div>
            {list.map((model) => (
              <button
                key={model.key}
                type="button"
                disabled={!configured[provider]}
                aria-pressed={model.key === value?.key}
                title={model.label}
                onClick={() => { onChange(model); close(); }}
                className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-2 text-left text-[13px] text-zinc-200 hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent aria-pressed:bg-white/5"
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <LabIcon lab={labFor(model.provider, model.model)} />
                  <span className="truncate">{model.label}</span>
                </span>
                <span className="flex shrink-0 items-center gap-2 text-[11px] text-zinc-400">
                  {!model.refs && "text only"}
                  {model.key === value?.key && <Check size={15} className="text-(--accent-ink)" />}
                </span>
              </button>
            ))}
          </div>
        ))}
        {!groups.length && <p className="px-2 py-6 text-center text-sm text-zinc-400">No models match.</p>}
      </div>
    </div>
  );
}
