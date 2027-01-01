// Artifact kinds, their content and default sizes. Imported by the server and by the app: no node or DOM API here.

import { z } from "zod";
import type { Annotation } from "./comments";

export const KINDS = ["page", "text", "table", "chart", "image", "video", "audio", "note", "folder"] as const;
export type Kind = (typeof KINDS)[number];
export type Actor = "agent" | "user";
/** `at` = the last change of the card. `state` = what the agent did since the user last saw it. */
export type News = { at: number; state: "new" | "changed" | "seen" };

export const TEXT_MAX = 600_000;
export const NOTE_MAX = 10_000;
/** Name of a card or a folder. */
export const TITLE_MAX = 120;
/** Words on an arrow. */
export const LABEL_MAX = 120;
const cell = z.union([z.string(), z.number()]);
export const tableSchema = z.object({
  columns: z.array(z.string()).min(1).max(20),
  rows: z.array(z.array(cell).max(20)).max(500),
});
export const chartSchema = z
  .object({
    type: z.enum(["bar", "line"]),
    labels: z.array(z.string()).min(1).max(60),
    series: z.array(z.object({ name: z.string(), values: z.array(z.number()) })).min(1).max(5),
    unit: z.string().max(12).optional(),
  })
  .refine((c) => c.series.every((s) => s.values.length === c.labels.length), "Every series needs as many values as there are labels.");
/** The media itself lives in a file of the plugin; `file` is its name there, `source` the path the agent gave. */
export type MediaContent = { file: string; mime: string; source: string; digest?: string; /** Of a picture the user added. */ pixels?: { w: number; h: number } };
export type TableContent = z.infer<typeof tableSchema>;
export type ChartContent = z.infer<typeof chartSchema>;

export type Box = { x: number; y: number; w: number; h: number };
export type Artifact = Box & {
  id: string;
  kind: Kind;
  title: string;
  /** The folder the card lies in, null = the canvas itself. Folders are 1 level deep. x and y belong to that surface. */
  parent: string | null;
  /** page: HTML, text: Markdown, note: plain text, table / chart / image / video / audio: JSON of the types above, folder: empty. */
  content: string;
  /** Grows with every content or title change. Position and size never touch it. */
  rev: number;
  /** Number of the content on the canvas, and how many other versions the card keeps. */
  n: number;
  kept: number;
  placedBy: Actor;
  createdBy: Actor;
  /** Whose words the content is now: a note of one may be rewritten by the other. "both" = the user edited a text of the agent. */
  writtenBy: Actor | "both";
};
export type Version = { n: number; at: number; by: Artifact["writtenBy"] };
/** An arrow between 2 cards. It belongs to the cards: moving them, a folder or the trash never changes it. */
export type Link = { from: string; to: string; /** A few words on it, may be empty. */ label: string; madeBy: Actor };
export type Snapshot = {
  /** Grows with every change of the canvas; an older snapshot must not replace a newer one. */
  version: number;
  artifacts: Artifact[];
  /** Arrows with both ends on the canvas or in its folders. */
  links: Link[];
  /** Artifacts the agent works on in the running turn. */
  working: string[];
  /** How many things the trash offers to put back. */
  trashed: number;
  comments: Annotation[];
  /** Another one = the thread joined another canvas or left it. */
  canvas: string;
  /** The other threads on this canvas. */
  others?: string[];
  /** Cards sent with an empty content, because the page said it has this revision (`app/leanClient.ts` puts it back). */
  same?: string[];
};

/** What the agent put on the canvas in 1 turn. Its messages have a sequence over `after`, up to `until` (null = it still runs). */
export type Turn = { after: number; until: number | null; cards: { id: string; rev: number; title: string; isNew: boolean }[] };

/** A deleted card. A folder lies in the trash together with what was in it. */
export type Trashed = { artifact: Artifact; /** Cards inside a folder. */ count: number; /** Name of the folder it goes back to. */ from: string | null };

