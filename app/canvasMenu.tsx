// What the user can do with cards: the right click on a card, a marked group and the empty canvas, and the bar at the top.
import { useReactFlow } from "@xyflow/react";
import { type Dispatch, type MouseEvent, type SetStateAction, useState } from "react";
import type { Artifact } from "../shared/model";
import { type Hit, type Location, pick } from "./anchors";
import type { useAnnotations } from "./Comments";
import { ContextMenu, type MenuItem } from "./ContextMenu";
import type { ArtifactNode } from "./nodes";
import type { Action } from "./TopBar";
import type { useOrganize } from "./useOrganize";

/** Size of a new note. */
export const NOTE = { w: 220, h: 96 };

type Options = {
  nodes: ArtifactNode[]; setNodes: Dispatch<SetStateAction<ArtifactNode[]>>;
  /** The open folder and all folders of the canvas. */
  folder: string | null; folders: readonly Artifact[];
  open: string | null; setOpen(id: string): void;
  setFull(id: string): void;
  go(folder: string | null): void;
  comments: ReturnType<typeof useAnnotations>;
  /** `middle` in canvas coordinates. */
  addNote(middle: { x: number; y: number }): Promise<void>;
  frame(ids?: string[]): void;
  organize: ReturnType<typeof useOrganize>;
};
/** `ids` empty = the empty canvas. `part` = what lies under the pointer of 1 card, for a comment. `move` = the choice of a folder. */
type Menu = { x: number; y: number; ids: string[]; move?: boolean; part?: { at: Location; hit: Promise<Hit | null> } };

export function useCanvasMenu({ nodes, setNodes, folder, folders, open, setOpen, setFull, go, comments, addNote, frame, organize }: Options) {
  const flow = useReactFlow<ArtifactNode>();
  const [menu, setMenu] = useState<Menu | null>(null);

  const show = (e: MouseEvent | globalThis.MouseEvent, on: readonly ArtifactNode[]) => {
    // The system menu has copy and paste for the text the user writes.
    if (!(e.target instanceof Element) || e.target.closest("textarea,input")) return;
    e.preventDefault();
    const [node] = on;
    const group = node?.selected ? nodes.filter((n) => n.selected) : on;
    if (node && !node.selected && !comments.mode) setNodes((prev) => prev.map((n) => ({ ...n, selected: n.id === node.id })));
    const card = e.target.closest<HTMLElement>("article");
    const at = node && node.type !== "folder" && card && group.length === 1 ? { card, artifact: node.data.artifact } : null;
    const { clientX: x, clientY: y } = e;
    setMenu({ x, y, ids: group.map((n) => n.id), ...(at ? { part: { at, hit: pick(at, e.target, { x, y }) } } : {}) });
  };
  const comment = async ({ at, hit }: NonNullable<Menu["part"]>) => {
    const found = await hit;
    if (found && at.card.isConnected) comments.add(at, found);
    // The head of a card has no part: the user picks one.
    else if (!comments.mode) comments.toggle();
  };
  const noteAt = (corner: { x: number; y: number }) => {
    if (comments.mode) comments.toggle();
    const { x, y } = flow.screenToFlowPosition(corner);
    void addNote({ x: x + NOTE.w / 2, y: y + NOTE.h / 2 });
  };
  const all = nodes.map((n) => n.id);
  const moveItems = (ids: string[]): MenuItem[] => [
    ...(folder === null ? [] : [{ label: "Canvas", run: () => organize.moveTo(ids, null) }]),
    ...folders.filter((f) => f.id !== folder).map((f) => ({ id: f.id, label: f.title, run: () => organize.moveTo(ids, f.id) })),
    { label: "New folder", run: () => void organize.group(ids) },
  ];
  const itemsOf = ({ x, y, ids, part, move }: Menu): MenuItem[] => {
    if (ids.length === 0) return [
      { label: "Add note here", run: () => noteAt({ x, y }) },
      ...(folder === null ? [{ label: "New folder here", run: () => void organize.group([], flow.screenToFlowPosition({ x, y })) }] : [{ label: "Back to the canvas", keys: "esc", run: () => go(null) }]),
      ...(all.length > 1 ? [{ label: "Tidy up", run: () => organize.tidyUp(all) }] : []),
      { label: "Show whole canvas", run: () => frame() },
    ];
    // The agent may have deleted some of them since.
    const on = nodes.filter((n) => ids.includes(n.id));
    const [one] = on;
    if (!one) return [];
    const now = on.map((n) => n.id);
    if (move) return moveItems(now);
    const { id, kind } = one.data.artifact;
    const many = on.length > 1;
    const last = { label: `Delete${many ? ` (${on.length})` : ""}`, keys: "⌫", danger: true, run: () => organize.remove(now) };
    if (kind === "folder" && !many) return [
      { label: "Open", keys: "↵", run: () => go(id) },
      { label: "Rename", keys: "F2", run: () => setOpen(id) },
      { label: "Take apart", keys: "⇧⌘G", run: () => organize.ungroup(id) },
      last,
    ];
    const withFolder = on.some((n) => n.type === "folder");
    return [
      ...(many ? [] : [
        ...(kind === "note" && open !== id && !comments.mode ? [{ label: "Edit", run: () => setOpen(id) }] : []),
        { label: "Full view", ...(kind === "note" ? {} : { keys: "↵" }), run: () => setFull(id) },
      ]),
      ...(part ? [{ label: "Comment", run: () => void comment(part) }] : []),
      ...(withFolder ? [] : [
        ...(many ? [{ label: "New folder", keys: "⌘G", run: () => void organize.group(now) }] : []),
        { label: "Move to…", run: () => setMenu({ x, y, ids: now, move: true }) },
      ]),
      ...(many ? [{ label: "Tidy up", run: () => organize.tidyUp(now) }] : []),
      { label: many ? "Show selection" : "Show whole card", run: () => frame(now) },
      last,
    ];
  };
  const selected = nodes.filter((n) => n.selected);
  /** The most used of the above for the marked cards. */
  const actions = (): Action[] => {
    const ids = selected.map((n) => n.id);
    const [one] = selected;
    if (!one) return [];
    const { id } = one;
    const many = ids.length > 1;
    const last = { label: `Delete${many ? ` (${ids.length})` : ""}`, danger: true, run: () => organize.remove(ids) };
    if (one.type === "folder" && !many) return [{ label: "Open", run: () => go(id) }, { label: "Rename", run: () => setOpen(id) }, last];
    const move = (from: HTMLElement) => {
      const r = from.getBoundingClientRect();
      setMenu({ x: r.left, y: r.bottom + 6, ids, move: true });
    };
    return [
      ...(many ? [] : [{ label: "Full view", run: () => setFull(id) }]),
      ...(selected.some((n) => n.type === "folder") ? [] : [
        ...(many ? [{ label: "New folder", run: () => void organize.group(ids) }] : []),
        { label: "Move to…", run: move },
      ]),
      ...(many ? [{ label: "Tidy up", run: () => organize.tidyUp(ids) }] : []),
      last,
    ];
  };
  const items = menu ? itemsOf(menu) : [];
  return {
    open: show,
    actions,
    view: menu && items.length > 0
      ? <ContextMenu key={`${menu.x},${menu.y},${menu.move}`} at={menu} label={menu.move ? "Move to" : menu.ids.length ? "Card" : "Canvas"} items={items} onClose={() => setMenu(null)} />
      : null,
  };
}
