"use client";

import { useEffect, useRef } from "react";
import { useBoard } from "@/lib/store";

const WIDTH = 64;
const HEIGHT = 16;
const SAMPLES = 64;
// Frame times above this are drawn at full height.
const CEILING_MS = 50;

const colorFor = (ms: number) => (ms <= 20 ? "#b5c4d7" : ms <= 36 ? "#fbbf24" : "#f87171");

export function FpsMeter() {
  const visible = useBoard((state) => state.hydrated && state.settings.showFps);
  return visible ? <FrameCounter /> : null;
}

/**
 * A small frames-per-second readout with a strip of recent frame times.
 * It writes straight to the DOM so that measuring the app never re-renders it.
 */
function FrameCounter() {
  const label = useRef<HTMLSpanElement>(null);
  const strip = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = strip.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;

    const scale = window.devicePixelRatio || 1;
    canvas.width = WIDTH * scale;
    canvas.height = HEIGHT * scale;
    context.scale(scale, scale);

    const frames: number[] = [];
    let last: number | undefined;
    let windowStart = 0;
    let counted = 0;
    let handle = 0;

    const draw = () => {
      context.clearRect(0, 0, WIDTH, HEIGHT);
      const bar = WIDTH / SAMPLES;
      frames.forEach((ms, i) => {
        const h = Math.max(1, (Math.min(ms, CEILING_MS) / CEILING_MS) * HEIGHT);
        context.fillStyle = colorFor(ms);
        context.fillRect(i * bar, HEIGHT - h, Math.max(0.5, bar - 0.5), h);
      });
    };

    const tick = (now: number) => {
      // Count complete frame intervals, starting at the first browser timestamp.
      if (last === undefined) {
        windowStart = now;
      } else {
        frames.push(now - last);
        if (frames.length > SAMPLES) frames.shift();
        counted++;
      }
      last = now;

      if (now - windowStart >= 500) {
        const fps = Math.round((counted * 1000) / (now - windowStart));
        if (label.current && label.current.textContent !== String(fps)) {
          label.current.textContent = String(fps);
          label.current.style.color = colorFor(1000 / Math.max(fps, 1));
        }
        draw();
        windowStart = now;
        counted = 0;
      }
      handle = requestAnimationFrame(tick);
    };

    // Exclude hidden time while keeping real stalls on the visible canvas.
    const syncVisibility = () => {
      cancelAnimationFrame(handle);
      if (document.hidden) return;
      last = undefined;
      counted = 0;
      frames.length = 0;
      handle = requestAnimationFrame(tick);
    };
    syncVisibility();
    document.addEventListener("visibilitychange", syncVisibility);
    return () => {
      cancelAnimationFrame(handle);
      document.removeEventListener("visibilitychange", syncVisibility);
    };
  }, []);

  return (
    <div
      aria-label="Frames per second"
      className="fps-meter pointer-events-none fixed bottom-6 left-5 z-10 flex select-none items-center gap-2 font-mono text-[11px] text-zinc-400"
    >
      <span>
        <span ref={label} className="inline-block w-6 text-right font-medium tabular-nums text-zinc-300">
          –
        </span>{" "}
        fps
      </span>
      <canvas ref={strip} style={{ width: WIDTH, height: HEIGHT }} aria-hidden />
    </div>
  );
}
