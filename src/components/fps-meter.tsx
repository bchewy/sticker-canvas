"use client";

import { useEffect, useRef } from "react";
import { useBoard } from "@/lib/store";

const WIDTH = 64;
const HEIGHT = 16;
const SAMPLES = 64;
// Frame times above this are drawn at full height.
const CEILING_MS = 50;

const colorFor = (ms: number) => (ms <= 20 ? "#34d399" : ms <= 36 ? "#fbbf24" : "#f87171");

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
    let last = performance.now();
    let windowStart = last;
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
      const elapsed = now - last;
      last = now;
      // A long gap means the tab was hidden, not that a frame took that long.
      if (elapsed > 1000) {
        windowStart = now;
        counted = 0;
      } else {
        frames.push(elapsed);
        if (frames.length > SAMPLES) frames.shift();
        counted++;
      }

      if (now - windowStart >= 500) {
        const fps = Math.round((counted * 1000) / (now - windowStart));
        if (label.current) {
          label.current.textContent = String(fps);
          label.current.style.color = colorFor(1000 / Math.max(fps, 1));
        }
        draw();
        windowStart = now;
        counted = 0;
      }
      handle = requestAnimationFrame(tick);
    };

    handle = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(handle);
  }, []);

  return (
    <div
      aria-label="Frames per second"
      // Never in the way: it takes no clicks, and on windows narrow enough for the
      // composer to reach the corner it moves up under the title instead.
      className={`pointer-events-none fixed top-[84px] left-5 z-10 flex select-none items-center gap-2 rounded-lg border border-white/10 bg-zinc-900/80 px-2 py-1 text-[11px] text-zinc-500 backdrop-blur min-[1240px]:top-auto min-[1240px]:bottom-5 ${
        // The Next.js dev badge sits in the bottom-left corner during development.
        process.env.NODE_ENV === "development" ? "min-[1240px]:left-16" : ""
      }`}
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
