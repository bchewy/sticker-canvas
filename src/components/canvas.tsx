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
import { CloudCheck, CloudUpload, Keyboard, Maximize, MessageSquareText, Minus, Network, Plus, Redo2, Settings, Undo2 } from "lucide-react";
import Image from "next/image";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import type { ModelsResponse } from "@/app/api/models/route";
import { addImageFiles, api } from "@/lib/actions";
import { initKeys, useKeys } from "@/lib/api-keys";
import { fromCanvas, snapshotMedia, type StoredMedia } from "@/lib/blobs";
import { cancelGlide, glide, GLIDE_MS } from "@/lib/glide";
import { useZoomRendering } from "@/lib/high-zoom";
import type { Positions } from "@/lib/history";
import { imageFiles } from "@/lib/image-utils";
import { watchLedger } from "@/lib/ledger";
import { placements, tidyBoard } from "@/lib/layout";
import { SETUP_HINT, type ProviderStatus } from "@/lib/models";
import { cameraMoving, cameraMs } from "@/lib/motion";
import { closeBoard, flushBoard, pendingBranches, useBoard, type ImageNode as Tile } from "@/lib/store";
import { boardFrame } from "@/lib/board-frame";
import { canvasCenter } from "@/lib/use-reveal";
import { useWheelZoom } from "@/lib/use-wheel-zoom";
import { useViewer } from "@/lib/viewer";
import { AsciiBackdrop } from "./ascii-backdrop";
import { ApiKeyDialog } from "./api-key-dialog";
import { CanvasClipboard } from "./canvas-clipboard";
import { Composer } from "./composer";
import { ImageNode } from "./image-node";
import { edgeTypes, Lineage, LineageFlow, ReferenceFrames, useLineage } from "./lineage";
import { PlanNode } from "./plan-node";
import { PlanPanel } from "./plan-panel";
import { RunSummary } from "./run-summary";
import { SettingsDialog } from "./settings-dialog";
import { StickerStack } from "./sticker-stack";
import { OpenAIUnavailable } from "./transparent-button";
import { Viewer } from "./viewer";
import "./workspace.css";

const nodeTypes = { image: ImageNode, plan: PlanNode };
const MIN_ZOOM = 0.01;
const MAX_ZOOM = 4;
const fitOptions = (duration = 250) => ({ duration: cameraMs(duration), maxZoom: 1, padding: boardFrame().padding });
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
  const empty = useBoard((state) => state.nodes.length === 0);
  const showPrompts = useBoard((state) => state.settings.showPrompts);
  const setSettings = useBoard((state) => state.setSettings);
  const undo = useBoard((state) => state.history.past.at(-1)?.kind);
  const redo = useBoard((state) => state.history.future.at(-1)?.kind);
  // Tiles glide and the camera eases as one move. A keyboard shortcut never animates.
  const frameTidy = useCallback((before: Positions, instant = false) => {
    if (!instant) glide(before);
    // Let the new positions land before framing them.
    requestAnimationFrame(() => void fitView(fitOptions(instant ? 0 : GLIDE_MS)));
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
  const button = "press canvas-tool";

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
    <div className="canvas-tools" role="group" aria-label="Canvas controls" data-empty={empty}>
      <button type="button" aria-label="Undo" title={undo ? `Undo ${undo}` : "Undo"} disabled={!undo}
        onClick={() => applyHistory(false)} className={`${button} disabled:pointer-events-none disabled:opacity-30`}>
        <Undo2 size={15} />
      </button>
      <button type="button" aria-label="Redo" title={redo ? `Redo ${redo}` : "Redo"} disabled={!redo}
        onClick={() => applyHistory(true)} className={`${button} disabled:pointer-events-none disabled:opacity-30`}>
        <Redo2 size={15} />
      </button>
      <div className="view-tools">
        <span className="tool-separator" />
        <button type="button" aria-label="Prompts" aria-pressed={showPrompts}
          title={showPrompts ? "Hide prompts on images" : "Show the prompt on every generated image"}
          onClick={() => setSettings({ showPrompts: !showPrompts })} className={button}>
          <MessageSquareText size={15} /><span>Prompts</span>
        </button>
        <button type="button" aria-label="Tidy" className={button}
          title="Arrange images in sets and fit the board"
          onClick={() => {
            const before = tidyBoard(boardFrame().view);
            useBoard.getState().recordPositions("tidy", before);
            frameTidy(before);
          }}>
          <Network size={15} className="-rotate-90" /><span>Tidy</span>
        </button>
        <span className="tool-separator" />
        <button type="button" aria-label="Zoom out" className={button} onClick={() => void zoomOut({ duration: cameraMs(150) })}>
          <Minus size={15} />
        </button>
        <ZoomPercent />
        <button type="button" aria-label="Zoom in" className={button} onClick={() => void zoomIn({ duration: cameraMs(150) })}>
          <Plus size={15} />
        </button>
        <button type="button" aria-label="Fit everything in view" title="Fit everything in view"
          className={button} onClick={() => void fitView(fitOptions())}>
          <Maximize size={15} />
        </button>
      </div>
      <span className="tool-separator" />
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
  return (
    <p className="save-indicator" role="status" title={status === "saving" ? "Saving in this browser" : "Saved in this browser"}>
      {status === "saving" ? <CloudUpload size={15} /> : <CloudCheck size={15} />}
      <span>{status === "saving" ? "Saving…" : "Saved"}</span>
    </p>
  );
});

