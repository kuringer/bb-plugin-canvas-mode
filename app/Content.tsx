// Content of a card by kind: on the canvas, in the full view and as a small still picture (folder, trash, card in the hand).
import { memo, useEffect, useMemo, useRef } from "react";
import { type Artifact, type ChartContent, HEAD_H, type MediaContent, type TableContent } from "../shared/model";
import { drawnDoc, drawsItself, sandboxDoc, stillDoc } from "../shared/sandbox";
import { AudioPlayer, AudioStill } from "./Audio";
import { Chart } from "./Chart";
import { useLook } from "./host";
import { innerWindow } from "./pageBridge";
import type { PlayerPlace } from "./usePlayer";
import { Video, VideoStill } from "./Video";

/** Column names may repeat. */
const keyOf = (name: string, i: number) => `${i}-${name}`;

const Table = memo(function Table({ table }: { table: TableContent }) {
  const numeric = table.columns.map((_, i) => table.rows.length > 0 && table.rows.every((r) => typeof r[i] === "number"));
  return (
    <table className="p-table">
      <thead>
        <tr>{table.columns.map((c, i) => <th key={keyOf(c, i)} className={numeric[i] ? "p-num" : undefined}>{c}</th>)}</tr>
      </thead>
      <tbody>
        {table.rows.map((r, ri) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity, the whole table is replaced on change
          <tr key={ri}>{table.columns.map((c, i) => <td key={keyOf(c, i)} className={numeric[i] ? "p-num" : undefined}>{typeof r[i] === "number" ? (r[i] as number).toLocaleString() : r[i]}</td>)}</tr>
        ))}
      </tbody>
    </table>
  );
});

const MAC = navigator.platform.startsWith("Mac");
const PAGE_KEYS = new Map<string, KeyboardEventInit>([["Escape", { key: "Escape" }], ["c", { key: "c" }], ["find", { key: "f", metaKey: MAC, ctrlKey: !MAC }]]);

/** Keys go through the page only in the full view: elsewhere the user is never in it, but the page may take the keyboard for a moment. */
function Page({ html, title, active, full }: { html: string; title: string; active: boolean; full: boolean }) {
  const doc = useMemo(() => sandboxDoc(html, full), [html, full]);
  const frame = useRef<HTMLIFrameElement>(null);
  // Also under the shield: the page may still have the keyboard at the moment it goes on.
  useEffect(() => {
    if (!full) return;
    const listen = (e: MessageEvent) => {
      const el = frame.current;
      if (typeof e.data !== "string" || !e.data.startsWith("canvas-mode:key:") || !el || document.activeElement !== el || e.source !== innerWindow(el)) return;
      const key = PAGE_KEYS.get(e.data.slice("canvas-mode:key:".length));
      const target = el.closest<HTMLElement>("[tabindex]");
      if (!key || !target) return;
      // After `useFrameGuard`, which gives a stolen keyboard back in a task of its own.
      setTimeout(() => {
        if (document.activeElement !== el) return;
        // As if pressed on the card. The page keeps the keyboard when nobody here wanted the key.
        if (!target.dispatchEvent(new KeyboardEvent("keydown", { ...key, bubbles: true, cancelable: true }))) target.focus({ preventScroll: true });
      });
    };
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, [full]);
  // The shield keeps drag, zoom and comments working over the frame.
  return (
    <>
      <iframe ref={frame} className="p-frame" title={title} sandbox="allow-scripts" srcDoc={doc} inert={!active} />
      {active ? null : <div className="p-shield" />}
    </>
  );
}

type BodyProps = { artifact: Artifact; width: number; height: number; /** The page takes the pointer and the keyboard. */ active?: boolean; /** Where sound or video plays. */ place?: PlayerPlace; commenting?: boolean };
/** Everything but a note, which is only its text. `height` without the head. */
export const Body = memo(function Body({ artifact, width, height, active = false, place = "card", commenting = false }: BodyProps) {
  const { Markdown, mediaUrl } = useLook();
  const json = useMemo(() => (["table", "chart", "image", "video", "audio"].includes(artifact.kind) ? JSON.parse(artifact.content) : null), [artifact]);
  // A probe for new content must never use the previous srcdoc while the next document loads. The same number is the same content.
  if (artifact.kind === "page") return <Page key={artifact.n} html={artifact.content} title={artifact.title} active={active} full={place === "full"} />;
  if (artifact.kind === "chart") return <Chart chart={json as ChartContent} width={width} height={height} />;
  if (artifact.kind === "image") return <img className="p-image" src={mediaUrl((json as MediaContent).file)} alt={artifact.title} draggable={false} />;
  if (artifact.kind === "audio") {
    const { file } = json as MediaContent;
    return <AudioPlayer key={file} file={file} title={artifact.title} place={place} commenting={commenting} width={width} />;
  }
  if (artifact.kind === "video") {
    const { file } = json as MediaContent;
    return <Video key={file} file={file} title={artifact.title} place={place} commenting={commenting} />;
  }
  return <div className="p-scroll">{artifact.kind === "table" ? <Table table={json as TableContent} /> : <div className="p-text"><Markdown content={artifact.content} /></div>}</div>;
});

/** A still picture `w` x `h` px of a card: its top, scaled to the width. `cover` = for the list: also what the scripts of a page draw, and a small card is not blown up. */
export const Thumb = memo(function Thumb({ artifact, w, h, cover = false }: { artifact: Artifact; w: number; h: number; cover?: boolean }) {
  const { Icon } = useLook();
  const { kind } = artifact;
  const draws = cover && kind === "page" && drawsItself(artifact.content);
  const still = useMemo(() => (kind === "page" ? (draws ? drawnDoc : stillDoc)(artifact.content) : ""), [kind, draws, artifact.content]);
  if (kind === "folder") return <div className="p-thumb p-thumb-folder" style={{ width: w, height: h }}><Icon name="canvas-mode/folder" className="ds-ic" /></div>;
  if (kind === "audio") return <div className="p-thumb" data-kind={kind} style={{ width: w, height: h }} aria-hidden inert><AudioStill /></div>;
  const scale = Math.min(cover ? 1 : Infinity, w / artifact.w);
  const size = { width: w / scale, height: Math.max(artifact.h - HEAD_H, h / scale) };
  return (
    <div className="p-thumb" data-kind={kind} style={{ width: w, height: h }} aria-hidden inert>
      <div style={{ ...size, transform: `scale(${scale})` }}>
        {kind === "note" ? <div className="p-thumb-note">{artifact.content}</div>
          : kind === "page" ? <iframe className="p-frame" title={artifact.title} tabIndex={-1} sandbox={draws ? "allow-scripts" : ""} srcDoc={still} />
          : kind === "video" ? <VideoStill file={(JSON.parse(artifact.content) as MediaContent).file} />
          : <Body artifact={artifact} {...size} />}
      </div>
    </div>
  );
});
