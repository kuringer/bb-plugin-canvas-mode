// Everything the user changes by hand can go back with 1 key, newest first. Texts of notes have the browser's own undo.
import { useCallback, useRef } from "react";

type Step = {
  /** Cards it is about: a step on a card deleted for good is over. */
  ids: readonly string[];
  /** The server has the change (false = it refused): an undo that overtakes it would lose. */
  done: Promise<boolean>;
  back(): Promise<unknown>;
  /** Where the user sees it happen. */
  surface: string | null;
};
const STEPS = 100;

export function useUndo({ say, fail, show }: {
  say(text: string, action: string, run: () => void): void;
  fail(what: string): (e: unknown) => void;
  show(surface: string | null): void;
}) {
  const steps = useRef<Step[]>([]);
  const undo = useCallback(async (step: Step | undefined = steps.current.at(-1)) => {
    if (!step || !steps.current.includes(step)) return;
    steps.current = steps.current.filter((s) => s !== step);
    if (!(await step.done)) return;
    try {
      await step.back();
      show(step.surface);
    } catch (e) {
      steps.current.push(step);
      fail("Undo failed")(e);
      say("Nothing was put back", "Try again", () => void undo(step));
    }
  }, [say, fail, show]);
  const push = useCallback((step: Step, notice?: string) => {
    steps.current = [...steps.current, step].slice(-STEPS);
    void step.done.then((ok) => { if (!ok) steps.current = steps.current.filter((s) => s !== step); });
    if (notice) say(notice, "Undo", () => void undo(step));
  }, [say, undo]);
  const forget = useCallback((ids: readonly string[]) => {
    steps.current = steps.current.filter((s) => !s.ids.some((id) => ids.includes(id)));
  }, []);
  return { push, undo, forget, any: () => steps.current.length > 0 };
}
