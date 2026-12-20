"use client";

import { useReactFlow } from "@xyflow/react";
import { useEffect, useState } from "react";
import { copyingText, copyImages, forgetCopiedImages, pastedImages, pasteImages } from "@/lib/clipboard";
import { useBoard } from "@/lib/store";
import { canvasCenter, useReveal } from "@/lib/use-reveal";
import { isViewable, useViewer } from "@/lib/viewer";

function panelOpen(allowPicker = false) {
  // Typing @ opens the picker while the prompt keeps focus.
  const panel = allowPicker ? ".composer-panel:not(.reference-picker)" : ".composer-panel";
  return useViewer.getState().nodeId || document.querySelector(`dialog[open], ${panel}`);
}

export function CanvasClipboard() {
  const { screenToFlowPosition } = useReactFlow();
  const reveal = useReveal();
  const [notice, setNotice] = useState<{ text: string }>();

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(undefined), 2000);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    let priorPaste = Promise.resolve();

    function copy(event: ClipboardEvent) {
      if (event.defaultPrevented) return;
      if (copyingText()) return forgetCopiedImages();
      if (panelOpen()) return;
      const { selectedIds, nodes } = useBoard.getState();
      if (!selectedIds.length) return;
      const byId = new Map(nodes.map((node) => [node.id, node]));
      const images = selectedIds.map((id) => byId.get(id)).filter(isViewable);
      if (!images.length) return;
      event.preventDefault();
      void copyImages(images, event.clipboardData)
        .then((text) => { if (text) setNotice({ text }); })
        .catch(() => setNotice({ text: "Couldn’t copy the selection. Try downloading it." }));
    }

    function paste(event: ClipboardEvent, attach = false) {
      const transfer = event.clipboardData;
      if (event.defaultPrevented || !transfer || panelOpen(attach)) return;
      const focused = document.activeElement;
      if (attach) {
        if (transfer.types.includes("text/plain") || transfer.types.includes("application/x-sticker-prompt")) return;
      } else if (focused instanceof HTMLElement && (focused.isContentEditable || focused.closest("#canvas-prompt, input, textarea, select"))) return;
      const paste = pastedImages(transfer);
      if (!paste) return;
      event.preventDefault();
      if (attach) event.stopPropagation();
      const center = screenToFlowPosition(canvasCenter());
      setNotice(undefined);
      // Read and decode immediately, but keep successive pastes in the user's order.
      priorPaste = Promise.all([priorPaste, paste]).then(([, { images, failed }]) => {
        if (images.length) reveal(pasteImages(images, center, attach));
        if (failed) setNotice({ text: `Couldn’t open ${failed} pasted image${failed === 1 ? "" : "s"}.` });
      }).catch(() => setNotice({ text: "Couldn’t paste these images." }));
    }

    // Claim image-only pastes before the editor parses the clipboard's HTML preview.
    function pastePrompt(event: ClipboardEvent) {
      if (document.activeElement?.closest("#canvas-prompt")) paste(event, true);
    }

    // Native events also cover the Edit menu and Ctrl+C / Ctrl+V.
    window.addEventListener("copy", copy);
    window.addEventListener("cut", forgetCopiedImages);
    window.addEventListener("paste", pastePrompt, true);
    window.addEventListener("paste", paste);
    return () => {
      window.removeEventListener("copy", copy);
      window.removeEventListener("cut", forgetCopiedImages);
      window.removeEventListener("paste", pastePrompt, true);
      window.removeEventListener("paste", paste);
    };
  }, [reveal, screenToFlowPosition]);

  return (
    <div role="status"
      className="viewer-notice pointer-events-none absolute inset-x-0 bottom-(--composer-height) z-30 mx-auto w-fit max-w-[90vw] rounded-xl border border-white/10 bg-zinc-800 px-4 py-2 text-xs text-white shadow-lg empty:hidden max-[630px]:mb-12">
      {notice?.text}
    </div>
  );
}
