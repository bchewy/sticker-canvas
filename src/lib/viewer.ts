"use client";

import type { Edge } from "@xyflow/react";
import { create } from "zustand";
import type { ImageNode } from "./store";

export const useViewer = create<{ nodeId?: string; actualSize: boolean }>(() => ({ actualSize: false }));

export const openViewer = (nodeId: string) => useViewer.setState({ nodeId, actualSize: false });
export const closeViewer = () => useViewer.setState({ nodeId: undefined, actualSize: false });

export function isViewable(node?: ImageNode): node is ImageNode & { data: { blobId: string } } {
  return node?.type === "image" && node.data.status === "ready" && !!node.data.blobId;
}

export function viewerNavigation(id: string, nodes: ImageNode[], edges: Edge[]) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  // The first reference defines the sibling group, but every reference can
  // navigate down to a result made from it.
  const parents = new Map<string, string>();
  const children = new Set<string>();
  for (const { source, target } of edges) {
    if (!parents.has(target)) parents.set(target, source);
    if (source === id) children.add(target);
  }
  for (const { source, target } of edges) {
    if (children.has(source) && byId.get(source)?.type === "plan") children.add(target);
  }

  const parent = parents.get(id);
  let source = parent ? byId.get(parent) : undefined;
  if (source?.type === "plan") source = byId.get(parents.get(source.id) ?? "");

  const images = nodes.filter(isViewable).sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x);
  const siblings = images.filter((node) => parents.get(node.id) === parent);
  const index = siblings.findIndex((node) => node.id === id);
  return {
    position: `${index + 1} of ${siblings.length}`,
    ArrowLeft: siblings[index - 1]?.id,
    ArrowRight: siblings[index + 1]?.id,
    ArrowUp: isViewable(source) ? source.id : undefined,
    ArrowDown: images.find((node) => children.has(node.id))?.id,
  };
}
