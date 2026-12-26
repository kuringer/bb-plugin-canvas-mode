// Pictures, sounds and videos the user brings: dropped on the canvas, pasted, or chosen from the menu. Each becomes a card.
import { useReactFlow, ViewportPortal } from "@xyflow/react";
import { type Dispatch, type RefObject, type SetStateAction, useCallback, useEffect, useRef, useState } from "react";
import { cardSize, FILES_MAX, MIME } from "../shared/files";
import type { Box } from "../shared/model";
import type { CardActions } from "./ArtifactCard";
import { type Client, useHost } from "./host";
import type { ArtifactNode } from "./nodes";
import { sortOut, upload } from "./upload";
import { takesLetter } from "./useCanvasKeys";
import type { usePlaces } from "./usePlaces";
import type { useUndo } from "./useUndo";
import "./files.css";

type Point = { x: number; y: number };
/** A card that waits for its file. */
type Coming = Box & { key: string; name: string; part: number; surface: string | null };
type Options = {
  client: Client;
  threadId: string;
  folder: RefObject<string | null>;
  /** Files come only to the canvas itself, not to a card in the full view. */
  off: boolean;
  root: RefObject<HTMLElement | null>;
  /** The middle of what the user sees, in canvas coordinates. */
  middle(): Point;
  /** The user has just worked here: the view stays. */
  touch(): void;
  setNodes: Dispatch<SetStateAction<ArtifactNode[]>>;
  run: ReturnType<typeof usePlaces>["run"];
  undo: ReturnType<typeof useUndo>;
  offerSave: CardActions["offerSave"];
  say(text: string, action?: string, run?: () => void): void;
  fail(what: string): (e: unknown) => false;
};
const GAP = 20;
const STEP = 24;
const count = (n: number) => (n === 1 ? "The file is" : `${n} files are`);

/** Places for cards of these sizes: rows as wide as high, the first card in the middle of `at`. */
function placesFor(sizes: readonly { w: number; h: number }[], at: Point, taken: readonly Point[]): Box[] {
  const [first] = sizes;
  if (!first) return [];
  const start = { x: Math.round(at.x - first.w / 2), y: Math.round(at.y - first.h / 2) };
  // A second paste must not hide the first card. The middle moves a little with the height of the message box.
  while (taken.some((t) => Math.abs(t.x - start.x) < STEP && Math.abs(t.y - start.y) < 2 * STEP)) { start.x += STEP; start.y += STEP; }
  const inRow = sizes.length <= 4 ? 4 : Math.ceil(Math.sqrt(sizes.length));
  let { x, y } = start, high = 0;
  return sizes.map((size, i) => {
    if (i && i % inRow === 0) { x = start.x; y += high + GAP; high = 0; }
    const place = { x, y, ...size };
    x += size.w + GAP;
    high = Math.max(high, size.h);
    return place;
  });
}

