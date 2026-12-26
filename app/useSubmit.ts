// A message from the dock: what must be saved before it, what the agent gets with it, and what the server hears after.
import { type Dispatch, type SetStateAction, useRef } from "react";
import type { Snapshot } from "../shared/model";
import type { useAnnotations } from "./Comments";
import { type Client, type SendRequest, useHost } from "./host";
import type { ArtifactNode } from "./nodes";

type Options = {
  client: Client;
  threadId: string;
  /** The open folder, null = the canvas. */
  folder: string | null;
  /** The marked cards, or the one in the full view. */
  ids: string[];
  /** The older version the user looks at. */
  viewing: { id: string; n: number } | undefined;
  comments: ReturnType<typeof useAnnotations>;
  /** Notes with a text that may not be saved yet, files on their way. */
  saveNotes(): Promise<boolean>;
  /** Waits for the arrows, false = one was not saved. */
  links(): Promise<boolean>;
  setNodes: Dispatch<SetStateAction<ArtifactNode[]>>;
  apply(s: Snapshot): void;
  fail(what: string): (e: unknown) => false;
};

export type Submission = SendRequest | "comments" | "now";

/** A refusal here puts the message back into the composer. */
export function useSubmit({ client, threadId, folder, ids, viewing, comments, saveNotes, links, setNodes, apply, fail }: Options) {
  const { send } = useHost();
  const tail = useRef<Promise<boolean> | null>(null);
  async function deliver(request: Submission, previous: Promise<boolean> | null) {
    // Save even while another message is on the wire. Compose only after its pins have left the drafts.
    const saved = comments.flush();
    // Asked now: what fails during the waits below would no longer be there to ask.
    const notes = saveNotes();
    if (previous && !await previous) throw new Error("Check the previous message before sending again.");
    if (!await saved) throw new Error("The comment was not saved. Try to send it again.");
    // A note the user has just written and a file on its way belong to this message.
    if (!await notes) {
      throw new Error("A note or a file was not saved. Try to send it again.");
    }
    if (!await links()) throw new Error("The arrow was not saved. Try to send it again.");
    const selected = request === "now" ? [] : ids;
    const context = await client.call("compose", { threadId, selected, folder, ...(viewing && request !== "now" && { viewing }), locations: [...comments.locations.current.values()] });
    // Another send may already have taken all the drafts.
    if (typeof request === "string" && !context.comments.length) return true;
    const message = typeof request === "string" ? { input: [{ type: "text", text: context.visible, mentions: [] }], mode: "queue-if-active" as const } : request;
    const delivered = await send(threadId, { ...message, input: [...message.input, { type: "text", text: context.text, mentions: [], visibility: "agent-only" }] });
    const at = delivered.delivery === "queued" ? { queueId: delivered.queuedMessage.id } : delivered.messageSequence === null ? {} : { sequence: delivered.messageSequence };
    if (context.comments.length && selected.length) setNodes((prev) => prev.map((n) => selected.includes(n.id) ? { ...n, selected: false } : n));
    // The message is out: a failure here must not put it back into the composer. The changes only repeat next time.
    return client.call("sent", { threadId, version: context.version, selected, comments: context.comments, ...at })
      .then((s) => { apply(s); return true; }, fail("The message was sent, but its confirmation was not saved"));
  }
  return async (request: Submission) => {
    const next = deliver(request, tail.current);
    // A message that never went out can be sent again. An accepted one without a receipt stops everything that waits:
    // its comments still look like drafts and would go out twice.
    const previous = tail.current;
    const settled = next.catch(() => previous ?? true);
    tail.current = settled;
    try {
      await next;
    } finally {
      if (tail.current === settled) tail.current = null;
    }
  };
}
