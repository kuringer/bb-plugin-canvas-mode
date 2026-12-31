// Untrusted HTML of a page artifact -> srcdoc for a sandboxed iframe. It cannot reach bb and has no web requests:
// - outer document (ours, no script): CSP without any network. A srcdoc child inherits it, and `frame-src 'none'`
//   stops the child from navigating itself to a web address (a CSP inside the page alone would not).
// - inner iframe: sandbox "allow-scripts" only, so an opaque origin: no bb cookies, storage, parent DOM, popups or forms.
import { PAGE_FIND } from "./pageFind";
import { PAGE_FOCUS } from "./pageFocus";
import { PAGE_PROBE } from "./pageProbe";
import { PAGE_REACH } from "./pageReach";
import { HAS_SIZE, NO_BARS, PAGE_STILL } from "./pageStill";

const SANDBOX = "allow-scripts";
export const CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "font-src data:",
  "media-src data: blob:",
  "frame-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ");

const attr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

/**
 * WebRTC sends UDP past any CSP (`webrtc 'block'` does nothing in Chromium 156), so the page loses its constructors.
 * ponytail: a page that sets out to leak gets them back from its own nested srcdoc iframe; a real stop is a CSP
 * directive in Chromium or a separate process without network.
 */
const NO_RTC = "<script>for (const k of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel']) delete window[k];</script>";
/**
 * Keep the doctype in the DOM: the parser ignores it after the injected script even in srcdoc.
 * A comment must not match past its own end: rows of comments (WordPress) would take exponential time and freeze the canvas.
 */
const DOCTYPE = /^(?:\s|<!--(?:(?!-->)[\s\S])*-->)*<!doctype[^>]*>/i;

/** For a page opened as a file. A srcdoc never needs one: it is always in the standard mode. */
export const withDoctype = (page: string) => (DOCTYPE.test(page) ? page : `<!doctype html>\n${page}`);

/** The same page as a still picture: no scripts at all. For small previews. */
export const stillDoc = (page: string) => wrap(page, "", NO_BARS);
/** A picture of a page that draws itself or moves: it runs for a moment, then stands. */
export const drawnDoc = (page: string) => wrap(page, SANDBOX, HAS_SIZE + NO_BARS + PAGE_FOCUS + PAGE_STILL);
export const drawsItself = (page: string) => /<script\b|@keyframes|\son\w+\s*=/i.test(page);
/** `full` = the page fills the full view, a window of another size than the card it was made for. */
export const sandboxDoc = (page: string, full = false) => wrap(page, SANDBOX, PAGE_FIND + PAGE_FOCUS + (full ? PAGE_REACH : "") + PAGE_PROBE);

function wrap(page: string, sandbox: string, extra: string): string {
  const head = DOCTYPE.exec(page)?.[0] ?? "";
  const html = head + NO_RTC + extra + page.slice(head.length);
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}"><style>html,body{margin:0;height:100%;overflow:hidden}iframe{display:block;border:0;width:100%;height:100%;background:#fff}</style><iframe sandbox="${sandbox}" srcdoc="${attr(html)}"></iframe>`;
}
