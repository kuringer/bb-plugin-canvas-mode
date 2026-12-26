// Everything the user changes by hand can go back with 1 key, newest first. Texts of notes have the browser's own undo.
import { useCallback, useMemo, useRef } from "react";

type Step = {
  /** Cards it is about: a step on a card deleted for good is over. */
  ids: readonly string[];
  /** The server has the change (false = it refused): an undo that overtakes it would lose. */
  done: Promise<boolean>;
  back(): Promise<unknown>;
  /** Where the user sees it happen. */
  surface: string | null;
  /** A swap of versions: the undo is seen in the full view of the card. */
  version?: boolean;
  /** The notice waits for the server: the change is not there before. */
  late?: boolean;
  /** Ends a change still on its way, so the undo does not wait for all of it. */
  stop?(): void;
};
const STEPS = 100;
/** The server understood and said no (the card is deleted, its folder is gone): it would say no again. */
export const refused = (e: unknown) => e instanceof Error && "code" in e && ["handler_error", "invalid_input", "not_found", "conflict"].includes(String(e.code));

export function useUndo({ say, fail, show }: {
  say(text: string, action: string, run: () => void): void;
  fail(what: string): (e: unknown) => void;
  /** `full` = the card whose full view shows it too. */
  show(surface: string | null, full?: string): void;
}) {
  const steps = useRef<Step[]>([]);
  const queue = useRef<Promise<void>>(Promise.resolve());
  /** Grows when the connection fails: the undos already waiting would overtake the step that went back. */
  const broken = useRef(0);
  /** Steps keep the order in which the user made them, also when one comes back. */
  const order = useRef(new WeakMap<Step, number>());
  const count = useRef(0);
  const giveBack = useCallback((step: Step) => {
    const at = (s: Step) => order.current.get(s) ?? 0;
    steps.current = [...steps.current, step].sort((a, b) => at(a) - at(b));
  }, []);
  /** Takes the step at once (what the user does meanwhile is not meant), but runs one after another: an older step that overtakes a newer one would lose to it. */
  const undo = useCallback(function take(step: Step | undefined = steps.current.at(-1)) {
    if (!step || !steps.current.includes(step)) return;
    steps.current = steps.current.filter((s) => s !== step);
    step.stop?.();
    const since = broken.current;
    queue.current = queue.current.then(async () => {
      if (since !== broken.current) return giveBack(step);
      if (!(await step.done)) return;
      try {
        await step.back();
        show(step.surface, step.version ? step.ids[0] : undefined);
      } catch (e) {
        fail("Undo failed")(e);
        // On top of the stack it would block all older steps.
        if (refused(e)) return;
        broken.current++;
        giveBack(step);
        say("Nothing was put back", "Try again", () => take(step));
      }
    });
  }, [say, fail, show, giveBack]);
  const push = useCallback((step: Step, notice?: string | (() => string)) => {
    order.current.set(step, ++count.current);
    steps.current = [...steps.current, step].slice(-STEPS);
    void step.done.then((ok) => { if (!ok) steps.current = steps.current.filter((s) => s !== step); });
    const tell = () => { if (notice && steps.current.includes(step)) say(typeof notice === "string" ? notice : notice(), "Undo", () => void undo(step)); };
    if (step.late) void step.done.then(tell);
    else tell();
  }, [say, undo]);
  const forget = useCallback((ids: readonly string[]) => {
    steps.current = steps.current.filter((s) => !s.ids.some((id) => ids.includes(id)));
  }, []);
  // Always the same object: a new one would end the move of a held arrow key at every repeat.
  return useMemo(() => ({ push, undo, forget, any: () => steps.current.length > 0, /** Those already asked for have run. */ settled: () => queue.current }), [push, undo, forget]);
}
