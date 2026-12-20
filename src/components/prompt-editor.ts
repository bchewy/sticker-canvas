import { closeHistory, history, redo, undo } from "prosemirror-history";
import { Fragment, Schema, type Node as EditorNode } from "prosemirror-model";
import { EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { describePrompt, type PromptPart } from "@/lib/prompt";
import { useBoard } from "@/lib/store";

// A single text block, with newlines and one indivisible node per mention.
// No rich formatting, external images or pasted markup enter the draft.
const schema = new Schema({
  nodes: {
    doc: { content: "inline*", whitespace: "pre" },
    text: { group: "inline" },
    mention: {
      group: "inline", inline: true, atom: true, attrs: { imageId: {} },
      toDOM: () => ["span", "image"],
    },
  },
});

function toContent(parts: PromptPart[]) {
  return Fragment.fromArray(parts.map((part) => typeof part === "string"
    ? schema.text(part) : schema.nodes.mention.create(part)));
}

function toParts(content: Fragment) {
  const parts: PromptPart[] = [];
  content.forEach((node) => parts.push(node.isText ? node.text! : { imageId: node.attrs.imageId }));
  return parts;
}

function initialState(parts: PromptPart[]) {
  const doc = schema.nodes.doc.create(null, toContent(parts));
  return EditorState.create({ doc, selection: TextSelection.create(doc, doc.content.size), plugins: [history()] });
}

export type MentionQuery = { from: number; to: number; query: string };
export type Mention = { key: number; dom: HTMLElement; imageId: string };

function queryAtCursor(state: EditorState): MentionQuery | null {
  const { from, empty } = state.selection;
  if (!empty) return null;
  const before = state.doc.textBetween(Math.max(0, from - 40), from, "", "\ufffc");
  const match = /(?:^|[\s([{])@([^\s@]{0,36})$/u.exec(before);
  return match ? { from: from - match[1].length - 1, to: from, query: match[1] } : null;
}

// Other applications receive readable text. Paste in this tab can additionally
// restore exact mentions without putting local image IDs on the clipboard.
const PROMPT_CLIP = "application/x-sticker-prompt";
let copied: { token: string; parts: PromptPart[] } | undefined;

function copy(view: EditorView, event: ClipboardEvent) {
  const { selection } = view.state;
  if (!event.clipboardData || selection.empty) return false;
  const parts = toParts(selection.content().content);
  const text = describePrompt(parts, useBoard.getState().refIds).text;
  event.preventDefault();
  event.clipboardData.setData("text/plain", text);
  if (parts.some((part) => typeof part !== "string")) {
    try {
      const token = crypto.randomUUID();
      event.clipboardData.setData(PROMPT_CLIP, token);
      copied = { token, parts };
    } catch {
      // Restricted clipboards still get the readable text, including on cut.
      copied = undefined;
    }
  }
  if (event.type === "cut") view.dispatch(view.state.tr.deleteSelection().scrollIntoView());
  return true;
}

function paste(view: EditorView, event: ClipboardEvent) {
  const transfer = event.clipboardData;
  if (!transfer) return false;
  const text = transfer.getData("text/plain").replace(/\r\n?/g, "\n");
  const parts = copied && transfer.types.includes(PROMPT_CLIP) && transfer.getData(PROMPT_CLIP) === copied.token
    ? copied.parts : text ? [text] : [];
  if (!parts.length) return false;
  event.preventDefault();
  const { from, to } = view.state.selection;
  view.dispatch(closeHistory(view.state.tr).replaceWith(from, to, toContent(parts)).scrollIntoView());
  return true;
}

export function createPromptEditor(
  element: HTMLElement, onQuery: (query: MentionQuery | null) => void,
  mountMention: (mention: Mention) => () => void,
) {
  let draft = useBoard.getState().prompt;
  let key = 0;
  const view = new EditorView({ mount: element }, {
    state: initialState(draft),
    nodeViews: {
      mention(node: EditorNode) {
        const dom = document.createElement("span");
        dom.className = "prompt-image";
        dom.contentEditable = "false";
        const destroy = mountMention({ dom, key: key++, imageId: node.attrs.imageId });
        return { dom, destroy, ignoreMutation: () => true };
      },
    },
    handleDOMEvents: {
      copy, cut: copy, paste,
      // File drops belong to the canvas, even over this editable surface.
      drop: (_, event) => event.dataTransfer?.types.includes("Files") ?? false,
    },
    handleKeyDown(view, event) {
      if (event.isComposing || view.composing) return false;
      if (event.key === "Enter" && event.shiftKey) {
        view.dispatch(view.state.tr.insertText("\n").scrollIntoView());
        return true;
      }
      if (!event.metaKey && !event.ctrlKey) return false;
      const key = event.key.toLowerCase();
      if (key === "z" || key === "y" && event.ctrlKey) {
        (event.shiftKey || key === "y" ? redo : undo)(view.state, view.dispatch);
        return true;
      }
      return false;
    },
    dispatchTransaction(tr) {
      const next = view.state.apply(tr);
      view.updateState(next);
      if (tr.docChanged) {
        draft = toParts(next.doc.content);
        useBoard.getState().setPrompt(draft);
      }
      if (tr.docChanged || tr.selectionSet) onQuery(queryAtCursor(next));
    },
  });

  // A send or Reuse starts a new editing session. Ordinary typing preserves
  // native composition, selection and the editor's undo history.
  const unsubscribe = useBoard.subscribe(({ prompt }) => {
    if (prompt === draft) return;
    draft = prompt;
    view.updateState(initialState(draft));
    onQuery(null);
  });

  return {
    view,
    insert(imageId: string, range?: MentionQuery) {
      const { doc, selection, tr } = view.state;
      const { from, to } = range ?? selection;
      const left = doc.textBetween(Math.max(0, from - 1), from, "", "*");
      const right = doc.textBetween(to, Math.min(to + 1, doc.content.size), "", "*");
      const content: PromptPart[] = [];
      if (left && !/[\s([{]/.test(left)) content.push(" ");
      content.push({ imageId });
      if (!right || !/[\s.,!?:;)\]}]/.test(right)) content.push(" ");
      const fragment = toContent(content);
      closeHistory(tr).replaceWith(from, to, fragment);
      tr.setSelection(TextSelection.create(tr.doc, from + fragment.size));
      view.dispatch(tr.scrollIntoView());
      view.focus();
    },
    remove(ids: string[]) {
      const { doc, tr } = view.state;
      doc.forEach((node, offset) => {
        if (!node.isText && ids.includes(node.attrs.imageId)) {
          const pos = tr.mapping.map(offset);
          const after = tr.doc.textBetween(pos + 1, Math.min(pos + 2, tr.doc.content.size));
          tr.delete(pos, pos + (after === " " ? 2 : 1));
        }
      });
      if (tr.docChanged) view.dispatch(closeHistory(tr));
    },
    destroy() {
      unsubscribe();
      view.destroy();
    },
  };
}
