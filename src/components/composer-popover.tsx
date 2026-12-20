import { ChevronDown } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";

type Props = {
  name: "models" | "options";
  label: string;
  summary: string;
  trigger: ReactNode;
  children: (close: () => void) => ReactNode;
};

/** Keyboard and light-dismiss behaviour shared by both composer panels. */
export function ComposerPopover({ name, label, summary, trigger, children }: Props) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const close = () => {
    setOpen(false);
    document.getElementById(`${id}-trigger`)?.focus({ preventScroll: true });
  };

  useLayoutEffect(() => {
    if (!open || !panel.current) return;
    const target = panel.current.querySelector<HTMLElement>('input[type="search"], button[aria-pressed="true"]');
    (target ?? panel.current).focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [open]);

  return (
    <div ref={root} className={`composer-${name}`}
      onKeyDown={(event) => {
        if (!open || event.nativeEvent.isComposing) return;
        event.stopPropagation();
        if (event.key === "Escape") {
          event.preventDefault();
          close();
        }
      }}>
      <button
        id={`${id}-trigger`}
        type="button"
        className="composer-trigger press"
        aria-label={`${label}, ${summary}`}
        title={`${label} · ${summary}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        {trigger}
        <ChevronDown size={13} className="composer-chevron shrink-0" />
      </button>
      {open && (
        <div role="dialog" aria-label={label} ref={panel} id={id} tabIndex={-1} className="composer-panel popover">
          {children(close)}
        </div>
      )}
    </div>
  );
}
