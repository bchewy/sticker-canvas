"use client";

import { TransparentButton } from "./transparent-button";
import { NodeCost } from "./cost-label";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Copy, Download, ImagePlus, X } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { downloadNode } from "@/lib/actions";
import { useBlobUrl } from "@/lib/blobs";
import { copyingText, copyImages } from "@/lib/clipboard";
import { MAX_REFS } from "@/lib/models";
import { useBoard } from "@/lib/store";
import { closeViewer, isViewable, openViewer, useViewer, viewerNavigation } from "@/lib/viewer";

const control = "press inline-flex h-9 min-w-9 items-center justify-center gap-2 disabled:opacity-30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";
const button = `${control} rounded-lg px-2 text-zinc-300 enabled:hover:bg-white/10 enabled:hover:text-white`;
const group = "flex items-center gap-0.5 rounded-xl border border-white/10 bg-zinc-900 p-0.5";
const directions = [
  ["ArrowLeft", "Previous sibling", ChevronLeft],
  ["ArrowRight", "Next sibling", ChevronRight],
  ["ArrowUp", "Source image", ArrowUp],
  ["ArrowDown", "First child image", ArrowDown],
] as const;

export function Viewer() {
  const nodeId = useViewer((state) => state.nodeId);

  useEffect(() => {
    function openTile(event: MouseEvent) {
      if (!(event.target instanceof Element) || event.target.closest("button")) return;
      const tile = event.target.closest<HTMLElement>(".react-flow__node-image");
      if (!tile?.querySelector("img[src]")) return;
      const node = useBoard.getState().nodes.find((node) => node.id === tile.dataset.id);
      if (!isViewable(node)) return;
      tile.focus({ preventScroll: true });
      openViewer(node.id);
    }
    document.addEventListener("dblclick", openTile);
    return () => document.removeEventListener("dblclick", openTile);
  }, []);

  return nodeId ? <ViewerDialog id={nodeId} /> : null;
}

