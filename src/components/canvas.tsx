"use client";

import {
  Background,
  BackgroundVariant,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  SelectionMode,
  useReactFlow,
  useViewportStore,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Maximize, MessageSquareText, Minus, Network, Plus, Redo2, Settings, Undo2 } from "lucide-react";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import type { ModelsResponse } from "@/app/api/models/route";
import { addImageFiles, api } from "@/lib/actions";
import { fromCanvas, prepareForDelete, type StoredMedia } from "@/lib/blobs";
import { cancelGlide, glide, GLIDE_MS } from "@/lib/glide";
import { clearHighZoomNodes, HIGH_ZOOM_THRESHOLD, LOW_ZOOM_THRESHOLD, setHighZoomNodes } from "@/lib/high-zoom";
import type { Positions } from "@/lib/history";
import { imageFiles } from "@/lib/image-utils";
import { watchLedger } from "@/lib/ledger";
import { placements, tidyBoard } from "@/lib/layout";
import type { ProviderStatus } from "@/lib/models";
import { cameraMoving, cameraMs } from "@/lib/motion";
import { closeBoard, flushBoard, pendingBranches, useBoard, type ImageNode as Tile } from "@/lib/store";
import { composerHeight } from "@/lib/use-reveal";
import { useWheelZoom } from "@/lib/use-wheel-zoom";
import { useViewer } from "@/lib/viewer";
import { Composer } from "./composer";
import { ImageNode } from "./image-node";
import { PlanNode } from "./plan-node";
import { PlanPanel } from "./plan-panel";
import { RunSummary } from "./run-summary";
import { SettingsDialog } from "./settings-dialog";
import { Viewer } from "./viewer";

const nodeTypes = { image: ImageNode, plan: PlanNode };
const MIN_ZOOM = 0.05;
const MAX_ZOOM = 4;
const fitOptions = () => ({ duration: cameraMs(250), maxZoom: 1, padding: { top: "96px", bottom: `${composerHeight()}px`, x: "60px" } } as const);
// Plan cards are violet on the board, so they are violet on the map too.
const mapColor = (node: { type?: string }) => (node.type === "plan" ? "#6d4fc4" : "#63636b");
const NO_PROVIDERS = { openai: false, gemini: false, vertex: false, openrouter: false };

function ZoomPercent() {
  const percent = useViewportStore((state) => Math.round(state.transform[2] * 100));
  return <span className="w-10 text-center tabular-nums">{percent}%</span>;
}

