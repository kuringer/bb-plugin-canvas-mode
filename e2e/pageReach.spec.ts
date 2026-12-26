// A page in the full view: all of its content can be reached, and a page that takes care of itself stays as it is.
import { expect, type Frame, type Page, test } from "@playwright/test";
import { card, start } from "./actions";

const doc = (css: string, body: string) => `<!doctype html><style>*{box-sizing:border-box;margin:0}${css}</style>${body}`;
/** The corners of a design of a fixed size, bigger than the full view. */
const corners = "<p style='position:absolute;left:0;top:0'>First</p><p style='position:absolute;right:0;bottom:0'>Last</p>";
const fixed = doc("body{width:1700px;height:1100px;position:relative;overflow:hidden}", `<h1>Design</h1>${corners}`);

async function open(page: Page, html: string, w = 700, h = 500): Promise<Frame> {
  await start(page, [{ name: "Page", html, w, h }]);
  await page.locator(".p-head").dblclick();
  await expect(page.locator(".p-full")).toBeVisible();
  return inside(page);
}
async function inside(page: Page): Promise<Frame> {
  const outer = await (await page.locator(".p-full iframe").elementHandle())?.contentFrame();
  await expect.poll(() => outer?.childFrames().length).toBe(1);
  const frame = outer?.childFrames()[0];
  if (!frame) throw new Error("the page has no frame");
  await frame.waitForFunction(() => document.readyState === "complete");
  await frame.evaluate(() => document.fonts.ready.then(() => new Promise(requestAnimationFrame)));
  return frame;
}
const scrolled = (f: Frame) => f.evaluate(() => [Math.round(scrollX), Math.round(scrollY)]);
/** How far the user can scroll. */
const room = (f: Frame) => f.evaluate(() => {
  const root = document.documentElement, o = getComputedStyle(root);
  const free = (v: string) => v === "auto" || v === "scroll";
  return [free(o.overflowX) ? root.scrollWidth - root.clientWidth : 0, free(o.overflowY) ? root.scrollHeight - root.clientHeight : 0];
});
async function over(page: Page) {
  const b = await page.locator(".p-full iframe").boundingBox();
  if (!b) throw new Error("no page");
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
}
/** Turns the wheel to the end and back; `first` and `last` are texts in the corners. */
async function reach(page: Page, f: Frame, first = "First", last = "Last") {
  await over(page);
  await page.mouse.wheel(3000, 3000);
  await expect(f.getByText(last, { exact: true })).toBeInViewport({ ratio: 0.99 });
  await page.mouse.wheel(-6000, -6000);
  await expect(f.getByText(first, { exact: true })).toBeInViewport({ ratio: 0.99 });
}

for (const width of [1280, 390]) {
  test(`a design of a fixed size with hidden overflow scrolls to all its corners (${width} px)`, async ({ page }) => {
    const f = await open(page, fixed);
    await page.setViewportSize({ width, height: 800 });
    await reach(page, f);
  });
}

test("a design of a fixed size scrolls with the keyboard", async ({ page }) => {
  const f = await open(page, fixed);
  await over(page);
  await page.mouse.down();
  await page.mouse.up();
  await page.keyboard.press("End");
  await expect.poll(async () => (await scrolled(f))[1]).toBeGreaterThan(300);
  for (let i = 0; i < 25; i++) await page.keyboard.press("ArrowRight");
  await expect(f.getByText("Last", { exact: true })).toBeInViewport({ ratio: 0.99 });
  await expect(page.locator(".p-full")).toBeVisible();
});

