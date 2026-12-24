// A message from the dock: what must be saved before it, what the agent gets with it, and what the server hears after.
import type { Dispatch, RefObject, SetStateAction } from "react";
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
  comments: ReturnType<typeof useAnnotations>;
  /** Notes with a text that may not be saved yet. */
  notes: RefObject<ReadonlySet<() => Promise<boolean>>>;
  /** Waits for the arrows, false = one was not saved. */
  links(): Promise<boolean>;
  setNodes: Dispatch<SetStateAction<ArtifactNode[]>>;
  apply(s: Snapshot): void;
  fail(what: string): (e: unknown) => false;
};

/** A refusal here puts the message back into the composer. */
export function useSubmit({ client, threadId, folder, ids, comments, notes, links, setNodes, apply, fail }: Options) {
  const { send } = useHost();
  return async (request: SendRequest) => {
    if (!await comments.flush()) throw new Error("The comment was not saved. Try to send it again.");
    // A note the user has just written belongs to this message.
    if ((await Promise.all([...notes.current].map((note) => note()))).includes(false)) {
      throw new Error("The note was not saved. Try to send it again.");
    }
    if (!await links()) throw new Error("The arrow was not saved. Try to send it again.");
    const context = await client.call("compose", { threadId, selected: ids, folder, locations: [...comments.locations.current.values()] });
    const delivered = await send(threadId, { ...request, input: [...request.input, { type: "text", text: context.text, mentions: [], visibility: "agent-only" }] });
    const at = delivered.delivery === "queued" ? { queueId: delivered.queuedMessage.id } : delivered.messageSequence === null ? {} : { sequence: delivered.messageSequence };
    if (context.comments.length && ids.length) setNodes((prev) => prev.map((n) => ids.includes(n.id) ? { ...n, selected: false } : n));
    // The message is out: a failure here must not put it back into the composer. The changes only repeat next time.
    await client.call("sent", { threadId, version: context.version, selected: ids, comments: context.comments, ...at }).then(apply, fail("The message was sent, but its confirmation was not saved"));
  };
}