const ZoomControls = memo(function ZoomControls({ configured, available }: { configured: ProviderStatus; available: ProviderStatus }) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { zoomIn, zoomOut, fitView } = useReactFlow();
  const showPrompts = useBoard((state) => state.settings.showPrompts);
  const setSettings = useBoard((state) => state.setSettings);
  const undo = useBoard((state) => state.history.past.at(-1)?.kind);
  const redo = useBoard((state) => state.history.future.at(-1)?.kind);
  // Tiles glide and the camera eases as one move. A keyboard shortcut never animates.
  const frameTidy = useCallback((before: Positions, instant = false) => {
    if (!instant) glide(before);
    // Let the new positions land before framing them.
    requestAnimationFrame(() => void fitView({ ...fitOptions(), duration: instant ? 0 : cameraMs(GLIDE_MS) }));
  }, [fitView]);
  const applyHistory = useCallback((forward: boolean, instant = false) => {
    const board = useBoard.getState();
    const step = (forward ? board.history.future : board.history.past).at(-1);
    // Only a Tidy step replayed from a button glides. Everything else lands at once,
    // so a glide still in flight must stop before the tiles move under it.
    if (instant || step?.kind !== "tidy") cancelGlide();
    const before = placements(board.nodes);
    board.applyHistory(forward);
    if (step?.kind === "tidy") frameTidy(before, instant);
  }, [frameTidy]);
  const button = "press flex h-8 w-8 items-center justify-center rounded-lg text-zinc-300 transition hover:bg-white/10 hover:text-white";

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      if (key !== "z" && !(key === "y" && event.ctrlKey && !event.shiftKey)) return;
      if (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.closest("input, textarea, select"))) return;
      if (useViewer.getState().nodeId || document.querySelector('dialog[open], [role="dialog"]:not(dialog):not([hidden])')) return;
      event.preventDefault();
      applyHistory(event.shiftKey || key === "y", true);
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [applyHistory]);

  return (
    <div className="absolute right-4 top-4 z-10 flex items-center gap-0.5 rounded-xl border border-white/10 bg-zinc-900/90 p-1 text-xs text-zinc-300 backdrop-blur">
      <button type="button" aria-label="Undo" title={undo ? `Undo ${undo}` : "Undo"} disabled={!undo}
        onClick={() => applyHistory(false)} className={`${button} disabled:pointer-events-none disabled:opacity-30`}>
        <Undo2 size={15} />
      </button>
      <button type="button" aria-label="Redo" title={redo ? `Redo ${redo}` : "Redo"} disabled={!redo}
        onClick={() => applyHistory(true)} className={`${button} disabled:pointer-events-none disabled:opacity-30`}>
        <Redo2 size={15} />
      </button>
      <span className="mx-1 h-4 w-px bg-white/10" />
      <button
        type="button"
        aria-pressed={showPrompts}
        title={showPrompts ? "Hide prompts on images" : "Show the prompt on every generated image"}
        onClick={() => setSettings({ showPrompts: !showPrompts })}
        className={`press flex h-8 items-center gap-1.5 rounded-lg px-2.5 transition ${
          showPrompts ? "bg-white text-black" : "text-zinc-300 hover:bg-white/10 hover:text-white"
        }`}
      >
        <MessageSquareText size={14} />
        Prompts
      </button>
      <button
        type="button"
        title="Arrange every image into neat trees, each next to what it came from"
        onClick={() => {
          const before = tidyBoard();
          useBoard.getState().recordPositions("tidy", before);
          frameTidy(before);
        }}
        className="press flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-zinc-300 transition hover:bg-white/10 hover:text-white"
      >
        <Network size={14} className="-rotate-90" /> Tidy
      </button>
      <span className="mx-1 h-4 w-px bg-white/10" />
      <button type="button" aria-label="Zoom out" className={button} onClick={() => void zoomOut({ duration: cameraMs(150) })}>
        <Minus size={14} />
      </button>
      <ZoomPercent />
      <button type="button" aria-label="Zoom in" className={button} onClick={() => void zoomIn({ duration: cameraMs(150) })}>
        <Plus size={14} />
      </button>
      <button
        type="button"
        aria-label="Fit everything in view"
        title="Fit everything in view"
        className={button}
        onClick={() => void fitView(fitOptions())}
      >
        <Maximize size={14} />
      </button>
      <span className="mx-1 h-4 w-px bg-white/10" />
      <button
        type="button"
        aria-label="Settings"
        aria-haspopup="dialog"
        title="Settings"
        className={button}
        onClick={() => setSettingsOpen(true)}
      >
        <Settings size={15} />
      </button>
      {settingsOpen && (
        <SettingsDialog configured={configured} available={available} onClose={() => setSettingsOpen(false)} />
      )}
    </div>
  );
});

const SaveStatus = memo(function SaveStatus() {
  const status = useBoard((state) => state.saveStatus);
  if (status === "conflict") {
    return (
      <div role="alert" className="pointer-events-auto mt-1 rounded-lg bg-zinc-900 p-2 text-xs text-amber-200">
        Another tab saved a newer board. Saving paused. Reload to generate.
        <button className="ml-2 underline" onClick={() => window.location.reload()}>Reload</button>
      </div>
    );
  }
  if (status === "error") {
    return (
      <div role="alert" className="pointer-events-auto mt-1 text-xs text-red-300">
        Couldn’t save the board or images.
        <button className="ml-2 underline" onClick={() => void flushBoard()}>Retry save</button>
      </div>
    );
  }
  return <p className="text-xs text-zinc-500">{status === "saving" ? "Saving…" : "Saved"}</p>;
});

const EmptyState = memo(function EmptyState() {
  const empty = useBoard((state) => state.nodes.length === 0);
  // The greeting animates once per page load, and only if the board opened empty.
  const [greet, setGreet] = useState(true);
  if (!empty && greet) setGreet(false);
  if (!empty) return null;
  return (
    <div className={`pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 pb-40 text-center ${greet ? "empty-enter" : ""}`}>
      <p className="font-serif text-4xl italic text-zinc-200">Start with an image or an idea.</p>
      <p className="max-w-md text-sm text-zinc-500">
        Drop or paste a reference image, or type a prompt below. Click any image to branch variants from it;
        shift-click more to combine them.
      </p>
    </div>
  );
});