const stage = `<div class="s">Stage${corners}</div>`;
for (const [name, html] of Object.entries({
  "in a body as big as the window": doc("html,body{height:100%;overflow:hidden}.s{position:relative;width:1700px;height:1100px}", stage),
  "in the middle of a flex body": doc("body{height:100vh;overflow:hidden;display:flex;align-items:center;justify-content:center}.s{position:relative;flex:none;width:1700px;height:1100px}", stage),
  "in the middle by a transform": doc("body{height:100vh;overflow:hidden}.s{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:1700px;height:1100px}", stage),
  "two windows wide and high": doc("body{width:200vw;height:200vh;position:relative;overflow:hidden}", `Stage${corners}`),
  "that forces its overflow": `<!doctype html><body style="width:1700px;height:1100px;overflow:hidden!important;position:relative;margin:0">Stage${corners}`,
  "with its own list of style sheets": doc("body{width:1700px;height:1100px;position:relative;overflow:hidden}", `Stage${corners}<script>const s=new CSSStyleSheet();s.replaceSync("body{color:navy}");document.adoptedStyleSheets=[s]</script>`),
  "in a body with a padding": doc("body{height:100vh;overflow:hidden;padding:30px;box-sizing:content-box}.s{position:relative;width:1700px;height:1100px}", stage),
})) {
  test(`all of a stage ${name} can be reached`, async ({ page }) => {
    const f = await open(page, html);
    await reach(page, f);
  });
}

test("a stage that comes in with an animation can be reached after it", async ({ page }) => {
  const f = await open(page, doc("body{height:100vh;overflow:hidden}.s{position:relative;width:1700px;height:1100px;animation:in .4s}@keyframes in{from{transform:translateY(40px)}}", stage));
  await expect.poll(async () => (await room(f))[1]).toBeGreaterThan(300);
  await reach(page, f);
});

test("a right-to-left design can be reached to its left edge", async ({ page }) => {
  const f = await open(page, doc("html{direction:rtl}body{width:1700px;height:300px;position:relative;overflow:hidden}", corners.replace("left:0", "right:0").replace("right:0;bottom", "left:0;bottom")));
  await over(page);
  await page.mouse.wheel(-3000, 0);
  await expect(f.getByText("Last", { exact: true })).toBeInViewport({ ratio: 0.99 });
  await page.mouse.wheel(3000, 0);
  await expect(f.getByText("First", { exact: true })).toBeInViewport({ ratio: 0.99 });
});

test("a design made only of pictures can be reached", async ({ page }) => {
  const f = await open(page, doc("body{width:1700px;height:1100px;position:relative;overflow:hidden}svg{position:absolute;right:0;bottom:0}", "<svg width=90 height=50><rect width=90 height=50 /></svg>"));
  await over(page);
  await page.mouse.wheel(3000, 3000);
  await expect(f.locator("svg")).toBeInViewport({ ratio: 0.99 });
});

test("the page's own smallest width stays", async ({ page }) => {
  const f = await open(page, doc("body{min-width:2000px;height:100vh;position:relative;overflow:hidden}main{width:1700px}", `<main>Design</main>${corners}`));
  expect(await f.evaluate(() => document.body.offsetWidth)).toBe(2000);
  await reach(page, f);
});

test("what the page adds later can be reached, the scroll stays where it was", async ({ page }) => {
  const f = await open(page, doc("html{scroll-behavior:smooth}body{height:100vh;overflow:hidden}main{width:1700px;position:relative}", "<main>Design</main>"));
  await over(page);
  await page.mouse.wheel(200, 0);
  await expect.poll(async () => (await scrolled(f))[0]).toBe(200);
  await f.evaluate(() => document.querySelector("main")?.insertAdjacentHTML("beforeend", "<div style='height:1100px;display:flex;align-items:end'>Later</div>"));
  await expect.poll(async () => (await room(f))[1]).toBeGreaterThan(300);
  expect(await scrolled(f)).toEqual([200, 0]);
  await page.mouse.wheel(0, 3000);
  await expect.poll(async () => { const [, y = 0] = await scrolled(f); return y === (await room(f))[1]; }).toBe(true);
});

test("content that comes into an empty place of the same size can be reached", async ({ page }) => {
  const f = await open(page, doc("body{height:100vh;overflow:hidden}main{width:1700px;position:relative}main div{position:absolute;display:flex;align-items:end;width:130px;height:1100px}", "<main>Design<div></div></main>"));
  expect(await room(f)).toEqual([expect.any(Number), 0]);
  await f.evaluate(() => document.querySelector("main div")?.append("Late"));
  await over(page);
  await expect.poll(async () => {
    await page.mouse.wheel(0, 3000);
    return (await scrolled(f))[1];
  }).toBeGreaterThan(300);
});

