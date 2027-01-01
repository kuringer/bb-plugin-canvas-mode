// What an empty canvas or folder says. An empty canvas also offers the one of the thread this work goes on from.
import { useEffect, useState } from "react";
import type { Shareable } from "../shared/model";
import { cardsText } from "./CanvasPicker";
import { useHost } from "./host";
import { useSharing } from "./sharing";

export function EmptySurface({ folder }: { folder: boolean }) {
  return (
    <div className="p-empty">
      <h2>{folder ? "The folder is empty" : "The canvas is empty"}</h2>
      <p>{folder ? "Drag cards or files into it, or tell the agent below what to make here." : "Tell the agent below what to make. Double-click the canvas to add a note, or drop a picture on it."}</p>
      {folder ? null : <Offer />}
    </div>
  );
}

function Offer() {
  const { client } = useHost();
  const { threadId, share, choose } = useSharing();
  const [all, setAll] = useState<Shareable[]>([]);
  const [state, setState] = useState<"busy" | "failed">();
  useEffect(() => {
    let old = false;
    // Only an offer: without it the canvas works all the same.
    client.call("shareable", { threadId }).then((got) => { if (!old) setAll(got); }, () => {});
    return () => { old = true; };
  }, [client, threadId]);
  const [first] = all;
  if (!first) return null;
  const other = <button type="button" className="ds-btn" onClick={() => choose({ cards: 0, shared: false })}>{first.mentioned ? "Another thread…" : "Use the canvas of another thread…"}</button>;
  if (!first.mentioned) return <div className="p-offer">{other}</div>;
  const go = () => {
    setState("busy");
    share(first.threadId, false).catch(() => setState("failed"));
  };
  return (
    <div className="p-offer">
      <p>This thread goes on from <b>{first.title}</b>. Share its canvas and both threads have the same {cardsText(first.cards)}.</p>
      <button type="button" className="ds-btn ds-btn-primary" disabled={state === "busy"} onClick={go}>Share that canvas</button>{other}
      {state === "failed" ? <p role="alert">It did not work. Try again.</p> : null}
    </div>
  );
}
