"use client";

import { Eraser } from "lucide-react";
import { createContext, useContext } from "react";
import { generateTransparent } from "@/lib/actions";
import { generationBlocked, useBoard } from "@/lib/store";
import { useReveal } from "@/lib/use-reveal";
import { closeViewer } from "@/lib/viewer";

export const OpenAIUnavailable = createContext<string | undefined>("OpenAI is unavailable.");

type Props = { id: string; className: string; viewer?: boolean; disabled?: boolean };

export function TransparentButton({ id, className, viewer, disabled }: Props) {
  const unavailable = useContext(OpenAIUnavailable);
  const blocked = useBoard(generationBlocked) ?? unavailable;
  const reveal = useReveal();

  return (
    <button
      type="button"
      className={className}
      aria-label="Transparent"
      title={blocked ?? "Redraw on a transparent background with OpenAI"}
      disabled={disabled || !!blocked}
      onClick={(event) => {
        if (event.detail > 1) return;
        const ids = generateTransparent(id);
        if (!ids.length) return;
        if (viewer) closeViewer();
        reveal(ids);
      }}
    >
      <Eraser size={viewer ? 16 : 14} />
      <span className={viewer ? "hidden lg:inline" : undefined}>Transparent</span>
    </button>
  );
}