test("a page that sets its style sheets later still scrolls", async ({ page }) => {
  const f = await open(page, fixed);
  await f.evaluate(() => {
    const own = new CSSStyleSheet();
    own.replaceSync("h1{color:rgb(0,0,128)}");
    document.adoptedStyleSheets = [own];
  });
  expect(await f.evaluate(() => getComputedStyle(document.querySelector("h1") as Element).color)).toBe("rgb(0, 0, 128)");
  await over(page);
  await page.mouse.wheel(200, 200);
  await expect.poll(() => scrolled(f)).toEqual([200, 200]);
});

test("a page that grows does not stop its smooth scroll", async ({ page }) => {
  const f = await open(page, doc("body{overflow-x:hidden}main{width:1700px}", "<main><div style='height:3000px'>Rows</div></main>"));
  await f.evaluate(async () => {
    scrollTo({ top: 1700, behavior: "smooth" });
    await new Promise((r) => setTimeout(r, 85));
    document.querySelector("main")?.insertAdjacentHTML("beforeend", "<p style='height:600px'>More</p>");
  });
  await expect.poll(async () => (await scrolled(f))[1]).toBe(1700);
});

test("a page that changes in every frame is not measured in every frame", async ({ page }) => {
  const count = '<script>const d=Object.getOwnPropertyDescriptor(Element.prototype,"scrollWidth");window.reads=0;Object.defineProperty(Element.prototype,"scrollWidth",{...d,get(){window.reads++;return d.get.call(this)}})</script>';
  const f = await open(page, `${fixed}<b id=clock>0</b>${count}`);
  const reads = await f.evaluate(async () => {
    const w = window as unknown as { reads: number }, clock = document.getElementById("clock") as HTMLElement;
    w.reads = 0;
    for (const end = performance.now() + 1200; performance.now() < end; await new Promise(requestAnimationFrame)) clock.textContent = String(Math.random());
    return w.reads;
  });
  expect(reads).toBeLessThan(40);
});

const text = Array.from({ length: 60 }, (_, i) => `<p style="height:40px">Row ${i}</p>`).join("");
for (const [name, html] of Object.entries({
  "slides beside the window": doc("body{height:100vh;overflow:hidden}.t{display:flex;width:300vw;height:100vh}.t>*{width:100vw}", "<div class=t><h1>One</h1><h1>Two</h1><h1>Three</h1></div>"),
  "slides with gaps beside the window": doc("body{width:100vw;height:100vh;overflow:hidden}.t{display:flex;gap:24px;width:max-content}.t>*{width:100vw;height:100vh}", "<div class=t><h1>One</h1><h1>Two</h1><h1>Three</h1></div>"),
  "slides with margins beside the window": doc("body{height:100vh;overflow:hidden}.t{display:flex;width:300vw}.t>*{flex:1;margin:20px;height:calc(100vh - 40px)}", "<div class=t><h1>One</h1><h1>Two</h1><h1>Three</h1></div>"),
  "slides moved out of the window": doc("body{height:100vh;overflow:hidden}.t{position:absolute;inset:0}.t+.t{transform:translateX(100%)}", "<div class=t>One</div><div class=t>Two</div>"),
  "slides below the window": doc("html,body{overflow:hidden}section{height:100vh}", "<section>One</section><section>Two</section>"),
  "an app with its own scroller": doc("body{height:100vh;overflow:hidden;display:flex}main{flex:1;overflow:auto}", `<nav>Menu</nav><main>${text}</main>`),
  "a map the page moves itself": doc("body{height:100vh;overflow:hidden}.w{position:absolute;width:4000px;height:3000px;transform:translate(-300px,-200px)}", "<div class=w>World</div>"),
  "a decoration over the edge": doc("body{height:100vh;overflow:hidden}i{position:absolute;right:-90px;bottom:-90px;width:300px;height:300px;background:red}", "<h1>Title</h1><i></i>"),
})) {
  test(`${name}: nothing new scrolls`, async ({ page }) => {
    const f = await open(page, html);
    await over(page);
    await page.mouse.wheel(500, 500);
    await expect.poll(() => f.evaluate(() => new Promise((r) => setTimeout(() => r(1), 300)))).toBe(1);
    expect(await scrolled(f)).toEqual([0, 0]);
    expect(await room(f)).toEqual([0, 0]);
    expect(await f.evaluate(() => document.body.scrollLeft + document.body.scrollTop)).toBe(0);
    if (name.startsWith("an app")) expect(await f.evaluate(() => document.querySelector("main")?.scrollTop)).toBeGreaterThan(0);
  });
}

