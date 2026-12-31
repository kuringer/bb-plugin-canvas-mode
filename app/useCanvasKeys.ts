// Keys on the canvas. The full view has its own, only undo and Escape are common.
import { type RefObject, useCallback, useEffect, useRef } from "react";
import type { ArtifactNode } from "./nodes";
import type { Finder } from "./useFind";
import type { LinkActions } from "./useLinks";
import type { useOrganize } from "./useOrganize";

export type Tool = "select" | "hand" | "comment";

type Key = Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "repeat" | "target">;
type Options = {
  root: RefObject<HTMLElement | null>;
  selected: readonly ArtifactNode[];
  /** The open folder. */
  folder: string | null;
  full: boolean;
  /** The note or the folder name the user writes. */
  editing: string | null;
  tool: Tool;
  pick(tool: Tool): void;
  mark(is: (n: ArtifactNode) => boolean): void;
  setEditing(id: string | null): void;
  setFull(id: string | null): void;
  /** One step back from an older version, false = there is none. */
  back(): boolean;
  go(folder: string | null): void;
  organize: ReturnType<typeof useOrganize>;
  links: Pick<LinkActions, "press">;
  find: Pick<Finder, "open" | "away" | "start" | "back">;
  /** Copies the only card the user is at. False = there is none, or it has nothing to copy. */
  copy(): boolean;
  /** False = there is nothing to undo. */
  undo(): boolean;
};

/** A letter is a shortcut only on the canvas itself: bb's menus and fields take letters too, some of them from a portal. The list of versions does not. */
export const takesLetter = (t: EventTarget | null, root: Element | null) => t instanceof Element && (t === document.body || !!root?.contains(t))
  && !t.closest("input:not([type=range]),textarea,select,[contenteditable],[role=textbox],[role=menu],[role=listbox]:not(.p-version-list)");

/** Hand and Space put the pane above the cards. React Flow still handles the drag. */
export function useHand(root: RefObject<HTMLElement | null>, full: boolean, hand: boolean) {
  useEffect(() => {
    const el = root.current;
    if (!el || full) return;
    const controller = new AbortController();
    const options = { capture: true, signal: controller.signal };
    let space = false, down = false;
    const cursor = () => {
      if (down || space || hand) el.dataset.hand = down ? "down" : "ready";
      else delete el.dataset.hand;
    };
    cursor();
    // React Flow clears the selection on a pane click. A hand never changes it.
    const block = (e: MouseEvent) => {
      if (el.dataset.hand && e.target instanceof Element && e.target.closest(".react-flow")) e.stopPropagation();
    };
    el.addEventListener("click", block, options);
    el.addEventListener("dblclick", block, options);
    window.addEventListener("keydown", (e) => {
      const t = e.target;
      if (e.code !== "Space" || e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || !(t instanceof Element)) return;
      if (t === document.body ? !el.matches(":hover") : !el.contains(t)) return;
      if (t.closest("input,textarea,select,button,a,video[controls],[contenteditable],[role=textbox],[role=menu],[role=button]:not(.react-flow__node)")) return;
      e.preventDefault();
      e.stopPropagation();
      space = true;
      cursor();
    }, options);
    window.addEventListener("keyup", (e) => {
      if (e.code === "Space") { space = false; cursor(); }
    }, options);
    el.addEventListener("pointerdown", (e) => {
      if (!(e.target instanceof Element && e.target.closest(".react-flow"))) return;
      if (e.button === 1 || ((space || hand) && e.button === 0)) { down = true; cursor(); }
    }, options);
    const release = () => { down = false; cursor(); };
    window.addEventListener("pointerup", release, options);
    window.addEventListener("pointercancel", release, options);
    // The button may come up outside the window. React Flow then never hears of it and keeps panning.
    const lost = () => {
      if (down) window.dispatchEvent(new MouseEvent("mouseup", { view: window }));
      release();
    };
    window.addEventListener("pointermove", (e) => { if (down && !e.buttons) lost(); }, options);
    // Captured, a blur of any element passes here too.
    window.addEventListener("blur", (e) => { if (e.target === window) { space = false; lost(); } }, options);
    return () => { controller.abort(); delete el.dataset.hand; };
  }, [root, full, hand]);
}

