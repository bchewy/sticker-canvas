import { ImagePlus, Upload, X } from "lucide-react";
import { useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react";
import { useThumbUrl } from "@/lib/blobs";
import { MAX_REFS } from "@/lib/models";
import { useBoard, type ImageNode } from "@/lib/store";
import { isViewable } from "@/lib/viewer";

type Choice = { node: ImageNode; number: number };

function choices(nodes: ImageNode[], ids: string[], query?: string) {
  const attached: Choice[] = [];
  const others: Choice[] = [];
  const needle = query?.toLowerCase();
  // @2 should select the second attachment even if the first is named 2.png.
  const slot = Number(needle?.match(/^(?:image)?([1-9]\d*)$/)?.[1]);
  for (let i = nodes.length - 1; i >= 0; i--) {
    const node = nodes[i];
    if (!isViewable(node)) continue;
    const number = ids.indexOf(node.id) + 1;
    if (number ? query === undefined : ids.length >= MAX_REFS) continue;
    if (needle) {
      const label = number ? `image ${number} image${number}` : "";
      if (!`${label} ${node.data.name ?? ""} ${node.data.request?.prompt ?? ""}`.toLowerCase().includes(needle)) continue;
    }
    (number ? attached : others).push({ node, number });
  }
  attached.sort((a, b) => a.number - b.number);
  const exact = attached.find((item) => item.number === slot);
  return exact ? [exact] : attached.concat(others);
}

function ReferenceOption({ item, active, index, onChoose }: {
  item: Choice; active: boolean; index: number; onChoose: (id: string) => void;
}) {
  const { node, number } = item;
  const url = useThumbUrl(node.data.blobId);
  const description = node.data.name || node.data.request?.prompt || "Canvas image";
  const label = number ? `Image ${number} · ${description}` : `Add ${description}`;
  return (
    <button type="button" role="option" aria-selected={active} aria-label={label} title={label}
      className="reference-option" id={`reference-option-${index}`} tabIndex={-1}
      disabled={url === null} onClick={() => onChoose(node.id)}>
      {/* eslint-disable-next-line @next/next/no-img-element -- local thumbnail */}
      {url && <img src={url} alt="" draggable={false} />}
      {number > 0 && <span className="ref-number">{number}</span>}
    </button>
  );
}

export type PickerHandle = { keyDown: (key: string) => boolean };

type Props = {
  ref: Ref<PickerHandle>;
  query?: string;
  onChoose: (id: string) => void;
  onClose: () => void;
  upload: () => void;
};

export function ReferencePicker({ ref, query, onChoose, onClose, upload }: Props) {
  const ids = useBoard((state) => state.refIds);
  const nodes = useBoard((state) => state.nodes);
  const list = useRef<HTMLDivElement>(null);
  const [highlighted, setHighlighted] = useState(0);
  const [shown, setShown] = useState(20);
  const options = choices(nodes, ids, query);
  const active = Math.min(highlighted, options.length - 1);
  const adding = query === undefined;
  const title = adding ? `Add image ${ids.length + 1}` : "Mention an image";

  function keyDown(key: string) {
    if (key === "Escape") {
      onClose();
      return true;
    }
    if (key === "Enter" || key === "Tab" && !adding) {
      if (active >= 0) onChoose(options[active].node.id);
      return active >= 0 || key === "Enter";
    }
    const delta = key === "ArrowDown" || key === "ArrowRight" ? 1 : key === "ArrowUp" || key === "ArrowLeft" ? -1 : 0;
    if (!delta || !options.length) return false;
    const next = (active + delta + options.length) % options.length;
    setHighlighted(next);
    setShown(Math.max(shown, next + 1));
    return true;
  }
  useImperativeHandle(ref, () => ({ keyDown }));

  useLayoutEffect(() => {
    if (adding) list.current?.focus({ preventScroll: true });
  }, [adding]);

  useLayoutEffect(() => {
    const option = list.current?.querySelector('[aria-selected="true"]');
    option?.scrollIntoView({ block: "nearest" });
    const editor = document.getElementById("canvas-prompt");
    if (!adding && editor && option) {
      editor.setAttribute("aria-activedescendant", option.id);
      return () => editor.removeAttribute("aria-activedescendant");
    }
  }, [adding, active]);

  return (
    <div className="composer-panel reference-picker popover"
      onMouseDown={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
        if ((event.key === "Escape" || event.target === list.current) && keyDown(event.key)) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}>
      <div className="reference-picker-head">
        <span>{title}</span>
        {adding ? (
          <button type="button" className="press" onClick={upload}><Upload size={14} /> Upload images</button>
        ) : <small>{ids.length} of {MAX_REFS} attached</small>}
        <button type="button" className="press" onClick={onClose} aria-label="Close image picker"><X size={15} /></button>
      </div>
      <div role="listbox" id="reference-choices" className="reference-grid" aria-label={title}
        tabIndex={adding ? 0 : -1} ref={list} aria-activedescendant={active >= 0 ? `reference-option-${active}` : undefined}
        onScroll={(event) => {
          const el = event.currentTarget;
          if (shown < options.length && el.scrollTop + el.clientHeight >= el.scrollHeight - 48) setShown(shown + 20);
        }}>
        {options.slice(0, shown).map((item, index) => (
          <ReferenceOption key={item.node.id} item={item} index={index} active={index === active} onChoose={onChoose} />
        ))}
      </div>
      {!options.length && (
        <p className="reference-empty"><ImagePlus size={17} />
          {adding ? "You’ve attached every image on this canvas." : "No matching images."}
        </p>
      )}
    </div>
  );
}
