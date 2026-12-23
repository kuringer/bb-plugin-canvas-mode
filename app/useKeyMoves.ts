// Cards moved by the arrow keys: React Flow moves them without any drag event. A held key is one move, saved when it goes up.
import type { OnNodesChange } from "@xyflow/react";
import { type KeyboardEvent, useCallback, useEffect, useRef } from "react";
import type { ArtifactNode } from "./nodes";

export function useKeyMoves({ onNodesChange, hold, save }: {
  onNodesChange: OnNodesChange<ArtifactNode>;
  /** From now on the snapshots of the server do not move these cards. */
  hold(ids: string[]): void;
  save(moved: { id: string; x: number; y: number }[]): void;
}) {
  /** Cards the keys move right now. */
  const moving = useRef<Map<string, { x: number; y: number }> | null>(null);
  const moveNodes = useCallback<OnNodesChange<ArtifactNode>>((changes) => {
    const moves = moving.current;
    if (moves) {
      const now = changes.getByType("position").flatMap((c) => (c.position ? [{ id: c.id, ...c.position }] : []));
      hold(now.filter((c) => !moves.has(c.id)).map((c) => c.id));
      for (const { id, x, y } of now) moves.set(id, { x, y });
    }
    onNodesChange(changes);
  }, [onNodesChange, hold]);
  useEffect(() => {
    const end = () => {
      const moves = moving.current;
      moving.current = null;
      if (moves?.size) save([...moves].map(([id, at]) => ({ id, ...at })));
    };
    window.addEventListener("keyup", end);
    window.addEventListener("blur", end);
    return () => {
      window.removeEventListener("keyup", end);
      window.removeEventListener("blur", end);
      end();
    };
  }, [save]);
  const onKeyDownCapture = (e: KeyboardEvent) => {
    if (e.key.startsWith("Arrow") && (e.target as HTMLElement).classList.contains("react-flow__node")) moving.current ??= new Map();
  };
  return { moveNodes, onKeyDownCapture };
}
