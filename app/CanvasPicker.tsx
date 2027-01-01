// The canvases of other threads. Picking one puts this thread on it; with cards of its own it says first where they go.
import { useEffect, useMemo, useRef, useState } from "react";
import type { Shareable } from "../shared/model";
import { fold, wordTests } from "./findText";
import { useHost } from "./host";
import { type Own, useSharing } from "./sharing";

export const cardsText = (n: number) => `${n} ${n === 1 ? "card" : "cards"}`;

export function CanvasPicker({ own, onClose }: { own: Own; onClose(): void }) {
  const { client, Icon } = useHost();
  const { threadId, share } = useSharing();
  const [all, setAll] = useState<Shareable[]>();
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<Shareable>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  useEffect(() => {
    let old = false;
    client.call("shareable", { threadId }).then((got) => { if (!old) setAll(got); }, () => { if (!old) setError("The canvases did not load. Close this and try again."); });
    return () => { old = true; };
  }, [client, threadId]);
  const found = useMemo(() => {
    const words = wordTests(query);
    return (all ?? []).filter((c) => words.every((w) => w.test(fold(c.title))));
  }, [all, query]);

  const join = (to: Shareable) => {
    setBusy(true);
    setError("");
    share(to.threadId, own.cards > 0 && !own.shared).catch((e) => {
      setBusy(false);
      setError(`The canvas is not shared: ${e instanceof Error ? e.message : String(e)}`);
    });
  };
  const pick = (to: Shareable) => (own.cards ? setPicked(to) : join(to));

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: a click beside the dialog, the keyboard has Escape
    <dialog ref={dialog} className="p-picker" aria-label="Use the canvas of another thread" onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => { if (e.target === dialog.current) onClose(); }}>
      <div className="p-picker-box">
        <header>
          <h2>Use the canvas of another thread</h2>
          <button type="button" className="ds-icon-btn" aria-label="Close" onClick={onClose}><Icon name="X" className="ds-ic" /></button>
        </header>
        {picked ? (
          <div className="p-picker-ask">
            <p>{own.shared
              ? <>This thread moves to the canvas of <b>{picked.title}</b>. The {cardsText(own.cards)} here stay with the threads that share them now.</>
              : <>Your own cards ({own.cards}) move to the canvas of <b>{picked.title}</b>, below what is there. They cannot be split off again.</>}</p>
            <footer>
              <button type="button" className="ds-btn" disabled={busy} onClick={() => setPicked(undefined)}>Back</button>
              <button type="button" className="ds-btn ds-btn-primary" disabled={busy} onClick={() => join(picked)}>Share the canvas</button>
            </footer>
          </div>
        ) : <>
          <p>Both threads then see and change the same cards.</p>
          {all && all.length > 5 ? <input type="text" className="p-picker-find" value={query} placeholder="Search threads" aria-label="Search threads" autoComplete="off" spellCheck={false} onChange={(e) => setQuery(e.target.value)} /> : null}
          <ul>
            {found.map((c) => (
              <li key={c.threadId}>
                <button type="button" disabled={busy} onClick={() => pick(c)}>
                  <span>{c.title}</span><small>{[c.mentioned && "Named in the first message", cardsText(c.cards), c.archived && "Archived"].filter(Boolean).join(" · ")}</small>
                </button>
              </li>
            ))}
          </ul>
          {!all && !error ? <p>Loading…</p> : null}
          {all && !found.length ? <p>{all.length ? "No thread has these words in its name." : "No other thread has cards on its canvas yet."}</p> : null}
        </>}
        {error ? <p role="alert" className="p-picker-error">{error}</p> : null}
      </div>
    </dialog>
  );
}
