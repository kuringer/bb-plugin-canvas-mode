// What the right click offers on a card, on a marked group and on the empty canvas.
import { useReactFlow } from "@xyflow/react";
import { type Dispatch, type MouseEvent, type SetStateAction, useState } from "react";
import { type Hit, type Location, pick } from "./anchors";
import type { useAnnotations } from "./Comments";
import { ContextMenu } from "./ContextMenu";
import type { ArtifactNode } from "./nodes";

/** Size of a new note. */
export const NOTE = { w: 220, h: 96 };

type Options = {
  nodes: ArtifactNode[]; setNodes: Dispatch<SetStateAction<ArtifactNode[]>>;
  open: string | null; setOpen(id: string): void;
  comments: ReturnType<typeof useAnnotations>;
  /** `middle` in canvas coordinates. */
  addNote(middle: { x: number; y: number }): Promise<void>;
  frame(ids?: string[]): void;
  remove(gone: readonly ArtifactNode[]): void;
};
/** `ids` empty = the empty canvas. `part` = what lies under the pointer of 1 card, for a comment. */
type Menu = { x: number; y: number; ids: string[]; part?: { at: Location; hit: Promise<Hit | null> } };

export function useCanvasMenu({ nodes, setNodes, open, setOpen, comments, addNote, frame, remove }: Options) {
  const flow = useReactFlow<ArtifactNode>();
  const [menu, setMenu] = useState<Menu | null>(null);

  const show = (e: MouseEvent | globalThis.MouseEvent, on: readonly ArtifactNode[]) => {
    // The system menu has copy and paste for the text the user writes.
    if (!(e.target instanceof Element) || e.target.closest("textarea")) return;
    e.preventDefault();
    const [node] = on;
    const group = node?.selected ? nodes.filter((n) => n.selected) : on;
    if (node && !node.selected && !comments.mode) setNodes((prev) => prev.map((n) => ({ ...n, selected: n.id === node.id })));
    const card = e.target.closest<HTMLElement>("article");
    const at = node && card && group.length === 1 ? { card, artifact: node.data.artifact } : null;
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
  const itemsOf = ({ x, y, ids, part }: Menu) => {
    if (ids.length === 0) return [
      { label: "Add note here", run: () => noteAt({ x, y }) },
      { label: "Show whole canvas", run: () => frame() },
    ];
    // The agent may have deleted some of them since.
    const on = nodes.filter((n) => ids.includes(n.id));
    const [one] = on;
    if (!one) return [];
    const { id, kind } = one.data.artifact;
    const many = on.length > 1;
    const opens = !many && open !== id && !comments.mode && (kind === "page" || kind === "note");
    return [
      ...(opens ? [{ label: kind === "note" ? "Edit" : "Interact with page", run: () => setOpen(id) }] : []),
      ...(part ? [{ label: "Comment", run: () => void comment(part) }] : []),
      { label: many ? "Show selection" : "Show whole card", run: () => frame(on.map((n) => n.id)) },
      { label: `Delete${many ? ` (${on.length})` : ""}`, keys: "⌫", danger: true, run: () => remove(on) },
    ];
  };
  const items = menu ? itemsOf(menu) : [];
  return {
    open: show,
    view: menu && items.length > 0
      ? <ContextMenu key={`${menu.x},${menu.y}`} at={menu} label={menu.ids.length ? "Card" : "Canvas"} items={items} onClose={() => setMenu(null)} />
      : null,
  };
}
