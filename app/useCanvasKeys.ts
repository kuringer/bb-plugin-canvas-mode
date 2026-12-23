// Keys on the canvas. The full view has its own, only undo and Escape are common.
import { type Dispatch, type SetStateAction, useCallback, useEffect, useRef } from "react";
import type { ArtifactNode } from "./nodes";
import type { useOrganize } from "./useOrganize";

type Key = Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "shiftKey" | "target">;
type Options = {
  selected: readonly ArtifactNode[];
  /** The open folder. */
  folder: string | null;
  full: boolean;
  /** The note or the folder name the user writes. */
  editing: string | null;
  commenting: boolean;
  setNodes: Dispatch<SetStateAction<ArtifactNode[]>>;
  setEditing(id: string | null): void;
  setFull(id: string | null): void;
  go(folder: string | null): void;
  organize: ReturnType<typeof useOrganize>;
  /** False = there is nothing to undo. */
  undo(): boolean;
};

/** `press` says false for a key it does not know. `own` = the user clicked or focused something on the canvas. */
export function useCanvasKeys({ selected, folder, full, editing, commenting, setNodes, setEditing, setFull, go, organize, undo }: Options) {
  const press = (e: Key): boolean => {
    const target = e.target as HTMLElement;
    const mod = e.metaKey || e.ctrlKey;
    const key = e.key.toLowerCase();
    if (mod && key === "z" && !e.shiftKey && undo()) return true;
    if (full) {
      if (e.key !== "Escape") return false;
      setFull(null);
      return true;
    }
    const ids = selected.map((n) => n.id);
    const [one] = selected;
    if (e.key === "Escape") {
      if (editing) setEditing(null);
      else if (ids.length) setNodes((prev) => prev.map((n) => (n.selected ? { ...n, selected: false } : n)));
      else if (folder !== null) go(null);
      else return false;
      return true;
    }
    if (commenting) return false;
    if (mod && key === "a") setNodes((prev) => prev.map((n) => ({ ...n, selected: true })));
    else if (mod && key === "g" && e.shiftKey && one?.type === "folder" && ids.length === 1) organize.ungroup(one.id);
    else if (mod && key === "g" && !e.shiftKey && one && !selected.some((n) => n.type === "folder")) void organize.group(ids);
    else if (e.key === "F2" && one?.type === "folder" && ids.length === 1) setEditing(one.id);
    else if (e.key === "Enter" && !mod && one && ids.length === 1 && !target.closest("button,a")) {
      if (one.type === "folder") go(one.id);
      else if (one.data.artifact.kind === "note") setEditing(one.id);
      else setFull(one.id);
    } else return false;
    return true;
  };
  // The button or the field that had the focus is gone: the key comes to the body, but it belongs to the canvas,
  // unless the last click or focus was elsewhere in bb. React also sends the events of the canvas's menus and dialogs to `own`.
  const owned = useRef(false);
  const own = useCallback(() => { owned.current = true; }, []);
  const latest = useRef(press);
  latest.current = press;
  useEffect(() => {
    // Runs before React's handlers.
    const elsewhere = () => { owned.current = false; };
    const key = (e: KeyboardEvent) => { if (owned.current && e.target === document.body && !e.defaultPrevented && latest.current(e)) e.preventDefault(); };
    window.addEventListener("pointerdown", elsewhere, true);
    window.addEventListener("focusin", elsewhere, true);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointerdown", elsewhere, true);
      window.removeEventListener("focusin", elsewhere, true);
      window.removeEventListener("keydown", key);
    };
  }, []);
  return { press, own };
}
