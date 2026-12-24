// The cards a turn made or changed, above its reply in the chat. A click flies to the card on the canvas.
import type { Artifact, Turn } from "../shared/model";
import { Thumb } from "./Content";
import { inRow } from "./chatRow";
import { type Look, LookContext } from "./host";
import "./canvas.css";
import "./organize.css";
import "./chat.css";

const W = 168;
const H = 104;

type Props = { turn: Turn; /** Without content until it loads. */ contents: readonly Artifact[] | undefined; look: Look; show(ids: string[]): void };
export function ChatCards({ turn, contents, look, show }: Props) {
  const row = inRow(turn);
  const rest = turn.cards.length - row.length;
  return (
    <LookContext.Provider value={look}>
      <fieldset className="ds p-chat" aria-label="On the canvas">
        {row.map(({ id, title, isNew }) => {
          const card = contents?.find((a) => a.id === id);
          return (
            <button key={id} type="button" title={title} onClick={() => show([id])}>
              <span className="p-chat-pic">{card ? <Thumb artifact={card} w={W} h={H} /> : null}</span>
              <strong>{title}</strong>
              <small>{isNew ? "New" : "Changed"}</small>
            </button>
          );
        })}
        {rest > 0 ? (
          <button type="button" onClick={() => show(turn.cards.map((c) => c.id))}>
            <span className="p-chat-pic p-chat-rest">+{rest}</span>
            <strong>Show all {turn.cards.length}</strong>
          </button>
        ) : null}
      </fieldset>
    </LookContext.Provider>
  );
}