function NavigationHints() {
  return (
    <>
      <button className="hint-trigger press" aria-label="Controls and navigation hints" popoverTarget="canvas-hints" type="button">
        <Keyboard size={16} /><span>Controls</span>
      </button>
      <div popover="auto" id="canvas-hints" className="popover">
        <dl>
          <div><dt>Pan</dt><dd>Drag the background</dd></div>
          <div><dt>Zoom</dt><dd>Wheel or pinch</dd></div>
          <div><dt>Combine images</dt><dd>Shift + click</dd></div>
          <div><dt>Mention an image</dt><dd>@ in the prompt</dd></div>
          <div><dt>Select an area</dt><dd>Shift + drag</dd></div>
          <div><dt>Copy images</dt><dd>⌘C or Ctrl+C</dd></div>
          <div><dt>Paste images</dt><dd>⌘V or Ctrl+V</dd></div>
          <div><dt>View full size</dt><dd>Double-click</dd></div>
          <div><dt>New line</dt><dd>Shift + Enter</dd></div>
        </dl>
      </div>
    </>
  );
}

const EmptyState = memo(function EmptyState() {
  const empty = useBoard((state) => state.nodes.length === 0);
  // The greeting animates once per page load, and only if the board opened empty.
  const [greet, setGreet] = useState(true);
  if (!empty && greet) setGreet(false);
  if (!empty) return null;
  return (
    <div className={`canvas-empty ${greet ? "empty-enter" : ""}`}>
      <StickerStack />
      <h2>Start with an image</h2>
      <p>Drop a file, paste, or write a prompt below.</p>
    </div>
  );
});

function FlowCanvas() {
  const showMap = useBoard((state) => state.settings.showMap);
  // An invisible minimap would still recalculate the entire board on every pan.
  const mapFits = useViewportStore((state) => state.width >= 1060);
  const nodes = useBoard((state) => state.nodes);
  const edges = useBoard((state) => state.edges);
  const { drawing, setHovered, onViewportChange } = useLineage(nodes, edges);
  const onNodesChange = useBoard((state) => state.onNodesChange);
  const onEdgesChange = useBoard((state) => state.onEdgesChange);
  const setViewport = useBoard((state) => state.setViewport);
  const { getViewport, setViewport: setCamera } = useReactFlow();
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
    <Lineage value={drawing}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodeMouseEnter={(_, node) => setHovered(node.id)}
        onNodeMouseLeave={() => setHovered(null)}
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
              await Promise.all(missing.map(async (id) => prepared.set(id, await snapshotMedia(id))));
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
        onViewportChange={onViewportChange}
        onMoveEnd={(_, viewport) => setViewport(viewport)}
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
        <ReferenceFrames />
        <LineageFlow />
        <Background variant={BackgroundVariant.Dots} gap={24} size={1.5} color="#26262a" />
        {showMap && mapFits && nodes.length > 0 && (
          <MiniMap
            position="bottom-left"
            ariaLabel="Map of the board"
            pannable
            zoomable
            style={{ width: 156, height: 104 }}
            bgColor="#111113"
            maskColor="rgb(0 0 0 / 0.55)"
            maskStrokeColor="rgb(218 227 245 / 0.72)"
            nodeBorderRadius={14}
            nodeColor={mapColor}
          />
        )}
      </ReactFlow>
    </Lineage>
  );
}

