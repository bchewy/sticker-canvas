import { Lock, LockOpen, Plus, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useThumbUrl } from "@/lib/blobs";
import { MAX_REFS } from "@/lib/models";
import { useBoard } from "@/lib/store";
import { isViewable } from "@/lib/viewer";
import { createPromptEditor, type Mention, type MentionQuery } from "./prompt-editor";
import { ReferencePicker, type PickerHandle } from "./reference-picker";
import "prosemirror-view/style/prosemirror.css";
import "./prompt-field.css";

function useReference(id: string) {
  const data = useBoard((state) => state.nodes.find((node) => node.id === id)?.data);
  const url = useThumbUrl(data?.blobId);
  return { url, name: data?.name };
}

function InlineImage({ id, number }: { id: string; number: number }) {
  const { url, name } = useReference(id);
  const label = number ? `Image ${number}` : "Missing image";
  return (
    <span className="prompt-image-body" role="img" data-missing={!number || undefined}
      aria-label={name ? `${label}, ${name}` : label} title={name ? `${label} · ${name}` : label}>
      {/* eslint-disable-next-line @next/next/no-img-element -- local thumbnail */}
      {url && <img src={url} draggable={false} alt="" />}
      <span>{number && name ? name : label}</span>
      {number > 0 && name && <b>{number}</b>}
    </span>
  );
}

function Attachment({ id, number, insert, remove }: {
  id: string; number: number; insert: () => void; remove: () => void;
}) {
  const { url, name } = useReference(id);
  return (
    <div className="ref-chip">
      <button className="ref-mention press" type="button" aria-label={`Mention image ${number}`}
        title={`Mention image ${number}${name ? " · " + name : ""}`} onMouseDown={(event) => event.preventDefault()} onClick={insert}>
        {/* eslint-disable-next-line @next/next/no-img-element -- local thumbnail */}
        {url && <img src={url} alt="" decoding="async" draggable={false} />}
        <span className="ref-number">{number}</span>
      </button>
      <button className="ref-remove press" type="button" aria-label={`Remove reference ${number}`}
        title={`Remove reference ${number}`} onClick={remove}><X size={12} strokeWidth={2.4} /></button>
    </div>
  );
}

