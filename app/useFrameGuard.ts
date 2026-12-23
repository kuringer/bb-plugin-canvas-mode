// A page that focuses its own field must not take the keyboard from the user while they type.
import { useEffect } from "react";

export function useFrameGuard() {
  useEffect(() => {
    let mine: HTMLElement | null = null;
    const focused = (e: FocusEvent) => { mine = e.target as HTMLElement; };
    const pressed = () => window.setTimeout(() => { if (document.activeElement === document.body) mine = null; });
    // The frame becomes the active element only after the window has lost the focus.
    const taken = () => window.setTimeout(() => {
      const frame = document.activeElement;
      if (!(frame instanceof HTMLIFrameElement) || !frame.matches(".p-app .p-frame")) return;
      // In the full view a click into the page is how the user goes there.
      if (frame.closest("[data-live]") && frame.matches(":hover")) return;
      frame.blur();
      if (mine?.isConnected) mine.focus({ preventScroll: true });
    });
    document.addEventListener("focusin", focused);
    document.addEventListener("pointerdown", pressed);
    window.addEventListener("blur", taken);
    return () => {
      document.removeEventListener("focusin", focused);
      document.removeEventListener("pointerdown", pressed);
      window.removeEventListener("blur", taken);
    };
  }, []);
}
