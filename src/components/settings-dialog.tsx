import { useReactFlow } from "@xyflow/react";
import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { exportLedger, useLedger } from "@/lib/ledger";
import { isGoogle, PROVIDERS, PROVIDER_LABEL, SETUP_HINT, type ProviderStatus } from "@/lib/models";
import { useBoard, type BoardSettings } from "@/lib/store";
import { CostLabel } from "./cost-label";
import { LabIcon } from "./lab-icon";

function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      onClick={onChange}
      className="press flex h-5 w-9 shrink-0 items-center rounded-full bg-zinc-600 p-0.5 aria-checked:justify-end aria-checked:bg-violet-300"
    >
      <span className={`size-4 rounded-full ${checked ? "bg-violet-950" : "bg-zinc-200"}`} />
    </button>
  );
}

function Spend() {
  const entries = useLedger((ledger) => ledger.entries);
  const error = useLedger((ledger) => ledger.error);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const week = new Date(today);
  week.setDate(today.getDate() - 6);
  const periods = [
    { label: "Today", rows: entries.filter((entry) => entry.at >= today.getTime()) },
    { label: "Last 7 days", rows: entries.filter((entry) => entry.at >= week.getTime()) },
    { label: "All time", rows: entries },
  ];
  const unknown = entries.filter((entry) => entry.usd === null).length;
  return (
    <section className="space-y-2 border-t border-white/10 py-3 text-xs">
      <div className="flex items-center justify-between">
        <h3 className="font-medium text-zinc-400">Spend</h3>
        <button type="button" className="press rounded-lg bg-white/10 px-2.5 py-1.5 hover:bg-white/15"
          onClick={() => exportLedger(entries)}>Export CSV</button>
      </div>
      <dl className="grid grid-cols-3 gap-2">
        {periods.map(({ label, rows }) => (
          <div key={label}>
            <dt className="text-zinc-400">{label}</dt>
            <dd className="mt-0.5 text-sm font-medium text-white"><CostLabel compact entries={rows} /></dd>
          </div>
        ))}
      </dl>
      <p className="border-t border-white/5 pt-2 text-[11px] text-zinc-400">All time by provider</p>
      <dl className="grid grid-cols-2 gap-x-5 gap-y-1">
        {PROVIDERS.map((provider) => (
          <div className="flex flex-wrap justify-between gap-x-1" key={provider}>
            <dt className="text-zinc-400">{PROVIDER_LABEL[provider]}</dt>
            <dd><CostLabel compact entries={entries.filter((entry) => entry.provider === provider)} /></dd>
          </div>
        ))}
      </dl>
      {unknown > 0 && <p className="text-amber-200">{unknown < entries.length && "* Partial totals. "}Cost unknown for {unknown} of {entries.length} calls.</p>}
      {error && <p role="alert" className="text-amber-200">{error}</p>}
      <p className="text-[11px] leading-4 text-zinc-400">
        Spend in this browser. OpenRouter reports its actual charges. OpenAI and Google costs (≈) are computed
        from reported tokens at list prices. Totals exclude taxes, credits and any failed or cancelled requests still billed.
      </p>
    </section>
  );
}

type Props = { configured: ProviderStatus; available: ProviderStatus; onClose: () => void };

