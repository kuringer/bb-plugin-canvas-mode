// The browser harness also imports host.ts, so only this wrapper depends on Vitest.
import { onTestFinished } from "vitest";
import type { Draft } from "../shared/comments";
import type { Artifact } from "../shared/model";
import { type CanvasHost, canvasHost } from "./host";

export { type CanvasHost, PNG, T } from "./host";

export async function host(opts?: Parameters<typeof canvasHost>[0]) {
  const h = await canvasHost(opts);
  onTestFinished(() => h.harness.lifecycle.dispose());
  return h;
}

export async function card(h: CanvasHost, name: string, input: Record<string, unknown> = { text: name }) {
  const { text, error } = await h.tool("canvas_mode_create", { name, ...input });
  const id = /^Created: (\w+)/.exec(text)?.[1];
  if (error || !id) throw new Error(`Could not create card: ${text}`);
  return id;
}

export const draft = (artifactId: string, text = "Edit this") => ({
  artifactId, text, anchor: { kind: "words", label: "Words", key: "p", quote: "Here", x: 10, y: 20, rev: 1 },
}) satisfies Draft;

/** A canvas with a note and one comment on it. */
export async function draftHost(status: "active" | "idle" = "active") {
  const h = await host({ status });
  const { id } = await h.rpc<Artifact>("addNote", { text: "Here", x: 0, y: 0 });
  await h.rpc("putComment", { draft: draft(id) });
  return { h, id };
}

/** The user's message with all drafts, accepted by bb. */
export const deliver = async (h: CanvasHost) => h.rpc("sent", { ...await h.compose(), selected: [] });
export const answer = (h: CanvasHost, comment: number, text: string) => h.tool("canvas_mode_reply", { items: [{ comment, text }] });
