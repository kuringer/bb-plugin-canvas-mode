// Bottom of the canvas: last messages (collapsible), undo / new-artifact notices, bb's composer with chips of the marked artifacts.
import { type ReactNode, type Ref, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Artifact } from "../shared/model";
import { CommentChips, useComments } from "./Comments";
import { nameOf } from "./Content";
import { useHost } from "./host";
import type { Submission } from "./useSubmit";

export type Notice = { id: number; text: string; action?: string; run(): void };
const KEY = "canvas-mode.messages";
const readOpen = () => {
  try {
    return localStorage.getItem(KEY) !== "0";
  } catch {
    return true;
  }
};

/** bb's contained timeline opens at its top. Keeps the newest message in view until the user scrolls up. */
function useNewestInView(open: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = ref.current;
    if (!open || !box) return;
    let atEnd = true;
    let scroller: Element | null = null;
    const onScroll = () => {
      if (scroller) atEnd = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 24;
    };
    const follow = () => {
      if (!scroller?.isConnected) {
        scroller?.removeEventListener("scroll", onScroll);
        scroller = Array.from(box.querySelectorAll("*")).find((e) => ["auto", "scroll"].includes(getComputedStyle(e).overflowY)) ?? null;
        scroller?.addEventListener("scroll", onScroll, { passive: true });
        for (const child of Array.from(scroller?.children ?? [])) size.observe(child);
      }
      if (scroller && atEnd) scroller.scrollTop = scroller.scrollHeight;
    };
    const size = new ResizeObserver(follow);
    const dom = new MutationObserver(follow);
    dom.observe(box, { childList: true, subtree: true, characterData: true });
    follow();
    return () => {
      dom.disconnect();
      size.disconnect();
      scroller?.removeEventListener("scroll", onScroll);
    };
  }, [open]);
  return ref;
}

/** More marked cards are 1 chip, or the list would cover the canvas. */
const CHIPS = 4;

export function Dock({ threadId, selected, full, version, notice, nav, onUnselect, onSubmit, ref }: {
  threadId: string;
  selected: readonly Artifact[];
  /** The message is about the card in the full view: it cannot be unselected and the messages make room. */
  full: boolean;
  /** The older version of it the user looks at. */
  version: number | null;
  notice: Notice | null;
  /** The strip of cards. */
  nav: ReactNode;
  /** Without an id all of them. */
  onUnselect(id?: string): void;
  onSubmit(request: Submission): Promise<void>;
  ref: Ref<HTMLDivElement>;
}) {
  const { Composer, Timeline, Icon, toChat, thread } = useHost();
  const { comments, sendNow } = useComments();
  const [sendError, setSendError] = useState("");
  const [sending, setSending] = useState(0);
  const submit = async (request: Submission) => {
    setSending((n) => n + 1);
    setSendError("");
    try {
      await onSubmit(request);
    } catch (e) {
      setSendError(`The message was not sent: ${e instanceof Error ? e.message : String(e)}`);
      throw e;
    } finally {
      setSending((n) => n - 1);
    }
  };
  // The editor is outside the dock but uses the same delivery and error handling as the chips.
  useLayoutEffect(() => {
    sendNow.current = () => { void submit("now").catch(() => {}); };
    return () => { sendNow.current = null; };
  });
  const [opened, setOpen] = useState(readOpen);
  const [openFull, setOpenFull] = useState(false);
  const open = full ? openFull : opened;
  const timeline = useNewestInView(open);
  const toggle = () => {
    if (full) return setOpenFull(!open);
    setOpen(!open);
    try {
      localStorage.setItem(KEY, open ? "0" : "1");
    } catch {
      // Private mode: the choice lasts until reload.
    }
  };
  return (
    <div className="p-dock" ref={ref}>
      {notice ? (
        <div className="p-notice" role="status" key={notice.id}>
          <span>{notice.text}</span>
          {notice.action ? <button type="button" className="ds-btn" onClick={notice.run}>{notice.action}</button> : null}
        </div>
      ) : null}
      <section className="p-messages" aria-label="Latest messages">
        <header>
          <button type="button" className="p-messages-toggle" aria-expanded={open} onClick={toggle}>
            <Icon name={open ? "ChevronDown" : "ChevronUp"} className="ds-ic" />
            Latest messages
          </button>
          {thread?.waiting ? <button type="button" className="ds-tag ds-tag-warn p-waiting" onClick={toChat}>The agent waits for your answer</button> : thread?.busy ? <span className="ds-meta">agent is working</span> : null}
          <button type="button" className="p-link" onClick={toChat}>Full chat</button>
        </header>
        {open ? <div className="p-timeline" ref={timeline}><Timeline threadId={threadId} /></div> : null}
      </section>
      {comments.some((c) => c.state === "queued") && <div role="status" className="p-notice">The message with comments waits in the queue.</div>}
      {sendError && <div role="alert" className="ds-banner">{sendError}</div>}
      {nav}
      <Composer
        threadId={threadId}
        thread={thread}
        onSubmit={submit}
        destination={(empty) =>
          selected.length > 0 || comments.some((c) => c.state === "draft") ? (
            <ul className="p-chips" aria-label="Message is about">
              {selected.length > CHIPS ? (
                <li className="ds-tag ds-tag-neutral" title={selected.map(nameOf).join("\n")}>
                  <span>{selected.length} cards</span>
                  <button type="button" aria-label="Unselect all" onClick={() => onUnselect()}><Icon name="X" className="ds-ic" /></button>
                </li>
              ) : selected.map((a) => (
                <li key={a.id} className={`ds-tag ds-tag-${version === null ? "neutral" : "violet"}`} title={`${a.title} (${a.kind})`}>
                  <span>{nameOf(a)}</span>{version === null ? null : <span className="p-chip-version">, looking at version {version}</span>}
                  {full ? null : <button type="button" aria-label={`Unselect: ${nameOf(a)}`} onClick={() => onUnselect(a.id)}><Icon name="X" className="ds-ic" /></button>}
                </li>
              ))}
              <CommentChips send={empty ? () => { void submit("comments").catch(() => {}); } : undefined} sending={sending > 0} />
            </ul>
          ) : null
        }
      />
    </div>
  );
}
