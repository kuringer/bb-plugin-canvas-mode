// The start and the end of a drag of cards: what the place of the drop means.
import type { RefObject } from "react";
import type { ArtifactNode } from "./nodes";
import type { useDrop } from "./useDrop";
import type { useOrganize } from "./useOrganize";
import type { usePlaces } from "./usePlaces";

type Point = { clientX: number; clientY: number };
type Options = {
  drop: ReturnType<typeof useDrop>;
  places: ReturnType<typeof usePlaces>;
  organize: ReturnType<typeof useOrganize>;
  /** The open folder, null = the canvas. */
  folder: RefObject<string | null>;
  go(folder: string | null): void;
};

export function useCardDrag({ drop, places, organize, folder, go }: Options) {
  const { gesture, save } = places;
  // Only what the gesture changed: a size the agent sets during a drag stays.
  const placeOf = (n: ArtifactNode) => ({ id: n.id, x: n.position.x, y: n.position.y });
  const startDrag = (e: Point | { touches: { item(i: number): Point | null } }, moved: ArtifactNode[]) => {
    gesture(moved.map((n) => n.id));
    const at = "touches" in e ? e.touches.item(0) : e;
    const cards = moved.map(({ data: { artifact }, width, height }) => ({ ...artifact, w: width ?? artifact.w, h: height ?? artifact.h }));
    drop.start(cards, { x: at?.clientX ?? 0, y: at?.clientY ?? 0 });
  };
  const stopDrag = (moved: ArtifactNode[]) => {
    const end = drop.end();
    const ids = moved.map((n) => n.id);
    if (!end || ids.length === 0) return;
    const { target, from } = end;
    if (end.cancelled) {
      places.drop();
      if (folder.current !== from) go(from);
    } else if (!target) {
      if (folder.current === from) save(moved.map(placeOf));
      else places.arrange(moved.map((n) => ({ ...placeOf(n), parent: folder.current })), folder.current === null ? "Moved to the canvas" : "Moved to the folder");
    } else if (target.kind === "trash") organize.remove(ids);
    else if (target.kind === "new") void organize.group(ids);
    else organize.moveTo(ids, target.kind === "folder" ? target.id : null);
  };
  return { startDrag, stopDrag };
}