export function useFiles({ client, threadId, folder, off, root, middle, touch, setNodes, run, undo, offerSave, say, fail }: Options) {
  const { uploadUrl } = useHost();
  const flow = useReactFlow<ArtifactNode>();
  const [coming, setComing] = useState<Coming[]>([]);

  const add = useCallback(async (files: readonly File[], at: Point, pasted = false) => {
    if (!files.length) return;
    touch();
    const surface = folder.current;
    const over = files.length > FILES_MAX ? [`Only the first ${FILES_MAX} files were taken.`] : [];
    // The message to the agent waits for the files, so that it hears about them.
    let ready = () => {};
    const wait = new Promise<boolean>((done) => { ready = () => done(true); });
    const release = offerSave("files", () => wait);
    try {
      const { taken, refused } = await sortOut(files.slice(0, FILES_MAX), pasted);
      const rest = [...refused.slice(0, 2), ...(refused.length > 2 ? [`${refused.length - 2} more cannot be shown.`] : []), ...over].join(" ");
      if (!taken.length) return say(rest);
      const places = placesFor(taken.map((t) => cardSize(t.kind, t.pixels)), at, flow.getNodes().map((n) => n.position));
      const cards = taken.map((t, i) => ({ ...t, ...places[i] as Box, key: crypto.randomUUID() as string }));
      const mine = new Set(cards.map((c) => c.key));
      setComing((all) => [...all, ...cards.map(({ key, name, x, y, w, h }) => ({ key, name, x, y, w, h, part: 0, surface }))]);
      const ids: string[] = [];
      const done = (async () => {
        const uploads: string[] = [];
        // One after another: a slow connection shows the first card sooner.
        for (const { file, key } of cards) uploads.push(await upload(file, uploadUrl, (part) => setComing((all) => all.map((c) => (c.key === key ? { ...c, part } : c)))));
        await run(async () => {
          const made = await client.call("addFiles", { threadId, parent: surface, files: cards.map(({ name, pixels, x, y, w, h }, i) => ({ upload: uploads[i] as string, name, x, y, w, h, ...(pixels ? { pixels } : {}) })) });
          ids.push(...made.ids);
          return made.snapshot;
        });
        if (folder.current === surface) setNodes((prev) => prev.map((n) => (!!n.selected === ids.includes(n.id) ? n : { ...n, selected: ids.includes(n.id) })));
        return true;
      })().catch(fail(cards.length === 1 ? "The file was not added" : "The files were not added")).finally(() => setComing((all) => all.filter((c) => !mine.has(c.key))));
      const [only] = cards;
      undo.push({ ids, done, surface, late: true, back: () => run(() => client.call("remove", { threadId, ids })) }, `${cards.length === 1 && only ? `${only.name} is` : count(cards.length)} on the canvas. ${rest}`.trim());
      await done;
    } finally {
      ready();
      release();
    }
  }, [client, threadId, folder, flow, touch, setNodes, run, undo, offerSave, say, fail, uploadUrl]);

  // The browser gives pasted files only with the key itself.
  const latest = useRef({ add, off, middle });
  latest.current = { add, off, middle };
  /** The last press or focus was on the canvas: with the focus on nothing the paste belongs to it. */
  const here = useRef(true);
  useEffect(() => {
    const controller = new AbortController();
    const options = { capture: true, signal: controller.signal };
    const at = (e: Event) => { here.current = e.target instanceof Node && !!root.current?.contains(e.target); };
    window.addEventListener("pointerdown", at, options);
    window.addEventListener("focusin", at, options);
    window.addEventListener("paste", (e) => {
      const files = Array.from(e.clipboardData?.files ?? []);
      const { target } = e;
      if (!files.length || latest.current.off || !takesLetter(target, root.current) || (target === document.body && !here.current)) return;
      // The message takes files as attachments.
      if ((target as Element).closest(".p-dock")) return;
      e.preventDefault();
      e.stopPropagation();
      void latest.current.add(files, latest.current.middle(), true);
    }, options);
    return () => controller.abort();
  }, [root]);

  /** The file dialog of the system. */
  const choose = useCallback((to: Point) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.accept = Object.values(MIME).flatMap(Object.keys).join();
    input.onchange = () => void add(Array.from(input.files ?? []), to);
    input.click();
  }, [add]);
  /** From the menu the page can ask only for a picture, not for a copied file. */
  const paste = useCallback(async (to: Point) => {
    const files: File[] = [];
    try {
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((t) => t in ENDING);
        if (type) files.push(new File([await item.getType(type)], `image${ENDING[type]}`, { type }));
      }
    } catch {
      // Not allowed, or nothing the page may read: the same answer.
    }
    if (files.length) return add(files, to, true);
    say(`No picture to paste. For a copied file press ${navigator.platform.startsWith("Mac") ? "⌘V" : "Ctrl+V"}.`);
  }, [add, say]);
  return { add, choose, paste, coming };
}
const ENDING: Record<string, string> = Object.fromEntries(Object.entries(MIME.image).map(([ext, mime]) => [mime, ext]));

/** Cards on their way, on the place where they will lie. */
export function ComingCards({ coming, folder }: { coming: readonly Coming[]; folder: string | null }) {
  const here = coming.filter((c) => c.surface === folder);
  if (!here.length) return null;
  return (
    <ViewportPortal>
      {here.map((c) => (
        <div key={c.key} className="p-coming" role="progressbar" aria-label={`Copying ${c.name}`} aria-valuenow={Math.round(c.part * 100)} style={{ transform: `translate(${c.x}px, ${c.y}px)`, width: c.w, height: c.h }}>
          <span>{c.name}</span>
          <i style={{ transform: `scaleX(${c.part})` }} />
        </div>
      ))}
    </ViewportPortal>
  );
}

/** Takes files dragged from the computer. It keeps the pointer to itself: the canvas would draw again with its every move. */
export function FileDrop({ root, off, add }: { root: RefObject<HTMLElement | null>; off: boolean; add: ReturnType<typeof useFiles>["add"] }) {
  const flow = useReactFlow();
  const [over, setOver] = useState<Point & { n: number } | null>(null);
  const latest = useRef({ add, off });
  latest.current = { add, off };
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const mine = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes("Files")) return false;
      // bb's composer takes them as attachments.
      if (e.target instanceof Element && e.target.closest(".p-dock")) { setOver(null); return false; }
      e.preventDefault();
      e.stopPropagation();
      if (!latest.current.off) return true;
      e.dataTransfer.dropEffect = "none";
      return false;
    };
    const move = (e: DragEvent) => {
      if (!mine(e) || !e.dataTransfer) return;
      e.dataTransfer.dropEffect = "copy";
      const area = el.getBoundingClientRect();
      setOver({ x: e.clientX - area.left, y: e.clientY - area.top, n: e.dataTransfer.items.length });
    };
    el.addEventListener("dragenter", move, options);
    el.addEventListener("dragover", move, options);
    el.addEventListener("dragleave", (e) => { if (!(e.relatedTarget instanceof Node && el.contains(e.relatedTarget))) setOver(null); }, options);
    el.addEventListener("drop", (e) => {
      setOver(null);
      if (mine(e)) void latest.current.add(Array.from(e.dataTransfer?.files ?? []), flow.screenToFlowPosition({ x: e.clientX, y: e.clientY }));
    }, options);
    return () => controller.abort();
  }, [root, flow]);
  if (!over) return null;
  return (
    <div className="p-files-over" aria-hidden>
      <div style={{ left: over.x, top: over.y }}>{over.n > 1 ? `Drop ${over.n} files here` : "Drop it here"}</div>
    </div>
  );
}