/** How to call a card in a list: a note has no title of its own, its first words are the name. */
export const nameOf = (a: Pick<Artifact, "kind" | "title" | "content">) => (a.kind === "note" ? a.content.trimStart().split("\n", 1)[0]?.slice(0, 40) || "Note" : a.title);

/** 1 canvas on the page with all of them. `covers` = the cards to show as its picture, `also` = the titles of the other threads that share it. */
export type Listed = { /** Its id. */ canvas: string; also?: string[]; threadId: string; /** null = bb has no such thread. */ title: string | null; archived: boolean; at: number; cards: { id: string; name: string }[]; covers: { id: string; rev: number }[] };

/** A canvas a thread can join. `mentioned` = its first message names that thread: most likely it goes on with that work. */
export type Shareable = { threadId: string; canvas: string; title: string; archived: boolean; cards: number; mentioned: boolean };

/** Title bar of a card; the content gets the rest of the height. */
export const HEAD_H = 36;
export const MIN_W = 140;
export const MIN_H = 80;
/** Every folder has the same size. */
const FOLDER = { w: 190, h: 156 };
export const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const lines = (text: string, perLine: number) => text.split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / perLine)), 0);

/** Card size when the agent gives none: tall enough to show the content without a scrollbar, up to a cap. */
export function defaultSize(kind: Kind, content: string): { w: number; h: number } {
  if (kind === "folder") return FOLDER;
  if (kind === "page") return { w: 720, h: 520 };
  if (kind === "text") return { w: 420, h: clamp(80 + lines(content, 52) * 24, 160, 620) };
  if (kind === "table") {
    const t = JSON.parse(content) as TableContent;
    const w = clamp(t.columns.length * 180, 360, 900);
    const perLine = Math.max(8, (w / t.columns.length - 24) / 7.5);
    const rows = t.rows.reduce((sum, r) => sum + 15 + 20 * Math.max(1, ...r.map((c) => lines(String(c), perLine))), 0);
    return { w, h: clamp(HEAD_H + 36 + rows, 120, 900) };
  }
  if (kind === "chart") return { w: 480, h: 340 };
  if (kind === "image") return { w: 480, h: 360 };
  if (kind === "audio") return { w: 360, h: 110 + HEAD_H };
  if (kind === "video") return { w: 640, h: 360 + HEAD_H };
  return { w: 220, h: clamp(36 + lines(content, 27) * 21, 96, 420) };
}

export const GAP = 40;
const ROW_W = 1600;
export const overlaps = (a: Box, b: Box, gap = 0) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

/** First free place: left to right in rows up to ROW_W wide, then lower. Never moves what is already there. */
export function placeFree(taken: readonly Box[], size: { w: number; h: number }): { x: number; y: number } {
  if (taken.length === 0) return { x: 0, y: 0 };
  const left = Math.min(...taken.map((b) => b.x));
  const byX = [...taken].sort((a, b) => a.x - b.x);
  const ys = [...new Set([Math.min(...taken.map((b) => b.y)), ...taken.map((b) => b.y + b.h + GAP)])].sort((a, b) => a - b);
  for (const y of ys) {
    // From the left, past every card in the way. Sorted by x, so 1 pass is enough.
    let x = left;
    for (const b of byX) if (overlaps({ x, y, w: size.w, h: size.h }, b, GAP - 1)) x = b.x + b.w + GAP;
    if (x === left || x + size.w <= left + ROW_W) return { x, y };
  }
  return { x: left, y: Math.max(...taken.map((b) => b.y + b.h)) + GAP };
}

/** The artifact a note belongs to by position: the one it covers or touches (up to 60 px away), closest center first. */
export function nearestTo(note: Artifact, others: readonly Artifact[]): Artifact | null {
  const center = (b: Box) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
  const c = center(note);
  const dist = (b: Box) => Math.hypot(center(b).x - c.x, center(b).y - c.y);
  return others.filter((o) => o.kind !== "note" && o.parent === note.parent && overlaps(note, o, 60)).sort((a, b) => dist(a) - dist(b))[0] ?? null;
}
