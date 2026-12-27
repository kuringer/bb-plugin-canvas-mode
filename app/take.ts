// What a card gives when the user copies or downloads it: the source of its content, not a picture of the card.
import { extOf, isFile } from "../shared/files";
import type { Artifact, MediaContent, TableContent } from "../shared/model";
import { withDoctype } from "../shared/sandbox";
import { nameOf } from "./Content";

const COPY: Partial<Record<Artifact["kind"], string>> = { page: "Copy HTML", text: "Copy text", note: "Copy text", table: "Copy table", chart: "Copy picture", image: "Copy picture" };
const ENDING: Partial<Record<Artifact["kind"], string>> = { page: ".html", text: ".md", note: ".txt", table: ".csv", chart: ".png" };
/** Name of the button, undefined = the clipboard cannot hold it (sound, video) or there is nothing to copy (folder). */
export const copyLabel = (a: Artifact) => COPY[a.kind];
const media = (a: Artifact) => JSON.parse(a.content) as MediaContent;
const table = (a: Artifact) => JSON.parse(a.content) as TableContent;
/** ".csv" */
export const endingOf = (a: Artifact) => (isFile(a.kind) ? extOf(media(a).file) : ENDING[a.kind] ?? "");

/** The title as a name of a file every system takes. */
export function fileName(a: Artifact) {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: they are what must not be in a name
  const name = nameOf(a).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").replace(/^[. ]+|[. ]+$/g, "");
  const ending = endingOf(a);
  return `${name.toLowerCase().endsWith(ending) ? name.slice(0, -ending.length) || "Card" : name || "Card"}${ending}`;
}

/** "-5 %", "+421 905 123 456", "-10 až -5 °C": a sheet cannot calculate them. "-5+3" and "+421-905-123" it would. */
const SIGNED = /^\s*[-+]\s*[€$£¥]?\s*\d[\d\s.,]*(?:\(\d+\)[\d\s.,]*)?(?:[%‰°€$£¥\p{L}][^=([|!@*^&+]*)?$/u;
const FORMULA = /^\s*[-=+@＝＋－＠].*[\p{L}\d]/su;
/** Words a sheet would run as a formula get an apostrophe, the sign of plain text. Numbers stay as they are. */
const plain = (cell: string | number) => (typeof cell === "string" && FORMULA.test(cell) && !SIGNED.test(cell) ? `'${cell}` : cell);
const rows = ({ columns, rows }: TableContent) => [columns, ...rows.map((r) => columns.map((_, i) => r[i] ?? ""))].map((r) => r.map(plain));
const quoted = (cell: string | number, special: RegExp) => (special.test(String(cell)) ? `"${String(cell).replaceAll('"', '""')}"` : String(cell));
export const csv = (t: TableContent) => rows(t).map((r) => r.map((c) => quoted(c, /[",\r\n]|^\s|\s$/)).join(",")).join("\r\n");
/** For a paste into a sheet. */
export const tsv = (t: TableContent) => rows(t).map((r) => r.map((c) => quoted(c, /["\t\r\n]/)).join("\t")).join("\n");
const esc = (c: string | number) => String(c).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** For a paste into a document or an email. */
export function htmlTable(t: TableContent) {
  const line = (r: (string | number)[], tag: string) => `<tr>${r.map((c) => `<${tag}>${esc(c)}</${tag}>`).join("")}</tr>`;
  const [head = [], ...body] = rows(t);
  return `<table><thead>${line(head, "th")}</thead><tbody>${body.map((r) => line(r, "td")).join("")}</tbody></table>`;
}

const text = (content: string, type = "text/plain") => new Blob([content], { type });

/** A canvas of the size w x h with what `draw` puts on it, as a PNG. */
function png(w: number, h: number, draw: (on: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const on = canvas.getContext("2d");
  if (!on) throw new Error("the browser could not draw it");
  draw(on);
  return new Promise<Blob>((done, no) => canvas.toBlob((b) => (b ? done(b) : no(new Error("the browser could not draw it"))), "image/png"));
}
const PAINT = ["fill", "stroke", "stroke-width", "stroke-opacity", "stroke-linejoin", "font-family", "font-size", "font-weight", "font-variant-numeric"];
/** The chart as it is on the screen, twice as sharp. */
async function chartPng(svg: SVGSVGElement) {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  const drawn = svg.querySelectorAll("*");
  // The picture stands alone: no style sheet reaches it.
  copy.querySelectorAll<SVGElement>("*").forEach((el, i) => {
    const look = getComputedStyle(drawn[i] as Element);
    for (const name of PAINT) el.style.setProperty(name, look.getPropertyValue(name));
  });
  copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  // Read before the wait: the card may leave the screen.
  const card = svg.closest(".p-card");
  const ground = card ? getComputedStyle(card).backgroundColor : "#fff";
  const [w, h] = [svg.width.baseVal.value * 2, svg.height.baseVal.value * 2];
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`;
  await img.decode();
  return png(w, h, (on) => {
    on.fillStyle = ground;
    on.fillRect(0, 0, w, h);
    on.drawImage(img, 0, 0, w, h);
  });
}
async function imagePng(url: string) {
  const res = await fetch(url);
  if (!res.ok) throw new Error("the picture is not there");
  const blob = await res.blob();
  if (blob.type === "image/png") return blob;
  const picture = await createImageBitmap(blob);
  return png(picture.width, picture.height, (on) => on.drawImage(picture, 0, 0));
}

/** What it takes besides the card itself. */
export type Sources = { mediaUrl(file: string): string; /** The chart as it is drawn now. */ chart(): SVGSVGElement | null };
const chartOf = ({ chart }: Sources) => {
  const svg = chart();
  if (!svg) throw new Error("the chart is not on the screen");
  return chartPng(svg);
};

/** Formats for the clipboard, the best one is up to who pastes. */
export async function forClipboard(a: Artifact, from: Sources): Promise<Record<string, Blob>> {
  if (a.kind === "table") return { "text/plain": text(tsv(table(a))), "text/html": text(htmlTable(table(a)), "text/html") };
  if (a.kind === "chart") return { "image/png": await chartOf(from) };
  if (a.kind === "image") return { "image/png": await imagePng(from.mediaUrl(media(a).file)) };
  return { "text/plain": text(a.content) };
}
/** The types of the above, known before the content is ready. */
export const clipboardTypes = (a: Artifact) => (a.kind === "table" ? ["text/plain", "text/html"] : a.kind === "chart" || a.kind === "image" ? ["image/png"] : ["text/plain"]);

/** The byte order mark: without it Excel and a browser that opens the file from the disk break letters with accents. */
const BOM = "\uFEFF";
/** An address of our copy, or the content of a new file. */
export async function forFile(a: Artifact, from: Sources): Promise<string | Blob> {
  if (isFile(a.kind)) return from.mediaUrl(media(a).file);
  if (a.kind === "chart") return chartOf(from);
  if (a.kind === "table") return text(BOM + csv(table(a)), "text/csv");
  if (a.kind === "page") return text(BOM + withDoctype(a.content), "text/html");
  return text(a.content);
}
