// What the canvas needs from bb. app.tsx fills it from the SDK, e2e/harness fills it with stand-ins.

import type { useRpc } from "@get-bb/plugin-sdk/app";
import { type ComponentType, createContext, type ReactNode, useContext } from "react";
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
  /** Grows with every change of this canvas and after a lost connection comes back. */
  changed: number;
  send(threadId: string, request: SendRequest): Promise<{ delivery: "sent"; messageSequence: number | null } | { delivery: "queued"; queuedMessage: { id: string } }>;
  toChat(): void;
  Composer: ComponentType<ComposerProps>;
  Timeline: ComponentType<{ threadId: string }>;
};

export const HostContext = createContext<Host | null>(null);
export function useHost(): Host {
  const host = useContext(HostContext);
  if (!host) throw new Error("HostContext is missing");
  return host;
}

/** Cards are drawn in the chat too, where there is no canvas around them. */
export const LookContext = createContext<Look | null>(null);
export function useLook(): Look {
  const look = useContext(LookContext);
  if (!look) throw new Error("LookContext is missing");
  return look;
}
/** Brings cards into view on the canvas the chat is part of; null in the normal chat. */
export const ShowContext = createContext<((ids: readonly string[]) => void) | null>(null);
