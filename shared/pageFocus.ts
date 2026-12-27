// Runs in the page of a card before the page. A script may focus its field at any time, and the browser then moves the
// keyboard into the frame, also into an inert one: the next letter of the message is lost before the canvas can take the
// keyboard back. So the page may move the focus only when the user is already in it, by a click or by Tab.
// ponytail: a frame of the page's own and a jump to #id still take it; `useFrameGuard` gives the keyboard back then.
export const PAGE_FOCUS = `<script>(()=>{
  let pressed = false;
  // The click gives the frame the focus only after the listeners of the page.
  addEventListener("pointerdown", e => { if (e.isTrusted) { pressed = true; setTimeout(() => { pressed = false; }); } }, true);
  const here = () => pressed || document.hasFocus();
  const guard = (on, name, otherwise) => {
    const own = on[name];
    if (own) on[name] = function (...args) { return here() ? own.apply(this, args) : otherwise?.call(this, own, args); };
  };
  guard(window, "focus");
  guard(HTMLElement.prototype, "focus");
  guard(SVGElement.prototype, "focus");
  for (const field of [HTMLInputElement, HTMLTextAreaElement]) guard(field.prototype, "select", function () { try { this.setSelectionRange(0, this.value.length); } catch {} });
  // A dialog opens and focuses its first field. Nothing in an inert one can take the focus.
  for (const name of ["show", "showModal"]) guard(HTMLDialogElement.prototype, name, function (own, args) {
    const { inert } = this;
    this.inert = true;
    try { return own.apply(this, args); } finally { this.inert = inert; }
  });
})();</script>`;
