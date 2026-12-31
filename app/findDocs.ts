// What the search knows about every card and arrow: its text as the user reads it. Cards that are drawn give the text of the
// screen, the others the text of their content. Never the source of a page or the signs of Markdown.
import type { Annotation } from "../shared/comments";
import type { Artifact, ChartContent, Link, TableContent } from "../shared/model";
import { CELL, LINE, pageText } from "../shared/pageText";
import { nameOf } from "./Content";
import { type Doc, fold, type Part } from "./findText";
import { keyOf } from "./linkPath";
import { readingOrder } from "./tidy";

export const partOf = (where: Part["in"], text: string, ref?: number): Part => ({ in: where, text, fold: fold(text), ...(ref !== undefined && { ref }) });

/**
 * Without the signs of Markdown. The words stay in their order, so a hit is found again in the drawn text.
 * No pattern may look over the same letters again from another start: a card has up to 600 000 of them, some on 1 line.
 */
const LINK = /!?\[([^[\]\n]*)\]\([^)[\n]*\)/g;
const unmarked = (md: string) => md
  .replace(/^(?:`{3,}|~{3,}).*$/gm, "").replace(/^[ \t]*(?:[-*_][ \t]*){3,}$/gm, "").replace(/^ {0,3}(?:#{1,6}|>|[-*+]|\d{1,9}[.)])[ \t]+/gm, LINE)
  // Twice: a picture may be a link.
  .replace(LINK, "$1").replace(LINK, "$1").replace(/^[ \t:|-]+$/gm, "").replace(/\|/g, CELL)
  .replace(/(\*\*|__|~~|`)/g, "").replace(/(^|\W)\*([^\s*][^*\n]*)\*(?=\W|$)/gm, "$1$2").replace(/(^|\W)_([^\s_][^_\n]*)_(?=\W|$)/gm, "$1$2").replace(/\n\s*\n/g, LINE);

const number = (n: number | undefined) => (n === undefined ? "" : n.toLocaleString());
/** 1 line for every label of a chart, in their order. */
const chartText = ({ labels, series, unit }: ChartContent) =>
  labels.map((l, i) => [l, ...series.flatMap((s) => [series.length > 1 ? s.name : "", `${number(s.values[i])}${unit ? ` ${unit}` : ""}`])].filter(Boolean).join(CELL)).join(LINE);

/** The text of a card from its content alone. */
export function textOf({ kind, content }: Pick<Artifact, "kind" | "content">): string {
  if (kind === "note") return content;
  if (kind === "text") return unmarked(content);
  if (kind === "chart") return chartText(JSON.parse(content) as ChartContent);
  if (kind === "table") {
    const { columns, rows } = JSON.parse(content) as TableContent;
    // Like the drawn table: an empty cell leaves nothing.
    return [columns, ...rows.map((r) => columns.map((_, i) => (typeof r[i] === "number" ? number(r[i]) : r[i] ?? "")))].map((r) => r.filter((c) => c.trim()).join(CELL)).filter(Boolean).join(LINE);
  }
  if (kind !== "page") return "";
  const doc = new DOMParser().parseFromString(content, "text/html");
  return pageText(doc).read(doc.body).text;
}

/** `text` = what is known of the content of a card now. */
export function docsOf(artifacts: readonly Artifact[], links: readonly Link[], comments: readonly Annotation[], text: (a: Artifact) => Part | undefined): Doc[] {
  const byId = new Map(artifacts.map((a) => [a.id, a]));
  const folders = readingOrder(artifacts.filter((a) => a.kind === "folder")).map((f) => f.id);
  const cards = [null, ...folders].flatMap((surface) => readingOrder(artifacts.filter((a) => a.parent === surface)));
  const docs = cards.map((a): Doc => {
    const parts: Part[] = a.kind === "note" ? [] : [partOf("title", a.title)];
    const body = text(a);
    if (body) parts.push(body);
    for (const c of comments) if (c.artifactId === a.id) parts.push(partOf("comment", c.reply ? `${c.text}${LINE}${c.reply}` : c.text, c.id));
    return { key: a.id, id: a.id, surface: a.parent, kind: a.kind, title: nameOf(a), parts };
  });
  for (const l of links) {
    const from = byId.get(l.from), to = byId.get(l.to);
    if (!l.label || !from || !to) continue;
    // Drawn on the canvas between the folders when its cards lie on 2 surfaces (linkPath.ts).
    const same = from.parent === to.parent;
    const [a, b] = same ? [l.from, l.to] : [from.parent ?? l.from, to.parent ?? l.to];
    if (a !== b) docs.push({ key: keyOf(a, b), id: a, surface: same ? from.parent : null, kind: "arrow", title: `${nameOf(from)} → ${nameOf(to)}`, parts: [partOf("arrow", l.label)] });
  }
  return docs;
}