function HighZoomTracker() {
  const [x, y, zoom] = useViewportStore((state) => state.transform);
  const width = useViewportStore((state) => state.width);
  const height = useViewportStore((state) => state.height);
  const nodes = useBoard((state) => state.nodes);

  useEffect(() => {
    const update = () => {
      if (zoom <= HIGH_ZOOM_THRESHOLD || !width || !height) {
        clearHighZoomNodes();
        return;
      }
      const minX = -x / zoom;
      const minY = -y / zoom;
      const maxX = (width - x) / zoom;
      const maxY = (height - y) / zoom;
      const visible = new Set<string>();
      for (const node of nodes) {
        if (node.type !== "image" || node.data.status !== "ready" || !node.data.blobId) continue;
        const { x: nx, y: ny } = node.position;
        if (nx + node.data.w >= minX && nx <= maxX && ny + node.data.h >= minY && ny <= maxY) {
          visible.add(node.id);
        }
      }
      setHighZoomNodes(visible);
    };
    const timer = setTimeout(update, 120);
    return () => clearTimeout(timer);
  }, [x, y, zoom, width, height, nodes]);

  useEffect(() => () => clearHighZoomNodes(), []);
  return null;
}

const ZoomEffects = memo(function ZoomEffects({ targetRef }: { targetRef: React.RefObject<HTMLDivElement | null> }) {
  const lowZoom = useViewportStore((state) => state.transform[2] < LOW_ZOOM_THRESHOLD);
  const highZoom = useViewportStore((state) => state.transform[2] > HIGH_ZOOM_THRESHOLD);

  useEffect(() => {
    const el = targetRef.current;
    if (!el) return;
    if (lowZoom) el.dataset.zoomLod = "low";
    else delete el.dataset.zoomLod;
  }, [lowZoom, targetRef]);

  return highZoom ? <HighZoomTracker /> : null;
});

function FlowCanvas() {
  const showMap = useBoard((state) => state.settings.showMap);
  const nodes = useBoard((state) => state.nodes);
  const edges = useBoard((state) => state.edges);
  const onNodesChange = useBoard((state) => state.onNodesChange);
  const onEdgesChange = useBoard((state) => state.onEdgesChange);
  const setViewport = useBoard((state) => state.setViewport);
  const { screenToFlowPosition, getViewport, setViewport: setCamera } = useReactFlow();
  const drag = useRef<Positions | null>(null);
  const beginDrag = (tiles: Tile[]) => {
    // The drag takes over. A glide in flight stops, and so does a camera move
    // still easing, or the tile would slide out from under the pointer.
    cancelGlide();
    if (cameraMoving()) void setCamera(getViewport());
    drag.current = placements(tiles);
  };
  const endDrag = () => {
    if (drag.current) useBoard.getState().recordPositions("move", drag.current);
    drag.current = null;
  };

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      onNodesChange={onNodesChange}
      onEdgesChange={onEdgesChange}
      onBeforeDelete={async ({ nodes }) => {
        const ids = new Set(nodes.filter((n) => n.data.stage !== "review").map((n) => n.id));
        if (!ids.size) return false;
        // Cancel jobs before copying any files. Review slots belong to the
        // undoable plan and have no active job to cancel.
        const current = useBoard.getState();
        const pending = pendingBranches(current.nodes, ids).filter((n) => n.data.stage !== "review");
        if (pending.length) current.removeNodes(pending.map((n) => n.id));
        const prepared = new Map<string, StoredMedia | undefined>();
        try {
          // Another delete or a completed generation can change the selection's
          // contents during a read. Keep copies local and recheck before removal.
          for (;;) {
            const board = useBoard.getState();
            const live = board.nodes.filter((n) => ids.has(n.id) && n.data.stage !== "review");
            const missing = live.flatMap(({ data }) => data.blobId && !prepared.has(data.blobId) ? [data.blobId] : []);
            if (!missing.length) {
              if (live.length) board.removeNodes(live.map((n) => n.id), prepared);
              break;
            }
            await Promise.all(missing.map(async (id) => prepared.set(id, await prepareForDelete(id))));
          }
        } catch {
          useBoard.getState().setNotice("Couldn’t load images for undo. Try deleting again.");
        }
        return false;
      }}
      onNodeDragStart={(_, __, tiles) => beginDrag(tiles)}
      onSelectionDragStart={(_, tiles) => beginDrag(tiles)}
      onNodeDragStop={endDrag}
      onSelectionDragStop={endDrag}
      defaultViewport={useBoard.getState().viewport}
      onMoveEnd={(_, viewport) => setViewport(viewport)}
      onDragOver={(event) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      }}
      onDrop={(event) => {
        event.preventDefault();
        const files = imageFiles(event.dataTransfer.files);
        if (files.length) void addImageFiles(fromCanvas(files), screenToFlowPosition({ x: event.clientX, y: event.clientY }));
      }}
      forceColorMode="dark"
      minZoom={MIN_ZOOM}
      maxZoom={MAX_ZOOM}
      // Map-style navigation: drag empty space (left or middle button) to move
      // around. A trackpad two-finger scroll pans and pinch zooms; a mouse
      // wheel zooms (see useWheelZoom). Shift-drag
      // draws a selection box; Shift- or Cmd-click adds to the selection.
      panOnDrag={[0, 1]}
      panOnScroll
      zoomOnDoubleClick={false}
      selectionKeyCode="Shift"
      selectionMode={SelectionMode.Partial}
      multiSelectionKeyCode={["Shift", "Meta", "Control"]}
      deleteKeyCode={["Backspace", "Delete"]}
      nodesConnectable={false}
      edgesFocusable={false}
      proOptions={{ hideAttribution: true }}
    >
      <Background variant={BackgroundVariant.Dots} gap={24} size={1.5} color="#26262a" />
      {showMap && (
        <MiniMap
          position="bottom-left"
          ariaLabel="Map of the board"
          pannable
          zoomable
          style={{ width: 184, height: 124 }}
          bgColor="#111113"
          maskColor="rgb(0 0 0 / 0.55)"
          maskStrokeColor="rgb(255 255 255 / 0.45)"
          maskStrokeWidth={2}
          nodeBorderRadius={14}
          nodeColor={mapColor}
        />
      )}
    </ReactFlow>
  );
}

