// What the user can do with cards: the right click on a card, a marked group and the empty canvas, and the bar at the top.
import { useReactFlow } from "@xyflow/react";
import { type MouseEvent, useState } from "react";
import { type Artifact, defaultSize, type Snapshot } from "../shared/model";
import { type Hit, type Location, pick } from "./anchors";
import type { useAnnotations } from "./Comments";
import { ContextMenu, type MenuItem } from "./ContextMenu";
import type { ArtifactNode } from "./nodes";
import { useSharing } from "./sharing";
import { copyLabel, endingOf } from "./take";
import type { useFiles } from "./useFiles";
import type { useOrganize } from "./useOrganize";
import type { useTake } from "./useTake";

/** Size of a new note. */
export const NOTE = defaultSize("note", "");

type Options = {
  snapshot: Snapshot | null;
  nodes: ArtifactNode[]; mark(is: (n: ArtifactNode) => boolean): void;
  /** The open folder and all folders of the canvas. */
  folder: string | null; folders: readonly Artifact[];
  editing: string | null; setEditing(id: string): void;
  setFull(id: string, versions?: boolean): void;
  go(folder: string | null): void;
  comments: ReturnType<typeof useAnnotations>;
  /** `middle` in canvas coordinates. */
  addNote(middle: { x: number; y: number }): Promise<void>;
  frame(ids?: string[]): void;
  files: Pick<ReturnType<typeof useFiles>, "choose" | "paste">;
  organize: ReturnType<typeof useOrganize>;
  take: ReturnType<typeof useTake>;
};
/** `ids` empty = the empty canvas. `part` = what lies under the pointer of 1 card, for a comment. `move` = the choice of a folder. */
type Menu = { x: number; y: number; ids: string[]; move?: boolean; part?: { at: Location; hit: Promise<Hit | null> } };

export function useCanvasMenu({ snapshot, nodes, mark, folder, folders, editing, setEditing, setFull, go, comments, addNote, frame, files, organize, take }: Options) {
  const flow = useReactFlow<ArtifactNode>();
  const [menu, setMenu] = useState<Menu | null>(null);
  const { choose } = useSharing();

  const show = (e: MouseEvent | globalThis.MouseEvent, on: readonly ArtifactNode[]) => {
    // The system menu has copy and paste for the text the user writes.
    if (!(e.target instanceof Element) || e.target.closest("textarea,input")) return;
    e.preventDefault();
    const [node] = on;
    const group = node?.selected ? nodes.filter((n) => n.selected) : on;
    if (node && !node.selected && !comments.mode) mark((n) => n.id === node.id);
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
  const itemsOf = ({ x, y, ids: asked, part, move }: Menu): MenuItem[] => {
    const mac = navigator.platform.startsWith("Mac");
    if (asked.length === 0) return [
      { label: "Add note here", run: () => noteAt({ x, y }) },
      { label: "Add a file…", run: () => files.choose(flow.screenToFlowPosition({ x, y })) },
      { label: "Paste", keys: mac ? "⌘V" : "Ctrl+V", run: () => void files.paste(flow.screenToFlowPosition({ x, y })) },
      ...(folder === null ? [{ label: "New folder here", run: () => void organize.group([], flow.screenToFlowPosition({ x, y })) }] : [{ label: "Back to the canvas", keys: "esc", run: () => go(null) }]),
      ...(all.length > 1 ? [{ label: "Select all", keys: mac ? "⌘A" : "Ctrl+A", run: () => mark(() => true) }, { label: "Tidy up", run: () => organize.tidyUp(all) }] : []),
      ...(folder === null && snapshot ? [{ label: "Use the canvas of another thread…", run: () => choose({ cards: snapshot.artifacts.filter((a) => a.kind !== "folder").length, shared: !!snapshot.others }) }] : []),
      { label: "Show whole canvas", run: () => frame() },
    ];
    // The agent may have deleted some of them since.
    const on = nodes.filter((n) => asked.includes(n.id));
    const [one] = on;
    if (!one) return [];
    const ids = on.map((n) => n.id);
    if (move) return moveItems(ids);
    const { artifact } = one.data;
    const { id, kind, kept } = artifact;
    const copy = copyLabel(artifact);
    const many = on.length > 1;
    const remove = { label: `Delete${many ? ` (${on.length})` : ""}`, keys: "⌫", danger: true, bar: true, run: () => organize.remove(ids) };
    if (kind === "folder" && !many) return [
      { label: "Open", keys: "↵", bar: true, run: () => go(id) },
      { label: "Rename", keys: "F2", bar: true, run: () => setEditing(id) },
      { label: "Take apart", keys: mac ? "⇧⌘G" : "Ctrl+Shift+G", run: () => organize.ungroup(id) },
      remove,
    ];
    const chooseFolder = (from?: HTMLElement) => {
      const r = from?.getBoundingClientRect();
      setMenu({ ids, move: true, ...(r ? { x: r.left, y: r.bottom + 6 } : { x, y }) });
    };
    const cards = on.map((n) => n.data.artifact).filter((a) => a.kind !== "folder");
    const withFolder = cards.length < on.length;
    return [
      ...(many ? [] : [
        ...(kind === "note" && editing !== id && !comments.mode ? [{ label: "Edit", run: () => setEditing(id) }] : []),
        { label: "Full view", ...(kind === "note" ? {} : { keys: "↵" }), bar: true, run: () => setFull(id) },
        ...(kept > 0 ? [{ label: "Versions", run: () => setFull(id, true) }] : []),
      ]),
      ...(part ? [{ label: "Comment", run: () => void comment(part) }] : []),
      ...(!many && copy ? [{ label: copy, keys: mac ? "⌘C" : "Ctrl+C", run: () => void take.copy(artifact) }] : []),
      ...(cards.length ? [{ label: `Download ${many ? `(${cards.length})` : endingOf(artifact)}`, run: () => void take.download(cards) }] : []),
      ...(withFolder ? [] : [
        ...(many ? [{ label: "New folder", keys: mac ? "⌘G" : "Ctrl+G", bar: true, run: () => void organize.group(ids) }] : []),
        { label: "Move to…", bar: true, run: chooseFolder },
      ]),
      ...(many ? [{ label: "Tidy up", bar: true, run: () => organize.tidyUp(ids) }] : []),
      { label: many ? "Show selection" : "Show whole card", run: () => frame(ids) },
      remove,
    ];
  };
  const selected = nodes.filter((n) => n.selected);
  /** The most used of the above for the marked cards. */
  const actions = () => (selected.length ? itemsOf({ x: 0, y: 0, ids: selected.map((n) => n.id) }).filter((i) => i.bar) : []);
  const items = menu ? itemsOf(menu) : [];
  return {
    open: show,
    actions,
    view: menu && items.length > 0
      ? <ContextMenu key={`${menu.x},${menu.y},${menu.move}`} at={menu} label={menu.move ? "Move to" : menu.ids.length ? "Card" : "Canvas"} items={items} onClose={() => setMenu(null)} />
      : null,
  };
}
