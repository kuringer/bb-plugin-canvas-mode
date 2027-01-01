// 2 and more threads on 1 canvas: what the tests of sharing do.
import { makeThreadResponse } from "@get-bb/plugin-sdk/testing";
import type { Snapshot } from "../shared/model";
import { type CanvasHost, T } from "./fixture";

export const NEW = "thr_new", THIRD = "thr_third";
export const make = async (h: CanvasHost, threadId: string, name: string, input: object = { text: name }) => {
  const { text, error } = await h.tool("canvas_mode_create", { name, ...input }, threadId);
  const id = /^Created: (\w+)/.exec(text)?.[1];
  if (error || !id) throw new Error(text);
  return id;
};
export const see = (h: CanvasHost, threadId: string) => h.rpc<Snapshot>("canvas", { threadId });
export const names = async (h: CanvasHost, threadId: string) => (await see(h, threadId)).artifacts.map((a) => a.title);
export const share = (h: CanvasHost, threadId = NEW, withId = T) => h.rpc<Snapshot>("share", { threadId, withId });
export const leave = (h: CanvasHost, threadId: string) => h.rpc<Snapshot>("leave", { threadId });
export const gone = (h: CanvasHost, threadId: string) => h.harness.behavior.emitThreadEvent("thread.deleted", { thread: makeThreadResponse({ id: threadId }) });
export const compose = (h: CanvasHost, threadId: string) => h.rpc<{ text: string; version: number; comments: number[] }>("compose", { threadId, selected: [] });
/** What the next message tells the agent of the thread, then delivered. */
export const told = async (h: CanvasHost, threadId: string) => {
  const { text, version, comments } = await compose(h, threadId);
  await h.rpc("sent", { threadId, version, comments, selected: [] });
  return text;
};
export const line = (text: string) => ({ type: "text" as const, text, mentions: [] });
