// Content of a card by kind: on the canvas, in the full view and as a small still picture (folder, trash, card in the hand).
import { memo, useEffect, useMemo, useRef } from "react";
import { type Artifact, type ChartContent, HEAD_H, type MediaContent, type TableContent } from "../shared/model";
import { sandboxDoc, stillDoc } from "../shared/sandbox";
import { AudioPlayer, AudioStill } from "./Audio";
import { Chart } from "./Chart";
import { useLook } from "./host";
import { innerWindow } from "./pageBridge";
import type { PlayerPlace } from "./usePlayer";
import { Video, VideoStill } from "./Video";

/** How to call a card in a list: a note has no title of its own, its first words are the name. */
export const nameOf = (a: Artifact) => (a.kind === "note" ? a.content.trimStart().split("\n", 1)[0]?.slice(0, 40) || "Note" : a.title);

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

function Page({ html, title, active, full, onEscape }: { html: string; title: string; active: boolean; full: boolean; onEscape?(): void }) {
  const doc = useMemo(() => sandboxDoc(html, full), [html, full]);
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    if (!active) return;
    const listen = (e: MessageEvent) => {
      if (e.data !== "canvas-mode:escape" || !frame.current || document.activeElement !== frame.current || e.source !== innerWindow(frame.current)) return;
      frame.current.blur();
      onEscape?.();
    };
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, [active, onEscape]);
  // The shield keeps drag, zoom and comments working over the frame.
  return (
    <>
      <iframe ref={frame} className="p-frame" title={title} sandbox="allow-scripts" srcDoc={doc} />
      {active ? null : <div className="p-shield" />}
    </>
  );
}

type BodyProps = { artifact: Artifact; width: number; height: number; /** The page takes the pointer and the keyboard. */ active?: boolean; /** Where sound or video plays. */ place?: PlayerPlace; commenting?: boolean; onEscape?(): void };
/** Everything but a note, which is only its text. `height` without the head. */
export const Body = memo(function Body({ artifact, width, height, active = false, place = "card", commenting = false, onEscape }: BodyProps) {
  const { Markdown, mediaUrl } = useLook();
  const json = useMemo(() => (["table", "chart", "image", "video", "audio"].includes(artifact.kind) ? JSON.parse(artifact.content) : null), [artifact]);
  // A probe for a new revision must never use the previous srcdoc while the next document loads.
  if (artifact.kind === "page") return <Page key={artifact.rev} html={artifact.content} title={artifact.title} active={active} full={place === "full"} onEscape={onEscape} />;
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

/** A still picture `w` x `h` px of a card: its top, scaled to the width. */
export const Thumb = memo(function Thumb({ artifact, w, h }: { artifact: Artifact; w: number; h: number }) {
  const { Icon } = useLook();
  const { kind } = artifact;
  const still = useMemo(() => (kind === "page" ? stillDoc(artifact.content) : ""), [kind, artifact.content]);
  if (kind === "folder") return <div className="p-thumb p-thumb-folder" style={{ width: w, height: h }}><Icon name="canvas-mode/folder" className="ds-ic" /></div>;
  if (kind === "audio") return <div className="p-thumb" data-kind={kind} style={{ width: w, height: h }} aria-hidden inert><AudioStill /></div>;
  const scale = w / artifact.w;
  const size = { width: artifact.w, height: Math.max(artifact.h - HEAD_H, h / scale) };
  return (
    <div className="p-thumb" data-kind={kind} style={{ width: w, height: h }} aria-hidden inert>
      <div style={{ ...size, transform: `scale(${scale})` }}>
        {kind === "note" ? <div className="p-thumb-note">{artifact.content}</div>
          : kind === "page" ? <iframe className="p-frame" title={artifact.title} tabIndex={-1} sandbox="" srcDoc={still} />
          : kind === "video" ? <VideoStill file={(JSON.parse(artifact.content) as MediaContent).file} />
          : <Body artifact={artifact} {...size} />}
      </div>
    </div>
  );
});