test("a long page scrolls down only, its header sticks, a decoration does not open the side", async ({ page }) => {
  const f = await open(page, doc("body{overflow-x:hidden}header{position:sticky;top:0}i{position:absolute;right:-200px;top:0;width:400px;height:90px}", `<header>Head</header><i></i>${text}`));
  await over(page);
  await page.mouse.wheel(500, 500);
  await expect.poll(async () => (await scrolled(f))[1]).toBe(500);
  expect((await scrolled(f))[0]).toBe(0);
  await expect(f.getByText("Head")).toBeInViewport({ ratio: 0.99 });
});

test("a wide long page with a hidden side opens the side and its header still sticks", async ({ page }) => {
  const f = await open(page, doc("body{overflow-x:hidden}header{position:sticky;top:0}main{width:1700px;display:flex;align-items:start;justify-content:space-between}", `<header><b>Head</b></header><main><div>${text}</div><b>Side</b></main>`));
  await over(page);
  await page.mouse.wheel(3000, 0);
  await expect(f.getByText("Side")).toBeInViewport({ ratio: 0.99 });
  await page.mouse.wheel(-3000, 500);
  await expect.poll(async () => (await scrolled(f))[1]).toBe(500);
  await expect(f.getByText("Head")).toBeInViewport({ ratio: 0.99 });
});

test("a comment stays on its part after a scroll and in a window of another size; the card on the canvas is not changed", async ({ page }) => {
  const f = await open(page, `${fixed}<p style='position:absolute;left:1200px;top:800px'>Part</p>`);
  await over(page);
  await page.mouse.wheel(3000, 3000);
  const part = f.getByText("Part", { exact: true });
  await expect(part).toBeInViewport({ ratio: 0.99 });
  await page.getByRole("button", { name: "Comment", exact: true }).click();
  const at = await part.boundingBox();
  if (!at) throw new Error("no part");
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  await expect(page.locator(".p-editor, [role=dialog]").first()).toContainText("Paragraph");
  await page.keyboard.type("Change this");
  await page.keyboard.press("Enter");
  const sits = async () => {
    const mark = await page.locator(".p-full [data-mark]").boundingBox(), box = await part.boundingBox();
    if (!mark || !box) return "no mark";
    return [mark.x + mark.width / 2 - box.x - box.width / 2, mark.y + mark.height / 2 - box.y - box.height / 2].every((d) => Math.abs(d) <= 3);
  };
  await expect.poll(sits).toBe(true);
  // Live again, back up and down, and to the comments: the mark is measured anew.
  await page.keyboard.press("c");
  await over(page);
  await page.mouse.wheel(-120, -90);
  await expect.poll(async () => ((await room(f))[0] ?? 0) - ((await scrolled(f))[0] ?? 0)).toBe(120);
  await page.keyboard.press("c");
  await expect.poll(sits).toBe(true);
  await page.setViewportSize({ width: 1100, height: 760 });
  await expect.poll(sits).toBe(true);
  await page.getByRole("button", { name: "Close full view" }).click();
  const still = card(page, "Page").frameLocator("iframe").frameLocator("iframe");
  expect(await still.locator("html").evaluate((e) => getComputedStyle(e).overflow)).toBe("visible");
});
