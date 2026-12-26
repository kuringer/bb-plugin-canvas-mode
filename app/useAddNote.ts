// A new empty note of the user, open for writing.
import { type RefObject, useCallback } from "react";
import type { Snapshot } from "../shared/model";
import { NOTE } from "./canvasMenu";
import type { Client } from "./host";
import type { usePlaces } from "./usePlaces";
import type { useUndo } from "./useUndo";

type Options = {
  client: Client;
  threadId: string;
  folder: RefObject<string | null>;
  /** The user has just worked here: the view stays. */
  touch(): void;
  apply(s: Snapshot): void;
  setEditing(id: string): void;
  run: ReturnType<typeof usePlaces>["run"];
  undo: ReturnType<typeof useUndo>;
  fail(what: string): (e: unknown) => false;
};

/** `at` = its middle in canvas coordinates. */
export function useAddNote({ client, threadId, folder, touch, apply, setEditing, run, undo, fail }: Options) {
  return useCallback(async (at: { x: number; y: number }) => {
    touch();
    const surface = folder.current;
    try {
      const note = await client.call("addNote", { threadId, text: "", x: at.x - NOTE.w / 2, y: at.y - NOTE.h / 2, parent: surface });
      undo.push({ ids: [note.id], done: Promise.resolve(true), surface, back: () => run(() => client.call("remove", { threadId, ids: [note.id] })) });
      apply(await client.call("canvas", { threadId }));
      setEditing(note.id);
    } catch (e) {
      fail("The note was not added")(e);
    }
  }, [client, threadId, folder, touch, apply, setEditing, run, undo, fail]);
}