type Props = { fanOut: boolean; upload: () => void; submit: () => void };
export function PromptField({ fanOut, upload, submit }: Props) {
  const ids = useBoard((state) => state.refIds);
  const locked = useBoard((state) => state.refsLocked);
  const empty = useBoard((state) => !state.prompt.length);
  const available = useBoard((state) => state.nodes.some(isViewable));
  const editor = useRef<ReturnType<typeof createPromptEditor> | null>(null);
  const field = useRef<HTMLDivElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const picker = useRef<PickerHandle>(null);
  const [mentions, setMentions] = useState<Mention[]>([]);
  const [query, setQuery] = useState<MentionQuery | null>(null);
  const [adding, setAdding] = useState(false);
  const open = adding || !!query && available;

  useLayoutEffect(() => {
    const instance = createPromptEditor(field.current!, setQuery, (mention) => {
      setMentions((current) => [...current, mention]);
      return () => setMentions((current) => current.filter((item) => item !== mention));
    });
    editor.current = instance;
    return () => {
      editor.current = null;
      instance.destroy();
    };
  }, []);

  function dismiss() {
    setQuery(null);
    setAdding(false);
  }

  useEffect(() => {
    if (!open) return;
    function outside(event: Event) {
      const el = event.target;
      if (el instanceof Element && !el.closest(".reference-picker, .ref-add, #canvas-prompt, .ref-mention")) dismiss();
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [open]);

  const strip = useRef<HTMLDivElement>(null);
  const lastId = ids.at(-1);
  useLayoutEffect(() => {
    if (strip.current) strip.current.scrollLeft = strip.current.scrollWidth;
  }, [lastId]);

  function choose(id: string, attachOnly = false) {
    const board = useBoard.getState();
    if (!board.refIds.includes(id)) {
      if (board.refIds.length >= MAX_REFS || !board.nodes.some((node) => node.id === id && isViewable(node))) return;
      board.setReferences([...board.refIds, id]);
    }
    if (attachOnly) editor.current?.view.focus();
    else editor.current?.insert(id, query ?? undefined);
    dismiss();
  }

  function detach(removed: string[]) {
    dismiss();
    editor.current?.remove(removed);
    useBoard.getState().setReferences(ids.filter((id) => !removed.includes(id)));
  }

  const label = fanOut ? "Fan out direction" : "Image prompt";
  const placeholder = ids.length > 1 ? "Describe a change or type @ to mention an image…"
    : ids.length ? "Describe a change…"
    : available ? "Type @ to add an image to your prompt…" : fanOut ? "Describe a direction…" : "Describe an image…";

  return (
    <>
      {(ids.length > 0 || locked) && (
        <div className="composer-refs">
          {!!ids.length && (
            <div className="ref-strip" ref={strip}>
              {ids.map((id, index) => <Attachment key={id} id={id} number={index + 1}
                insert={() => choose(id)} remove={() => detach([id])} />)}
            </div>
          )}
          {ids.length < MAX_REFS && (
            <button type="button" className="ref-add press" ref={add} aria-label="Add another reference"
              title="Add another reference" aria-expanded={adding} aria-haspopup="listbox"
              aria-controls={adding ? "reference-choices" : undefined}
              onClick={() => { setQuery(null); setAdding(!adding); }}>
              <Plus size={17} />
            </button>
          )}
          <span className="ref-hint">{!ids.length ? "Add an image or unlock to use selection"
            : ids.length < 4 ? "Tap an image to mention it" : `${ids.length} of ${MAX_REFS} images`}</span>
          {!!ids.length && (
            <button type="button" onClick={() => detach(ids)} className="press">
              Clear{ids.length > 1 && <span className="sm:hidden">({ids.length})</span>}
            </button>
          )}
          <button type="button" aria-pressed={locked} aria-label={locked ? "Unlock references" : "Lock references"}
            title={locked ? "Use the current selection as references" : "Keep these references when selection changes"}
            onClick={() => useBoard.getState().toggleLock()} className="press">
            {locked ? <Lock size={14} /> : <LockOpen size={14} />}
            <span className="hidden sm:inline">{locked ? "Unlock" : "Lock"}</span>
          </button>
        </div>
      )}
      <div id="canvas-prompt" ref={field} role="textbox" aria-multiline="true" aria-label={label}
        aria-placeholder={placeholder} data-placeholder={empty ? placeholder : undefined}
        aria-autocomplete="list" aria-controls={open && !adding ? "reference-choices" : undefined}
        onPointerDown={() => { if (adding) dismiss(); }}
        onKeyDownCapture={(event) => {
          if (event.nativeEvent.isComposing || editor.current?.view.composing || event.keyCode === 229) return;
          if (open && (event.altKey || event.ctrlKey || event.metaKey)) return;
          if (open && !event.shiftKey && picker.current?.keyDown(event.key)) {
            event.stopPropagation();
            event.preventDefault();
          } else if (event.key === "Enter" && !event.shiftKey) {
            event.stopPropagation();
            event.preventDefault();
            if (!event.repeat) submit();
          }
        }}
      />
      {mentions.map(({ dom, key, imageId }) => createPortal(
        <InlineImage id={imageId} number={ids.indexOf(imageId) + 1} />, dom, key
      ))}
      {open && (
        <ReferencePicker key={adding ? "add" : "mention-" + query?.query}
          ref={picker} query={adding ? undefined : query?.query} onChoose={(id) => choose(id, adding)}
          upload={() => { dismiss(); upload(); }}
          onClose={() => {
            dismiss();
            if (adding) add.current?.focus({ preventScroll: true });
            else editor.current?.view.focus();
          }}
        />
      )}
    </>
  );
}