function Board() {
  const { screenToFlowPosition } = useReactFlow();
  const wrapper = useRef<HTMLDivElement>(null);
  useWheelZoom(wrapper, MIN_ZOOM, MAX_ZOOM);

  const [catalog, setCatalog] = useState<ModelsResponse>({ models: [], configured: NO_PROVIDERS, fanOutModel: null });
  const [modelsError, setModelsError] = useState<string>();
  const showHints = useBoard((state) => state.settings.showHints);
  const providersOff = useBoard((state) => state.settings.providersOff);
  const available = { ...catalog.configured };
  for (const provider of providersOff) available[provider] = false;

  useEffect(() => {
    api("/api/models")
      .then(async (response) => {
        if (!response.ok) throw new Error(`Could not load models (${response.status}).`);
        setCatalog((await response.json()) as ModelsResponse);
      })
      .catch((error: Error) => setModelsError(error.message));
  }, []);

  // Paste an image anywhere to drop it in the middle of the view.
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const files = imageFiles(event.clipboardData?.items);
      if (!files.length) return;
      event.preventDefault();
      void addImageFiles(fromCanvas(files), screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 - 80 }));
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [screenToFlowPosition]);

  return (
    <div ref={wrapper} className="relative h-dvh w-full overflow-hidden bg-[#0a0a0b]">
      <FlowCanvas />
      <ZoomEffects targetRef={wrapper} />

      <div className="pointer-events-none absolute left-5 top-4 z-10 select-none">
        <h1 className="font-serif text-2xl italic text-zinc-100">Sticker Canvas</h1>
        <SaveStatus />
      </div>
      <RunSummary />
      <ZoomControls configured={catalog.configured} available={available} />
      {showHints && (
        <p className="pointer-events-none absolute right-4 top-16 z-10 select-none text-right text-[11px] leading-5 text-zinc-600">
          Drag the background to move around
          <br />
          Scroll wheel or pinch to zoom
          <br />
          Shift-drag to select several
        </p>
      )}

      <EmptyState />

      <Composer models={catalog.models} configured={available} fanOutModel={catalog.fanOutModel} modelsError={modelsError} />
      <PlanPanel />
      <Viewer />
    </div>
  );
}

export function Canvas() {
  useEffect(watchLedger, []);
  const hydrated = useBoard((state) => state.hydrated);
  const loadError = useBoard((state) => state.loadError);
  useEffect(() => {
    void useBoard.getState().hydrate();
    const hidden = () => { if (document.hidden) void flushBoard(); };
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", closeBoard);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", closeBoard);
    };
  }, []);

  if (loadError) return (
    <div role="alert" className="flex h-dvh items-center justify-center gap-4 text-sm">
      Couldn’t load your board. Nothing has been saved.
      <button className="rounded-lg bg-white/10 px-3 py-2" onClick={() => void useBoard.getState().hydrate()}>Retry</button>
    </div>
  );

  if (!hydrated) return <div className="h-dvh w-full bg-[#0a0a0b]" />;
  return (
    <ReactFlowProvider>
      <Board />
    </ReactFlowProvider>
  );
}