/** `press` says false for a key it does not know. `own` = the user clicked or focused something on the canvas. */
export function useCanvasKeys({ root, selected, folder, full, editing, tool, pick, mark, setEditing, setFull, back, go, organize, links, find, copy, undo }: Options) {
  /** Selected before the search: Escape on the way back leaves it, the button says so. */
  const held = useRef("");
  if (!find.away) held.current = selected.map((n) => n.id).join();
  const press = (e: Key): boolean => {
    const target = e.target as HTMLElement;
    if (target.closest("textarea,input:not([type=range]),[contenteditable=true],[role=menu]")) return false;
    const mod = e.metaKey || e.ctrlKey;
    const key = e.key.toLowerCase();
    if (mod && key === "z" && !e.shiftKey && undo()) return true;
    // Words marked anywhere on the page are what the user copies.
    if (mod && key === "c" && !e.shiftKey && !e.altKey && tool !== "comment" && takesLetter(e.target, root.current) && !target.closest(".p-dock") && (getSelection()?.isCollapsed ?? true)) return !e.repeat && copy();
    if (full) {
      if (e.key !== "Escape") return false;
      if (tool === "comment") pick("select");
      else if (!back()) setFull(null);
      return true;
    }
    // The answer at a pin has the focus: Enter and Delete are not for the card behind it.
    if (target.closest(".p-comment-pop")) return false;
    if (links.press(e)) return true;
    const ids = selected.map((n) => n.id);
    const [one] = selected;
    if (e.key === "Escape") {
      if (editing) setEditing(null);
      else if (find.open) find.back();
      else if (ids.length && !(find.away && ids.join() === held.current)) mark(() => false);
      else if (tool !== "select") pick("select");
      else if (find.away) find.back();
      else if (folder !== null) go(null);
      else return false;
      return true;
    }
    if ((key === "v" || key === "s" || key === "h") && !mod && !e.shiftKey && !e.altKey && takesLetter(e.target, root.current)) {
      if (!e.repeat) pick(key === "h" ? "hand" : "select");
      return true;
    }
    if (tool === "comment") return false;
    if (mod && key === "a") mark(() => true);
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
  const owned = useRef(true);
  const own = useCallback(() => { owned.current = true; }, []);
  const latest = useRef(press);
  latest.current = press;
  const toFind = useRef(find.start);
  toFind.current = find.start;
  useEffect(() => {
    // Runs before React's handlers.
    const elsewhere = () => { owned.current = false; };
    const key = (e: KeyboardEvent) => { if (owned.current && e.target === document.body && !e.defaultPrevented && latest.current(e)) e.preventDefault(); };
    window.addEventListener("pointerdown", elsewhere, true);
    window.addEventListener("focusin", elsewhere, true);
    // Also from the message and from other fields of the canvas. Taken before bb and the browser open their own search;
    // over bb's messages and outside of the canvas it stays theirs.
    const seek = (e: KeyboardEvent) => {
      const mac = navigator.platform.startsWith("Mac");
      if (e.key.toLowerCase() !== "f" || e.isComposing || e.altKey || e.shiftKey || (mac ? !e.metaKey || e.ctrlKey : !e.ctrlKey || e.metaKey)) return;
      const t = e.target;
      const mine = t === document.body ? owned.current : t instanceof Element && root.current?.contains(t) && !t.closest(".p-timeline");
      if (!mine) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) toFind.current();
    };
    window.addEventListener("keydown", key);
    window.addEventListener("keydown", seek, true);
    return () => {
      window.removeEventListener("pointerdown", elsewhere, true);
      window.removeEventListener("focusin", elsewhere, true);
      window.removeEventListener("keydown", key);
      window.removeEventListener("keydown", seek, true);
    };
  }, [root]);
  return { press, own };
}
