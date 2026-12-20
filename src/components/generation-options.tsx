import { ChevronDown, Image as ImageIcon, Minus, Plus, SlidersHorizontal, Split, X } from "lucide-react";
import type { Generation } from "@/lib/generation";
import { ASPECTS, isGoogle, MAX_FAN_DEPTH, prettyModelId, QUALITIES, type Aspect } from "@/lib/models";
import { useBoard } from "@/lib/store";
import { ComposerPopover } from "./composer-popover";

type StepperProps = {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
};

function Stepper({ label, value, min, max, onChange }: StepperProps) {
  return (
    <div className="option-row">
      {label}
      <div className="count-stepper" role="group" aria-label={label}>
        {/* Keep focus in the panel at either limit so Escape still works. */}
        <button type="button" aria-label={`Fewer ${label.toLowerCase()}`} className="press"
          aria-disabled={value <= min} onClick={() => { if (value > min) onChange(value - 1); }}><Minus size={14} /></button>
        <span className="tabular-nums" aria-live="polite">{value}</span>
        <button type="button" aria-label={`More ${label.toLowerCase()}`} className="press"
          aria-disabled={value >= max} onClick={() => { if (value < max) onChange(value + 1); }}><Plus size={14} /></button>
      </div>
    </div>
  );
}

type Props = {
  config: Generation;
  fanOutModel: string | null;
  directions: string[];
  onDirection: (index: number, text: string) => void;
};

export function GenerationOptions({ config, fanOutModel, directions, onDirection }: Props) {
  const setSettings = useBoard((state) => state.setSettings);
  const { model, fanOut, count, minCount, maxCount, rounds, total, calls, reviewPrompts, aspect, quality, transparent } = config;
  const supportsQuality = !isGoogle(model?.provider);
  const summary = [
    fanOut && "Fan out", `${total} image${total === 1 ? "" : "s"}`, rounds > 1 && `${count} variants over ${rounds} rounds`,
    reviewPrompts && "Review prompts",
    aspect !== "auto" && aspect, supportsQuality && quality !== "auto" && `${quality} quality`,
    supportsQuality && transparent && "Transparent",
  ].filter(Boolean).join(" · ");
  const customized = aspect !== "auto" || (supportsQuality && (quality !== "auto" || transparent)) ||
    config.directions.some(Boolean) || reviewPrompts;

  return (
    <ComposerPopover name="options" label="Generation options" summary={summary}
      trigger={<>
        {fanOut ? <Split size={15} className="rotate-90" /> : <SlidersHorizontal size={15} />}
        <span>
          {fanOut && <span className="option-name">Fan out · </span>}
          {total}<span className="option-unit">{total === 1 ? " image" : " images"}</span>
        </span>
        {customized && <span aria-hidden className="size-1.5 rounded-full bg-(--accent-ink)" />}
      </>}>
      {(close) => (
        <div className="options-body">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-medium text-white">Generation options</h2>
            <button type="button" aria-label="Close generation options" onClick={close}
              className="press -mr-1 grid size-7 place-items-center rounded-lg text-zinc-400 hover:bg-white/10 hover:text-white">
              <X size={16} />
            </button>
          </div>
          <div className="option-tabs" role="group" aria-label="Prompt mode">
            <button type="button" aria-pressed={!fanOut} onClick={() => setSettings({ fanOut: false })}>
              <ImageIcon size={14} /> One prompt
            </button>
            <button type="button" aria-pressed={fanOut} disabled={!fanOutModel} onClick={() => setSettings({ fanOut: true })}>
              <Split size={14} className="rotate-90" /> Fan out
            </button>
          </div>
          <p className="option-help">
            {fanOut && fanOutModel ? `${prettyModelId(fanOutModel)} writes a different prompt for each variant.`
              : fanOutModel ? "Use the same prompt for every variant." : "Fan out needs OpenAI or Vertex AI to write prompts."}
          </p>
          <Stepper label="Variants" value={count} min={minCount} max={maxCount}
            onChange={(value) => setSettings(fanOut ? { fanCount: value } : { count: value })} />
          {fanOut && (
            <>
              {model?.refs ? (
                <Stepper label="Rounds" value={rounds} min={1} max={MAX_FAN_DEPTH}
                  onChange={(fanDepth) => setSettings({ fanDepth })} />
              ) : <p className="option-help">More rounds need a model that accepts references.</p>}
              {rounds > 1 && config.refIds.length > 1 && (
                <p className="option-help">Each round uses the previous result as image 1 and keeps the other references in order.</p>
              )}
              {directions.slice(0, rounds - 1).map((text, i) => (
                <label key={i} className="option-direction">
                  Round {i + 2}
                  <input
                    aria-label={`Round ${i + 2} direction`}
                    placeholder="Use round 1 direction"
                    maxLength={8000}
                    value={text}
                    onChange={(event) => onDirection(i, event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                        event.preventDefault();
                        close();
                      }
                    }}
                  />
                </label>
              ))}
              <label className="option-row">
                Review prompts before drawing
                <input type="checkbox" checked={reviewPrompts} onChange={(e) => setSettings({ reviewPrompts: e.target.checked })} />
              </label>
              <p className="option-help tabular-nums" aria-live="polite">
                {rounds > 1 && `${Array.from({ length: rounds }, (_, i) => count ** (i + 1)).join(" + ")} = `}
                {total} images · {calls} prompt {calls === 1 ? "call" : "calls"}
                {reviewPrompts && ". Review round 1 first."}
              </p>
            </>
          )}
          <hr className="border-white/10" />
          <label className="option-row">
            Aspect ratio
            <span className="relative">
              <select value={aspect} onChange={(event) => setSettings({ aspect: event.target.value as Aspect })}>
                {ASPECTS.map((ratio) => <option key={ratio} value={ratio}>{ratio === "auto" ? "Auto" : ratio}</option>)}
              </select>
              <ChevronDown size={13} className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-zinc-400" />
            </span>
          </label>
          {supportsQuality && (
            <>
              <div className="option-row">
                Quality
                <div className="option-tabs" role="group" aria-label="Quality">
                  {QUALITIES.map((level) => (
                    <button className="capitalize" type="button" key={level} aria-pressed={quality === level}
                      onClick={() => setSettings({ quality: level })}>{level}</button>
                  ))}
                </div>
              </div>
              <label className="option-row">
                Transparent background
                <input type="checkbox" checked={transparent} onChange={(e) => setSettings({ transparent: e.target.checked })} />
              </label>
            </>
          )}
        </div>
      )}
    </ComposerPopover>
  );
}
