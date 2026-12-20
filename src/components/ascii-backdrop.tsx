"use client";

import { memo, useEffect, useRef } from "react";
import { cameraMoving } from "@/lib/motion";
import { useBoard } from "@/lib/store";
import { useViewer } from "@/lib/viewer";
import { createAsciiRenderer } from "./ascii-renderer";

function Ribbons({ animated }: { animated: boolean }) {
  const surface = useRef<HTMLCanvasElement>(null);
  const empty = useBoard((state) => !state.nodes.length);
  const viewing = useViewer((state) => !!state.nodeId);

  useEffect(() => {
    const canvas = surface.current!;
    const ctx = canvas.getContext("2d");
    if (!ctx || viewing) return;
    const host = canvas.parentElement!;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const live = () => animated && !reduced.matches && !document.hidden;
    let renderer: ReturnType<typeof createAsciiRenderer>;
    let frame = 0;
    let lastTap = -Infinity;
    const pending = new Map<HTMLImageElement, number>();

    function point(event: PointerEvent) {
      if (!live() || event.buttons || event.pointerType === "touch") return;
      if (!(event.target instanceof Element) || !event.target.matches(".react-flow__pane")) return;
      renderer?.point(event.clientX, event.clientY);
    }

    function tap(event: MouseEvent) {
      if (!live() || event.button || event.shiftKey || event.altKey || event.metaKey || event.ctrlKey || event.defaultPrevented) return;
      if (!(event.target instanceof Element) || !event.target.matches(".react-flow__pane")) return;
      const now = performance.now();
      if (now - lastTap < 100) return;
      lastTap = now;
      renderer?.pulse(event.clientX, event.clientY);
    }

    function arrived(event: Event) {
      if (live() && event.target instanceof HTMLImageElement) pending.set(event.target, performance.now());
    }

    // A paste may start a camera move on its first frame. Wait until the image
    // is framed, then let the wave start under its edge. No overlay on the art.
    function settle(now: number) {
      if (cameraMoving()) return;
      let emitted = 0;
      for (const [img, started] of pending) {
        if (!img.isConnected || now - started > 1100 || emitted >= 4) {
          pending.delete(img);
          continue;
        }
        if (now - started < 32 || getComputedStyle(img).visibility === "hidden") continue;
        pending.delete(img);
        const rect = img.getBoundingClientRect();
        const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
        if (rect.width < 26 || document.elementFromPoint(x, y) !== img) continue;
        renderer?.pulse(x, y, Math.min(rect.width, rect.height) * 0.45);
        emitted++;
      }
    }

    function tick(now: number) {
      if (pending.size) settle(now);
      renderer?.draw(now);
      frame = requestAnimationFrame(tick);
    }

    function refresh() {
      cancelAnimationFrame(frame);
      pending.clear();
      renderer?.clearEffects();
      if (document.hidden || !renderer) return;
      renderer.draw(live() ? performance.now() : 0);
      if (live()) frame = requestAnimationFrame(tick);
    }

    const reset = () => {
      renderer = createAsciiRenderer(ctx, canvas.clientWidth, canvas.clientHeight);
      refresh();
    };
    const resize = new ResizeObserver(reset);
    resize.observe(canvas);
    canvas.addEventListener("contextrestored", reset);
    reduced.addEventListener("change", refresh);
    document.addEventListener("visibilitychange", refresh);
    host.addEventListener("pointermove", point, { passive: true });
    host.addEventListener("click", tap);
    host.addEventListener("sticker-arrival", arrived);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      canvas.removeEventListener("contextrestored", reset);
      reduced.removeEventListener("change", refresh);
      document.removeEventListener("visibilitychange", refresh);
      host.removeEventListener("pointermove", point);
      host.removeEventListener("click", tap);
      host.removeEventListener("sticker-arrival", arrived);
    };
  }, [animated, viewing]);

  return <canvas className="ascii-backdrop" ref={surface} aria-hidden="true" data-empty={empty} />;
}

export const AsciiBackdrop = memo(function AsciiBackdrop() {
  const style = useBoard((state) => state.settings.background);
  return style === "dots" ? null : <Ribbons animated={style === "ascii"} />;
});
