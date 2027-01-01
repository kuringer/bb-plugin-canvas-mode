// What the canvas needs from bb. app.tsx fills it from the SDK, e2e/harness fills it with stand-ins.

import type { useRpc } from "@get-bb/plugin-sdk/app";
import { type ComponentType, type Context, createContext, type ReactNode, useContext } from "react";
import type { Contract } from "../shared/contract";

export type Client = ReturnType<typeof useRpc<Contract>>;

export type SendRequest = { input: { type: string; text?: string; mentions?: unknown[]; visibility?: string }[]; mode?: "queue-if-active" | "steer-if-active" };
type ThreadInfo = { busy: boolean; waiting: boolean; projectId: string | null; environmentId: string | null; providerId: string | null };
export type ComposerProps = { threadId: string; thread: ThreadInfo | null; destination(empty: boolean): ReactNode; onSubmit(request: SendRequest): Promise<void> };

/** What it takes to draw the content of a card. */
export type Look = {
  mediaUrl(file: string): string;
  Markdown: ComponentType<{ content: string }>;
  Icon: ComponentType<{ name: string; className?: string }>;
};
export type Host = Look & {
  client: Client;
  /** null while bb loads the thread. */
  thread: ThreadInfo | null;
  /** What an opened canvas shows: the place the user left, or all cards. null while bb loads the setting. */
  start: "last" | "whole" | null;
  /** The strip of cards over the message box. */
  navigation: boolean;
  /** Grows with every change of this canvas and after a lost connection comes back. */
  changed: number;
  /** Address for the part of the file `id` that starts at `at`. */
  uploadUrl(id: string, at: number): string;
  send(threadId: string, request: SendRequest): Promise<{ delivery: "sent"; messageSequence: number | null } | { delivery: "queued"; queuedMessage: { id: string } }>;
  toChat(): void;
  /** The chat of any thread. */
  toThread(threadId: string): void;
  /** The name of a thread. */
  Title: ComponentType<{ threadId: string }>;
  Composer: ComponentType<ComposerProps>;
  Timeline: ComponentType<{ threadId: string }>;
};

export function useNeeded<T>(context: Context<T | null>, message: string): T {
  const value = useContext(context);
  if (value === null) throw new Error(message);
  return value;
}

export const HostContext = createContext<Host | null>(null);
export const useHost = () => useNeeded(HostContext, "HostContext is missing");

/** Cards are drawn in the chat too, where there is no canvas around them. */
export const LookContext = createContext<Look | null>(null);
export const useLook = () => useNeeded(LookContext, "LookContext is missing");
/** Brings cards into view on the canvas the chat is part of; null in the normal chat. */
export const ShowContext = createContext<((ids: readonly string[]) => void) | null>(null);