function Board() {
  const { screenToFlowPosition } = useReactFlow();
  const wrapper = useRef<HTMLDivElement>(null);
  const flushZoom = useWheelZoom(wrapper, MIN_ZOOM, MAX_ZOOM);
  useZoomRendering(wrapper);

  useEffect(() => {
    // The exit draft is written once. Include the last zoom even if React
    // Flow's delayed onMoveEnd hasn't fired and a move is already saving.
    const hidden = () => {
      if (!document.hidden) return;
      flushZoom();
      void flushBoard();
    };
    const close = (event: PageTransitionEvent) => {
      flushZoom();
      closeBoard(event);
    };
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", close);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", close);
    };
  }, [flushZoom]);

  const [catalog, setCatalog] = useState<ModelsResponse>({ browserKeys: false, models: [], configured: NO_PROVIDERS, fanOutModel: null });
  const [modelsError, setModelsError] = useState<string>();
  const showHints = useBoard((state) => state.settings.showHints);
  const providersOff = useBoard((state) => state.settings.providersOff);
  const keys = useKeys((state) => state.configured);
  const configured = catalog.browserKeys ? keys : catalog.configured;
  const available = { ...configured };
  for (const provider of providersOff) available[provider] = false;
  const openAIUnavailable = available.openai ? undefined
    : configured.openai ? "Turn on OpenAI in Settings."
    : catalog.browserKeys ? "Add an OpenAI key in Settings." : SETUP_HINT.openai;

  useEffect(() => {
    api("/api/models")
      .then(async (response) => {
        if (!response.ok) throw new Error(`Could not load models (${response.status}).`);
        const next: ModelsResponse = await response.json();
        initKeys(!!next.browserKeys);
        setCatalog(next);
      })
      .catch((error: Error) => setModelsError(error.message));
  }, []);

  return (
    <div ref={wrapper} className="canvas-workspace relative h-dvh w-full overflow-hidden bg-[#0a0a0b]"
      onKeyDownCapture={(event) => {
        // On controls, Backspace can both delete the board selection via React Flow's
        // document listener and navigate back in WebKit. Leave text editing alone.
        if (event.key !== "Backspace" && event.key !== "Delete") return;
        if (!(event.target instanceof HTMLElement && event.target.matches('button, [role="dialog"], input[type="checkbox"], select'))) return;
        event.stopPropagation();
        event.preventDefault();
      }}
      onDragOver={(event) => {
        event.preventDefault();
        if (!event.dataTransfer.types.includes("Files")) return;
        event.dataTransfer.dropEffect = "copy";
        event.currentTarget.dataset.dropping = "true";
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) delete event.currentTarget.dataset.dropping;
      }}
      onDrop={(event) => {
        event.preventDefault();
        delete event.currentTarget.dataset.dropping;
        const files = imageFiles(event.dataTransfer.files);
        if (!files.length) return;
        const attach = event.target instanceof Element && event.target.closest("#composer");
        const point = attach ? canvasCenter() : { x: event.clientX, y: event.clientY };
        void addImageFiles(attach ? files : fromCanvas(files), screenToFlowPosition(point));
      }}>
      <AsciiBackdrop />
      <OpenAIUnavailable value={openAIUnavailable}>
        <FlowCanvas />
        <Viewer />
      </OpenAIUnavailable>
      <CanvasClipboard />

      <div className="canvas-brand">
        <Image unoptimized loading="eager" src="/studio-mark.svg" width={26} height={26} alt="" />
        <h1>Sticker Canvas</h1>
        <SaveStatus />
      </div>
      <RunSummary />
      <ZoomControls configured={configured} available={available} />
      {catalog.browserKeys && <ApiKeyDialog models={catalog.models} />}
      {showHints && <NavigationHints />}

      <EmptyState />

      <Composer models={catalog.models} configured={available} fanOutModel={catalog.fanOutModel} modelsError={modelsError} />
      <PlanPanel />
    </div>
  );
}

export function Canvas() {
  useEffect(watchLedger, []);
  const hydrated = useBoard((state) => state.hydrated);
  const loadError = useBoard((state) => state.loadError);
  useEffect(() => {
    void useBoard.getState().hydrate();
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
