// The canvas is read again after every change, and 1 page can have half a megabyte. The server sends only the content the
// page does not have yet, here it gets back the rest; nobody else has to know.
import { contract } from "../shared/contract";
import type { Artifact, Snapshot } from "../shared/model";
import type { Client } from "./host";

/** `held` = the cards of the last snapshot. */
export function leanClient(client: Client, held: () => readonly Artifact[]): Client {
  const call = async (method: keyof typeof contract, input: object) => {
    const ask = client.call as (method: string, input: object) => Promise<unknown>;
    if (!("known" in contract[method].input.shape)) return ask(method, input);
    // Those from the time of the question: a newer snapshot may come before the answer.
    const cards = held();
    const answer = (await ask(method, { ...input, known: cards.map((a) => `${a.id}:${a.rev}`) })) as Snapshot | { snapshot: Snapshot };
    return "snapshot" in answer ? { ...answer, snapshot: whole(answer.snapshot, cards) } : whole(answer, cards);
  };
  return { ...client, call: call as Client["call"] };
}

function whole({ same, ...snapshot }: Snapshot, cards: readonly Artifact[]): Snapshot {
  if (!same) return snapshot;
  const kept = new Set(same);
  const content = new Map(cards.map((a) => [a.id, a.content]));
  return { ...snapshot, artifacts: snapshot.artifacts.map((a) => (kept.has(a.id) ? { ...a, content: content.get(a.id) ?? "" } : a)) };
}
