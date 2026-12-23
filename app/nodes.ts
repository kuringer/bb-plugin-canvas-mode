// Server snapshot -> React Flow nodes. The server is the truth, except what the user holds right now.
import type { Node } from "@xyflow/react";
import type { Artifact, Snapshot } from "../shared/model";

export type ArtifactNode = Node<{ artifact: Artifact }, "artifact">;

export function mergeNodes(prev: readonly ArtifactNode[], snapshot: Snapshot, held: ReadonlySet<string>): ArtifactNode[] {
  const before = new Map(prev.map((n) => [n.id, n]));
  return snapshot.artifacts.map((artifact) => {
    const old = before.get(artifact.id);
    // Same content = the same data object, so a move of one card does not re-render (and reload) the others.
    const data = old && old.data.artifact.rev === artifact.rev ? old.data : { artifact };
    if (old && held.has(artifact.id)) return old.data === data ? old : { ...old, data };
    if (old && old.data === data && old.position.x === artifact.x && old.position.y === artifact.y && old.width === artifact.w && old.height === artifact.h) return old;
    return {
      ...old,
      id: artifact.id,
      type: "artifact" as const,
      position: { x: artifact.x, y: artifact.y },
      width: artifact.w,
      height: artifact.h,
      zIndex: artifact.kind === "note" ? 10 : 0,
      ariaLabel: artifact.title,
      data,
    };
  });
}
