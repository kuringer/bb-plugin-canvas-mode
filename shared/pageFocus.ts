// Runs in the page of a card before the page. A script may focus its field at any time, and the browser then moves the
// keyboard into the frame, also into an inert one: the next letter of the message is lost before the canvas can take the
// keyboard back. So the page may move the focus only when the user is already in it, by a click or by Tab.
// ponytail: a frame of the page's own, a jump to #id and a made-up click event still take it; `useFrameGuard` gives the
// keyboard back then.
export const PAGE_FOCUS = `<script>(()=>{
  // The click gives the frame the focus only after the listeners of the page, or never when the page cancels it: a button
  // of an editor does. The page may also open its field a moment later.
  let until = 0;
  for (const type of ["pointerdown", "pointerup", "click"]) addEventListener(type, e => { if (e.isTrusted) until = performance.now() + 300; }, true);
  const here = () => performance.now() < until || document.hasFocus();
  const guard = (on, names, otherwise) => {
    for (const name of names) {
      const own = on[name];
      if (own) on[name] = function (...args) { return here() ? own.apply(this, args) : otherwise?.call(this, own, args); };
    }
  };
  for (const on of [window, HTMLElement.prototype, SVGElement.prototype]) guard(on, ["focus"]);
  for (const field of [HTMLInputElement, HTMLTextAreaElement]) guard(field.prototype, ["select"], function () { try { this.setSelectionRange(0, this.value.length); } catch {} });
  // These do more than focus. Nothing in an inert page can take the focus; an open dialog is inert only by itself.
  const still = function (own, args) {
    const on = [document.documentElement, this].filter(e => e instanceof HTMLElement && !e.inert);
    for (const e of on) e.inert = true;
    try { return own.apply(this, args); } finally { for (const e of on) e.inert = false; }
  };
  guard(HTMLDialogElement.prototype, ["show", "showModal"], still);
  guard(HTMLElement.prototype, ["click", "showPopover", "togglePopover"], still);
  for (const on of [HTMLFormElement, HTMLInputElement, HTMLTextAreaElement, HTMLSelectElement, HTMLButtonElement, ElementInternals]) guard(on.prototype, ["reportValidity"], still);
})();</script>`;
