// Server snapshot -> React Flow nodes of 1 surface (the canvas or an open folder). The server is the truth, except what
// the user holds right now.
import type { Node } from "@xyflow/react";
import type { Artifact, Snapshot } from "../shared/model";

/** `inside` = cards of a folder. */
type CardData = { artifact: Artifact; inside?: readonly Artifact[] };
export type ArtifactNode = Node<CardData, "artifact" | "folder">;
export const NONE: ReadonlySet<string> = new Set();
type Surface = {
  folder?: string | null;
  /** Cards the user drags from another surface: they stay in the hand. */
  carried?: ReadonlySet<string>;
  /** Cards that already went somewhere else, only the server does not know yet. */
  away?: ReadonlySet<string>;
};

/** Every card reads these two: as new objects with the same content they would draw all cards again. */
export function keepSame(before: Snapshot, now: Snapshot): Snapshot {
  const kept = <T,>(old: T, next: T) => (JSON.stringify(old) === JSON.stringify(next) ? old : next);
  return { ...now, working: kept(before.working, now.working), comments: kept(before.comments, now.comments) };
}

const sameCards = (a: readonly Artifact[] = [], b: readonly Artifact[] = []) => a.length === b.length && a.every((c, i) => {
  const other = b[i];
  return c.id === other?.id && c.rev === other.rev && c.w === other.w && c.h === other.h;
});

export function mergeNodes(prev: readonly ArtifactNode[], snapshot: Snapshot, held: ReadonlySet<string>, { folder = null, carried = NONE, away = NONE }: Surface = {}): ArtifactNode[] {
  const before = new Map(prev.map((n) => [n.id, n]));
  const here = snapshot.artifacts.filter((a) => (a.parent === folder || carried.has(a.id)) && !away.has(a.id));
  return here.map((artifact) => {
    const old = before.get(artifact.id);
    const isFolder = artifact.kind === "folder";
    const inside = isFolder ? snapshot.artifacts.filter((a) => a.parent === artifact.id) : undefined;
    // Same content = the same data object, so a move of one card does not re-render (and reload) the others.
    const data = old && old.data.artifact.rev === artifact.rev && sameCards(old.data.inside, inside) ? old.data : { artifact, ...(inside && { inside }) };
    if (old && held.has(artifact.id)) return old.data === data ? old : { ...old, data, ariaLabel: artifact.title };
    if (old && old.data === data && old.position.x === artifact.x && old.position.y === artifact.y && old.width === artifact.w && old.height === artifact.h) return old;
    return {
      ...old,
      id: artifact.id,
      type: isFolder ? ("folder" as const) : ("artifact" as const),
      position: { x: artifact.x, y: artifact.y },
      width: artifact.w,
      height: artifact.h,
      zIndex: artifact.kind === "note" ? 10 : 0,
      ariaLabel: artifact.title,
      data,
    };
  });
}
