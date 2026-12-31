// The texts of all cards, read in short steps while the search is open, so that nothing on the screen waits for them.
import { useEffect, useRef, useState } from "react";
import type { Artifact, Snapshot } from "../shared/model";
import { docsOf, partOf, textOf } from "./findDocs";
import type { Painter } from "./findPaint";
import type { Doc, Part } from "./findText";
import { afterPaint } from "./motion";
import { readPage } from "./pageBridge";

/** `live` = read from the drawn card, `read` = the number of that reading in the page, `silent` = how many times the page did not answer. */
type Entry = { rev: number; part: Part; live: boolean; read?: number; silent: number };
export type Known = Map<string, Entry>;

/** 1 step of reading blocks the page no longer than this. */
const STEP_MS = 8;
const TELL_MS = 80;
/** A page that does not answer is known by its source. */
const PAGE_MS = 1500;
const PAGES = 6;
/** Then its source has to do until the next search. */
const SILENT = 2;
/** Pages change by themselves: they are asked again when the user stops typing. */
const AGAIN_MS = 220;

const pause = () => new Promise((done) => setTimeout(done));

/** `known` outlives the search: the next one starts with it. */
export function useFindIndex(snapshot: Snapshot | null, folder: string | null, painter: Painter, known: Known, asked: string) {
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
    const now = (a: Artifact) => { const k = known.get(a.id); return k?.rev === a.rev ? k : undefined; };
    const tell = (ready: boolean) => {
      told = performance.now();
      // An older text is better than none for the moment before the new one is read.
      if (!off) setState({ docs: docsOf(artifacts, links, comments, (a) => known.get(a.id)?.part), ready });
    };
    const put = (a: Artifact, text: string, live: boolean, read?: number) => {
      const old = now(a);
      if (old?.part.text === text) Object.assign(old, { live: old.live || live, read });
      else if (!off) known.set(a.id, { rev: a.rev, part: partOf("text", text), live, read, silent: old?.silent ?? 0 });
    };
    const here = (a: Artifact) => a.parent === folder;
    async function pages(list: Artifact[]) {
      await drawnNow;
      for (let a = list.shift(); a && !off; a = list.shift()) {
        const frame = painter.frameOf(a.id);
        const from = performance.now();
        const got = frame ? await readPage(frame, PAGE_MS) : undefined;
        if (off) return;
        if (got?.text !== undefined) put(a, got.text, true, got.n);
        else {
          if (!now(a)) put(a, textOf(a), false);
          const its = now(a);
          if (its && performance.now() - from >= PAGE_MS) its.silent++;
        }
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
    const todo = artifacts.filter((a) => a.kind !== "folder" && (!now(a) || (here(a) && !now(a)?.live && (now(a)?.silent ?? 0) < SILENT && (a.kind === "text" || a.kind === "page"))))
      .sort((a, b) => Number(here(b)) - Number(here(a)));
    const drawn = todo.filter((a) => here(a) && a.kind === "page");
    tell(todo.length === 0);
    if (todo.length) void Promise.all([rest(todo.filter((a) => !drawn.includes(a))), ...Array.from({ length: PAGES }, () => pages(drawn))]).then(() => tell(true));
    return () => { off = true; };
  }, [snapshot, folder, painter, known]);
  useEffect(() => {
    if (!snapshot || !asked.trim()) return;
    let off = false;
    const { artifacts, links, comments } = snapshot;
    const timer = window.setTimeout(async () => {
      const changed = await Promise.all(artifacts.map(async (a) => {
        const its = known.get(a.id), frame = a.kind === "page" && a.parent === folder && its?.live && its.rev === a.rev ? painter.frameOf(a.id) : null;
        const got = frame && await readPage(frame, PAGE_MS, its?.read);
        if (off || !its || got?.text === undefined || known.get(a.id) !== its) return false;
        its.read = got.n;
        if (got.text === its.part.text) return false;
        known.set(a.id, { ...its, part: partOf("text", got.text) });
        return true;
      }));
      if (!off && changed.includes(true)) setState(({ ready }) => ({ docs: docsOf(artifacts, links, comments, (a) => known.get(a.id)?.part), ready }));
    }, AGAIN_MS);
    return () => { off = true; window.clearTimeout(timer); };
  }, [asked, snapshot, folder, painter, known]);
  return state;
}