function ViewerDialog({ id }: { id: string }) {
  const full = useBoard((state) => state.refsLocked && state.refIds.length >= MAX_REFS && !state.refIds.includes(id));
  const nodes = useBoard((state) => state.nodes);
  const edges = useBoard((state) => state.edges);
  const node = nodes.find((node) => node.id === id);
  const nav = useMemo(() => viewerNavigation(id, nodes, edges), [id, nodes, edges]);
  const url = useBlobUrl(node?.data.blobId);
  const dialog = useRef<HTMLDialogElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null);
  const actualSize = useViewer((state) => state.actualSize);
  const [loaded, setLoaded] = useState<{ url: string; width: number; height: number }>();
  const [failed, setFailed] = useState<string>();
  const missing = url === null || (!!url && failed === url);
  const size = !missing && loaded?.url === url ? loaded : undefined;
  const [notice, setNotice] = useState<{ id: string; text: string }>();

  useEffect(() => {
    if (!notice) return;
    const timeout = setTimeout(() => setNotice(undefined), 2500);
    return () => clearTimeout(timeout);
  }, [notice]);

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  useLayoutEffect(() => {
    if (!isViewable(node)) {
      closeViewer();
      return;
    }
    // Navigation can remove a focused image or disable the last arrow.
    const element = dialog.current!;
    if (!element.contains(document.activeElement)) element.focus({ preventScroll: true });
    // React Flow listens on document, and the board listens for paste on window.
    function onKey(event: KeyboardEvent) {
      event.stopPropagation();
      if (event.type !== "keydown") return;
      if (event.key === "Escape") {
        event.preventDefault();
        closeViewer();
      } else if (event.key === "Tab") {
        // Keep Tab in the dialog, including a long, scrollable prompt.
        const stops = Array.from(element.querySelectorAll<HTMLElement>("button:enabled, footer p"))
          .filter((item) => item.tagName === "BUTTON" || item.scrollHeight > item.clientHeight);
        const first = stops[0];
        const last = stops[stops.length - 1];
        if (document.activeElement === (event.shiftKey ? first : last)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
      } else if (event.key === "Backspace" || event.key === "Delete") {
        event.preventDefault();
      } else if (!event.metaKey && !event.ctrlKey && !event.altKey) {
        const direction = directions.find(([key]) => key === event.key);
        if (!direction) return;
        event.preventDefault();
        const target = nav[direction[0]];
        if (target) openViewer(target);
      }
    }
    function onPaste(event: ClipboardEvent) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKey, true);
    window.addEventListener("paste", onPaste, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", onKey, true);
      window.removeEventListener("paste", onPaste, true);
    };
  }, [node, nav, missing]);

  useLayoutEffect(() => {
    const frame = viewport.current;
    if (!frame || !actualSize) return;
    frame.scrollLeft = (frame.scrollWidth - frame.clientWidth) / 2;
    frame.scrollTop = (frame.scrollHeight - frame.clientHeight) / 2;
  }, [actualSize]);

  async function copy(transfer?: DataTransfer | null) {
    if (!isViewable(node)) return;
    try {
      const text = await copyImages([node], transfer);
      if (text) setNotice({ id, text });
    } catch {
      setNotice({ id, text: "Couldn’t copy image. Try downloading it." });
    }
  }

  const zoom = (actualSize: boolean) => useViewer.setState({ actualSize });
  const request = node?.data.request;
  const toggleLabel = actualSize ? "Fit to window" : "View at 100%";

  return (
    <dialog
      ref={dialog}
      role="dialog"
      aria-label="Image viewer"
      aria-modal="true"
      onCancel={closeViewer}
      onCopy={(event) => {
        if (event.defaultPrevented || copyingText()) return;
        event.preventDefault();
        void copy(event.clipboardData);
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget || event.target === viewport.current) closeViewer();
      }}
      className="viewer fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none flex-col gap-3 overflow-hidden overscroll-none bg-[#0a0a0b] p-3 text-xs text-zinc-100 open:flex sm:gap-4 sm:p-5"
    >
      <header className="grid grid-cols-[1fr_auto] items-center gap-y-2 md:grid-cols-[1fr_auto_1fr]">
        <div className="flex items-center gap-2 sm:gap-4">
          <button type="button" aria-label="Close viewer" title="Close (Esc)" className={button} onClick={closeViewer}>
            <X size={19} />
          </button>
          <div className={group}>
            {[false, true].map((actual) => (
              <button
                key={String(actual)}
                type="button"
                aria-pressed={actual === actualSize}
                className={`${control} rounded-lg px-2 text-zinc-300 hover:bg-white/10 aria-pressed:bg-white aria-pressed:text-black`}
                disabled={!size}
                onClick={() => zoom(actual)}
              >
                {actual ? "100%" : "Fit"}
              </button>
            ))}
          </div>
          <span className="hidden whitespace-nowrap text-zinc-400 tabular-nums sm:block">
            {size && `${size.width} × ${size.height} px`}
          </span>
        </div>

        <nav aria-label="Image navigation" className={`${group} col-span-2 row-start-2 justify-self-center md:col-span-1 md:row-auto`}>
          {directions.map(([key, label, Icon]) => (
            <div key={key} className="contents">
              {key === "ArrowRight" && <span aria-live="polite" className="min-w-14 text-center tabular-nums">{nav.position}</span>}
              {key === "ArrowUp" && <span className="mx-1 h-4 w-px bg-white/10" />}
              <button
                type="button"
                aria-label={label}
                aria-keyshortcuts={key}
                title={`${label} (${key.slice(5)} arrow)`}
                disabled={!nav[key]}
                className={button}
                onClick={() => openViewer(nav[key]!)}
              >
                <Icon size={17} />
              </button>
            </div>
          ))}
        </nav>

        <div className="flex items-center justify-self-end gap-1 sm:gap-2">
          <button
            type="button"
            className={button}
            aria-label="Copy image"
            title="Copy image (⌘C / Ctrl+C)"
            aria-keyshortcuts="Meta+C Control+C"
            disabled={!size}
            onClick={() => void copy()}
          >
            <Copy size={16} /><span className="hidden lg:inline">Copy image</span>
          </button>
          <button
            type="button"
            className={button}
            aria-label="Download"
            title="Download original"
            disabled={!size}
            onClick={() => node && void downloadNode(node).catch(() => setNotice({ id, text: "Couldn’t download image." }))}
          >
            <Download size={16} /><span className="hidden lg:inline">Download</span>
          </button>
          <TransparentButton id={id} className={button} viewer disabled={!size} />
          <button
            type="button"
            aria-label="Use as reference"
            title={full ? `Use at most ${MAX_REFS} reference images.` : "Use as reference"}
            className={`${control} rounded-xl bg-white px-2 font-medium text-black enabled:hover:bg-zinc-200 sm:px-3`}
            disabled={!size || full}
            onClick={() => {
              const board = useBoard.getState();
              if (!board.refsLocked) board.select([id]);
              else if (!board.refIds.includes(id)) board.setReferences([...board.refIds, id]);
              closeViewer();
            }}
          >
            <ImagePlus size={16} /><span className="hidden sm:inline">Use as reference</span>
          </button>
        </div>
      </header>

      <div
        ref={viewport}
        className="viewer-stage flex min-h-0 flex-1 overflow-auto overscroll-contain [container-type:size]"
      >
        {missing ? (
          <p role="alert" className="m-auto text-sm text-zinc-300">This image is no longer available.</p>
        ) : url ? (
          <button
            type="button"
            title={toggleLabel}
            aria-label={toggleLabel}
            className={`m-auto shrink-0 select-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white ${actualSize ? "cursor-zoom-out active:cursor-grabbing" : "cursor-zoom-in"}`}
            style={{ width: size ? actualSize ? size.width : `min(100cqw, ${100 * size.width / size.height}cqh)` : 0 }}
            onPointerDown={(event) => {
              drag.current = null;
              const frame = viewport.current;
              if (!frame || !actualSize || event.button !== 0 || event.pointerType === "touch") return;
              event.currentTarget.setPointerCapture(event.pointerId);
              drag.current = { x: event.clientX, y: event.clientY, left: frame.scrollLeft, top: frame.scrollTop, moved: false };
            }}
            onPointerMove={(event) => {
              const start = drag.current;
              const frame = viewport.current;
              if (!frame || !start || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
              const x = event.clientX - start.x;
              const y = event.clientY - start.y;
              if (!start.moved && Math.hypot(x, y) < 4) return;
              start.moved = true;
              frame.scrollTo(start.left - x, start.top - y);
            }}
            onClick={(event) => {
              if (!event.detail || !drag.current?.moved) zoom(!actualSize);
            }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- Display the unmodified local blob. */}
            <img
              key={url}
              src={url}
              alt={request?.prompt || "Uploaded image"}
              draggable={false}
              className="checker block h-auto w-full"
              onLoad={({ currentTarget }) => setLoaded({ url, width: currentTarget.naturalWidth, height: currentTarget.naturalHeight })}
              onError={() => setFailed(url)}
            />
          </button>
        ) : <p role="status" className="m-auto text-zinc-400">Loading image…</p>}
      </div>

      <footer className={`mx-auto w-full max-w-3xl shrink-0 text-center ${request ? "" : "sm:hidden"}`} key={id}>
        {request && (
          <>
            {node?.data.name && <p className="mb-1 text-sm font-medium text-white">{node.data.name}</p>}
            <p className="max-h-[15dvh] overflow-auto overscroll-contain text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere text-zinc-200 focus-visible:outline-2 focus-visible:outline-white">
              {request.prompt}
              {node?.data.note && (
                <span className="mt-3 block text-xs text-zinc-400">
                  <span className="mb-1 block font-medium text-zinc-300">Model note</span>
                  {node.data.note}
                </span>
              )}
            </p>
            <span className="mt-1 inline-block text-zinc-400">{request.modelLabel} · <NodeCost id={id} /></span>
          </>
        )}
        {size && <span className="text-zinc-400 tabular-nums sm:hidden">{request && " · "}{size.width} × {size.height} px</span>}
      </footer>
      <div role="status" className="viewer-notice absolute top-16 right-5 rounded-xl border border-white/10 bg-zinc-800 px-4 py-2 shadow-lg empty:hidden">
        {notice?.id === id && notice.text}
      </div>
    </dialog>
  );
}