export function SettingsDialog({ configured, available, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const settings = useBoard((state) => state.settings);
  const setSettings = useBoard((state) => state.setSettings);
  const empty = useBoard((state) => !state.nodes.length);
  const planOpen = useBoard((state) => !!state.soleSelectedPlanId);
  const { deleteElements, getNodes } = useReactFlow();
  const [confirming, setConfirming] = useState(false);
  const [usage, setUsage] = useState<number>();

  useEffect(() => {
    dialog.current!.showModal();
    navigator.storage?.estimate?.().then(({ usage }) => setUsage(usage)).catch(() => {});
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby="settings-title"
      closedby="any"
      onClose={onClose}
      // React Flow also listens on document. Stop keys before they bubble there.
      onKeyDownCapture={(event) => event.stopPropagation()}
      onKeyUpCapture={(event) => event.stopPropagation()}
      onPaste={(event) => event.stopPropagation()}
      className={`popover m-auto w-96 max-w-[calc(100vw-32px)] rounded-2xl border border-white/10 bg-zinc-900 px-5 text-[13px] text-zinc-200 shadow-2xl backdrop:bg-black/60
        [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-offset-2 [&_:focus-visible]:outline-violet-300
        ${planOpen ? "min-[840px]:max-[1200px]:right-[376px]" : ""}`}
      style={{ transformOrigin: "center" }}
    >
      <header className="flex items-center justify-between pt-4">
        <h2 id="settings-title" className="text-base font-medium text-white">Settings</h2>
        <button type="button" aria-label="Close settings" onClick={() => dialog.current?.close()}
          className="press grid size-7 place-items-center rounded-lg text-zinc-400 hover:bg-white/10 hover:text-white">
          <X size={16} />
        </button>
      </header>

      <section className="space-y-3 py-4">
        <h3 className="text-xs font-medium text-zinc-400">Providers</h3>
        {PROVIDERS.map((provider) => {
          const label = PROVIDER_LABEL[provider];
          const enabled = available[provider];
          return (
            <div key={provider} className="flex items-center gap-2.5">
              <span aria-hidden><LabIcon lab={isGoogle(provider) ? "google" : provider} /></span>
              <span className="mr-auto">{label}</span>
              {configured[provider] ? (
                <>
                  <span className="text-xs text-zinc-400">{enabled ? "Ready" : "Switched off"}</span>
                  <Switch label={label} checked={enabled} onChange={() => setSettings({
                    providersOff: enabled
                      ? [...settings.providersOff, provider]
                      : settings.providersOff.filter((p) => p !== provider),
                  })} />
                </>
              ) : (
                <div className="text-right text-xs text-zinc-400">
                  Not set up
                  <div className="text-[11px] text-amber-300/80">{SETUP_HINT[provider]}</div>
                </div>
              )}
            </div>
          );
        })}
      </section>

      <Spend />

      <section className="space-y-4 border-y border-white/10 py-4">
        <label className="flex items-center justify-between">
          Scrolling
          <select
            value={settings.scroll}
            onChange={(event) => setSettings({ scroll: event.target.value as BoardSettings["scroll"] })}
            className="rounded-lg border border-white/10 bg-zinc-800 px-2 py-1.5 text-xs"
          >
            <option value="auto">Auto-detect</option>
            <option value="mouse">Mouse: wheel zooms</option>
            <option value="trackpad">Trackpad: scroll pans</option>
          </select>
        </label>
        <div className="flex items-center justify-between">
          Show FPS counter
          <Switch label="Show FPS counter" checked={settings.showFps} onChange={() => setSettings({ showFps: !settings.showFps })} />
        </div>
        <div className="flex items-center justify-between">
          Show navigation hints
          <Switch label="Show navigation hints" checked={settings.showHints} onChange={() => setSettings({ showHints: !settings.showHints })} />
        </div>
        <div className="flex items-center justify-between">
          Show map
          <Switch label="Show map" checked={settings.showMap} onChange={() => setSettings({ showMap: !settings.showMap })} />
        </div>
      </section>

      <section className="flex items-center justify-between gap-2 py-4">
        <div>
          <h3>Board</h3>
          <p className="text-xs text-zinc-400">
            {usage === undefined ? "Storage estimate unavailable" : `${(usage / 1_000_000).toFixed(1)} MB used`}
          </p>
          {confirming && <p role="status" className="mt-1 text-xs">Undo restores finished tiles.</p>}
        </div>
        <button
          type="button"
          disabled={empty}
          className="press shrink-0 rounded-lg bg-red-400/10 px-3 py-2 text-xs font-medium text-red-300 enabled:hover:bg-red-400/20 disabled:opacity-40"
          onClick={() => {
            if (!confirming) return setConfirming(true);
            void deleteElements({ nodes: getNodes() });
            dialog.current?.close();
          }}
        >
          {confirming ? "Confirm clear" : "Clear board"}
        </button>
      </section>
    </dialog>
  );
}
