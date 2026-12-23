// Bottom of the canvas: last messages (collapsible), undo / new-artifact notices, bb's composer with chips of the marked artifacts.
import { type Ref, useEffect, useRef, useState } from "react";
import { type Artifact, KIND_LABEL } from "../shared/model";
import { CommentChips, useComments } from "./Comments";
import { type SendRequest, useHost } from "./host";

export type Notice = { id: number; text: string; action: string; run(): void };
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

const chipText = (a: Artifact) => (a.kind === "note" ? a.content.split("\n")[0]?.slice(0, 40) || "Note" : a.title);

export function Dock({ threadId, selected, full, notice, onUnselect, onSubmit, ref }: {
  threadId: string;
  selected: readonly Artifact[];
  /** The message is about the card in the full view: it cannot be unselected and the messages make room. */
  full: boolean;
  notice: Notice | null;
  onUnselect(id: string): void;
  onSubmit(request: SendRequest): Promise<void>;
  ref: Ref<HTMLDivElement>;
}) {
  const { Composer, Timeline, Icon, toChat, thread } = useHost();
  const { comments } = useComments();
  const [sendError, setSendError] = useState("");
  const [sending, setSending] = useState(false);
  const submit = async (request: SendRequest) => {
    if (sending) throw new Error("A message is already on its way.");
    setSending(true);
    setSendError("");
    try {
      await onSubmit(request);
    } catch (e) {
      setSendError(`The message was not sent: ${e instanceof Error ? e.message : String(e)}`);
      throw e;
    } finally {
      setSending(false);
    }
  };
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
          <button type="button" className="ds-btn" onClick={notice.run}>{notice.action}</button>
        </div>
      ) : null}
      <section className="p-messages" aria-label="Latest messages" data-open={open}>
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
      <Composer
        threadId={threadId}
        thread={thread}
        onSubmit={submit}
        destination={(empty) =>
          selected.length > 0 || comments.some((c) => c.state === "draft") ? (
            <ul className="p-chips" aria-label="Message is about">
              {selected.map((a) => (
                <li key={a.id} className="ds-tag ds-tag-neutral" title={`${a.title} (${KIND_LABEL[a.kind]})`}>
                  <span>{chipText(a)}</span>
                  {full ? null : <button type="button" aria-label={`Unselect: ${chipText(a)}`} onClick={() => onUnselect(a.id)}><Icon name="X" className="ds-ic" /></button>}
                </li>
              ))}
              <CommentChips send={empty ? submit : undefined} sending={sending} />
            </ul>
          ) : null
        }
      />
    </div>
  );
}
