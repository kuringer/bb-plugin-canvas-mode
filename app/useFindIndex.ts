// The texts of all cards, read in short steps while the search is open, so that nothing on the screen waits for them.
import { useEffect, useRef, useState } from "react";
import type { Artifact, Snapshot } from "../shared/model";
import { docsOf, partOf, textOf } from "./findDocs";
import type { Painter } from "./findPaint";
import type { Doc, Part } from "./findText";
import { afterPaint } from "./motion";
import { readPage } from "./pageBridge";

/** `live` = read from the drawn card. */
export type Known = Map<string, { n: number; part: Part; live: boolean }>;

/** 1 step of reading blocks the page no longer than this. */
const STEP_MS = 8;
const TELL_MS = 80;
/** A page that does not answer is known by its source. */
const PAGE_MS = 1500;
const PAGES = 6;

const pause = () => new Promise((done) => setTimeout(done));

/** `known` outlives the search: the next one starts with it. */
export function useFindIndex(snapshot: Snapshot | null, folder: string | null, painter: Painter, known: Known) {
  const [state, setState] = useState<{ docs: Doc[]; ready: boolean }>({ docs: [], ready: false });
  const began = useRef(false);
  useEffect(() => {
    if (!snapshot) return;
    // React Flow draws a change of the cards later than the one who hears of it.
    const drawnNow = began.current ? new Promise<void>((done) => afterPaint(done)) : Promise.resolve();
    began.current = true;
    let off = false, told = 0;
    const { artifacts, links, comments } = snapshot;
    const ids = new Set(artifacts.map((a) => a.id));
    for (const id of known.keys()) if (!ids.has(id)) known.delete(id);
    const now = (a: Artifact) => { const k = known.get(a.id); return k?.n === a.n ? k : undefined; };
    const tell = (ready: boolean) => {
      told = performance.now();
      // An older text is better than none for the moment before the new one is read.
      if (!off) setState({ docs: docsOf(artifacts, links, comments, (a) => known.get(a.id)?.part), ready });
    };
    const put = (a: Artifact, text: string, live: boolean) => {
      const old = now(a);
      if (old?.part.text === text) old.live ||= live;
      else if (!off) known.set(a.id, { n: a.n, part: partOf("text", text), live });
    };
    const here = (a: Artifact) => a.parent === folder;
    async function pages(list: Artifact[]) {
      await drawnNow;
      for (let a = list.shift(); a && !off; a = list.shift()) {
        const frame = painter.frameOf(a.id);
        const text = frame ? await readPage(frame, PAGE_MS) : undefined;
        if (off) return;
        if (text !== undefined) put(a, text, true);
        else if (!now(a)) put(a, textOf(a), false);
        if (performance.now() - told > TELL_MS) tell(false);
      }
    }
    async function rest(list: readonly Artifact[]) {
      await drawnNow;
      if (off) return;
      let from = performance.now();
      for (const a of list) {
        const text = here(a) && a.kind === "text" ? painter.read(a.id) : undefined;
        if (text !== undefined) put(a, text, true);
        else if (!now(a)) put(a, textOf(a), false);
        if (performance.now() - from < STEP_MS) continue;
        if (performance.now() - told > TELL_MS) tell(false);
        await pause();
        if (off) return;
        from = performance.now();
      }
    }
    const todo = artifacts.filter((a) => a.kind !== "folder" && (!now(a) || (here(a) && !now(a)?.live && (a.kind === "text" || a.kind === "page"))))
      .sort((a, b) => Number(here(b)) - Number(here(a)));
    const drawn = todo.filter((a) => here(a) && a.kind === "page");
    tell(todo.length === 0);
    if (todo.length) void Promise.all([rest(todo.filter((a) => !drawn.includes(a))), ...Array.from({ length: PAGES }, () => pages(drawn))]).then(() => tell(true));
    return () => { off = true; };
  }, [snapshot, folder, painter, known]);
  return state;
}
