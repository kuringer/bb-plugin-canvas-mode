// The page with all canvases: what it shows, the search, the way to a canvas and back.
import { expect, type Page, test } from "@playwright/test";
import { drawnDoc } from "../shared/sandbox";
import { settled } from "./actions";

type Thread = { title?: string; archived?: boolean; cards: object[] };
const text = (name: string, x = 0) => ({ name, text: `# ${name}`, w: 300, h: 200, x, y: 0 });

/** A canvas per thread, made in this order: the last one is the first in the list. No `title` = bb does not know the thread. */
async function open(page: Page, threads: Thread[], more = "") {
  const prefix = `thr_${test.info().testId.slice(-12)}${test.info().retry}_`;
  const post = async (path: string, threadId: string, input: object) => {
    const res = await page.request.post(`/api/${path}`, { data: { threadId, input } });
    expect(res.ok()).toBe(true);
  };
  for (const [i, { title, archived, cards }] of threads.entries()) {
    const id = `${prefix}${i}`;
    if (title) await post("thread", id, { title, archived });
    for (const card of cards) await post("tool/canvas_mode_create", id, card);
    if (!cards.length) await post("rpc/open", id, {});
  }
  await page.addInitScript(() => { if (window === window.top) localStorage.setItem("canvas-mode.messages", "0"); });
  await page.goto(`/?t=${prefix}&list${more}`);
}
const tiles = (page: Page) => page.locator(".p-list-grid > li");
const names = (page: Page) => page.locator(".p-list-open > strong");
const search = (page: Page) => page.getByLabel("Search threads and cards");
const back = (page: Page) => page.getByRole("button", { name: "Canvases" });

test("a picture that started without a size lays itself out again", async ({ page }) => {
  await page.setContent('<div style="width:0;height:0"><iframe sandbox="allow-scripts" style="width:100%;height:100%;border:0"></iframe></div>');
  const inner = page.frameLocator("iframe").frameLocator("iframe").locator("p");
  await page.locator("iframe").evaluate((el, html) => { (el as HTMLIFrameElement).srcdoc = html; }, drawnDoc("<!doctype html><p></p><script>document.querySelector('p').textContent = innerWidth + ' x ' + innerHeight;</script>"));
  await expect(inner).toHaveText("0 x 0");
  await page.locator("div").evaluate((el) => { el.style.cssText = "width:600px;height:400px"; });
  await expect(inner).toHaveText("600 x 400");
});

test("shows threads with cards, also archived ones, the last changed first", async ({ page }) => {
  await open(page, [
    { title: "Old trip", archived: true, cards: [text("Map"), text("Budget", 400)] },
    { title: "Only looked at", cards: [] },
    { title: "Landing page", cards: [text("Hero")] },
  ]);
  await expect(names(page)).toHaveText(["Landing page", "Old trip"]);
  await expect(tiles(page).nth(1)).toContainText("2 cards");
  await expect(tiles(page).nth(1)).toContainText("Archived");
  await expect(tiles(page).nth(0)).toContainText("1 card");
  await expect(tiles(page).nth(0)).not.toContainText("Archived");
  await expect(tiles(page).nth(1).locator(".p-thumb")).toHaveCount(2);
  await expect(page.getByRole("status")).toHaveText("2 canvases");
  // The list has no bullets, a text in a picture keeps its own.
  expect(await tiles(page).nth(1).locator(".p-thumb").first().evaluate((el) => {
    const ul = el.appendChild(document.createElement("ul"));
    return getComputedStyle(ul).listStyleType;
  })).not.toBe("none");
});

test("a click opens the canvas of an archived thread, the way back returns to the same place of the search", async ({ page }) => {
  await open(page, [{ title: "Old trip", archived: true, cards: [text("Map"), text("Budget", 400)] }, ...Array.from({ length: 14 }, (_, i) => ({ title: `Trip ${i}`, cards: [text("Plan")] }))]);
  await search(page).fill("trip");
  const old = page.getByRole("button", { name: "Old trip" });
  await old.scrollIntoViewIfNeeded();
  const top = await page.locator(".p-list").evaluate((el) => el.scrollTop);
  expect(top).toBeGreaterThan(100);
  await old.click();
  await expect(page.locator("article")).toHaveCount(2);
  await settled(page);
  await back(page).click();
  await expect(search(page)).toHaveValue("trip");
  await expect(old).toBeFocused();
  expect(await page.locator(".p-list").evaluate((el) => el.scrollTop)).toBe(top);
  // Not a word about it to bb: the thread stays in the archive.
  await expect(tiles(page).last()).toContainText("Archived");
});

test("finds without accents, and a found card opens the canvas right at it", async ({ page }) => {
  await open(page, [
    { title: "Žilina: plán výletu", cards: [text("Mapa"), { ...text("Rozpočet", 6000), y: 4000 }] },
    { title: "Newsletter", cards: [text("Úvod")] },
  ]);
  await expect(search(page)).toBeFocused();
  await page.keyboard.type("ziLINA");
  await expect(names(page)).toHaveText(["Žilina: plán výletu"]);
  await expect(names(page).locator("mark")).toHaveText("Žilina");
  await expect(page.getByRole("status")).toHaveText("1 of 2");
  await search(page).fill("rozpocet");
  await expect(names(page)).toHaveText(["Žilina: plán výletu"]);
  await page.getByRole("list", { name: "Found cards" }).getByRole("button", { name: "Rozpočet" }).click();
  await settled(page);
  await expect(page.locator("article", { hasText: "Rozpočet" })).toBeInViewport({ ratio: 0.99 });
  await expect(page.locator("article", { hasText: "Mapa" })).not.toBeInViewport();
  await back(page).click();
  await expect(page.getByRole("button", { name: "Rozpočet" })).toBeFocused();
});

test("nothing found, then Escape shows all again", async ({ page }) => {
  await open(page, [{ title: "Newsletter", cards: [text("Intro")] }]);
  await search(page).fill("zebra");
  await expect(page.getByRole("heading", { name: "Nothing found" })).toBeVisible();
  await search(page).press("Escape");
  await expect(names(page)).toHaveText(["Newsletter"]);
  await search(page).fill("zebra");
  await page.getByRole("button", { name: "Clear the search" }).last().click();
  await expect(tiles(page)).toHaveCount(1);
  await expect(search(page)).toBeFocused();
});

test("no canvas yet", async ({ page }) => {
  await open(page, [{ title: "Only looked at", cards: [] }]);
  await expect(page.getByRole("heading", { name: "No canvases yet" })).toBeVisible();
  await expect(search(page)).toHaveCount(0);
});

test("a thread bb lost is there, but does not open", async ({ page }) => {
  await open(page, [{ cards: [text("Left behind")] }, { title: "Newsletter", cards: [text("Intro")] }]);
  await expect(names(page)).toHaveText(["Newsletter", "Thread not found"]);
  await expect(tiles(page).nth(1).getByRole("button")).toHaveCount(0);
  await expect(tiles(page).nth(1)).toContainText("bb no longer has this thread");
  await search(page).fill("behind");
  await expect(tiles(page)).toHaveCount(1);
  await expect(tiles(page).getByRole("button")).toHaveCount(0);
});

test("a list that did not load says so and can be tried again", async ({ page }) => {
  await page.route("**/api/rpc/list", (route) => route.fulfill({ status: 500, body: "{}" }), { times: 1 });
  await open(page, [{ title: "Newsletter", cards: [text("Intro")] }]);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(names(page)).toHaveText(["Newsletter"]);
});

test("loads the contents only of canvases near the view", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (r) => { if (r.url().endsWith("/rpc/cards")) asked.push((r.postDataJSON() as { threadId: string }).threadId); });
  await open(page, Array.from({ length: 40 }, (_, i) => ({ title: `Thread ${i}`, cards: [text("Plan")] })));
  await expect(tiles(page).first().locator(".p-thumb")).toHaveCount(1);
  await expect(tiles(page)).toHaveCount(40);
  expect(new Set(asked).size).toBeLessThan(25);
  await expect(tiles(page).last().locator(".p-thumb")).toHaveCount(0);
  await tiles(page).last().scrollIntoViewIfNeeded();
  await expect(tiles(page).last().locator(".p-thumb")).toHaveCount(1);
  await expect(tiles(page).first().locator(".p-thumb")).toHaveCount(0);
});

test("a picture far from the view does not keep the contents, near it they load again", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (r) => { if (r.url().endsWith("/rpc/cards")) asked.push((r.postDataJSON() as { threadId: string }).threadId); });
  await open(page, Array.from({ length: 40 }, (_, i) => ({ title: `Thread ${i}`, cards: [text("Plan")] })));
  const first = tiles(page).first();
  await expect(first.locator(".p-thumb")).toHaveCount(1);
  const id = await first.getAttribute("data-thread");
  await tiles(page).last().scrollIntoViewIfNeeded();
  await expect(first.locator(".p-thumb")).toHaveCount(0);
  await first.scrollIntoViewIfNeeded();
  await expect(first.locator(".p-thumb")).toHaveCount(1);
  expect(asked.filter((t) => t === id)).toHaveLength(2);
});

const inView = (page: Page) => page.evaluate(() => {
  const view = document.querySelector(".p-list")?.getBoundingClientRect();
  const seen = [...document.querySelectorAll(".p-list-pic")].filter((el) => { const r = el.getBoundingClientRect(); return view && r.bottom > view.top && r.top < view.bottom; });
  return { tiles: seen.length, empty: seen.filter((el) => !el.querySelector(".p-thumb")).length };
});

test("fast there and back leaves no empty place in view", async ({ page }) => {
  await open(page, Array.from({ length: 40 }, (_, i) => ({ title: `Thread ${i}`, cards: [text("Plan")] })));
  await expect.poll(() => inView(page)).toMatchObject({ empty: 0 });
  await page.locator(".p-list").evaluate(async (el) => {
    const frame = () => new Promise(requestAnimationFrame);
    for (let i = 0; i < 9; i++) {
      el.scrollTo(0, i % 2 ? 0 : 5000);
      await frame();
      const end = performance.now() + 25;
      while (performance.now() < end);
    }
    el.scrollTo(0, 0);
  });
  await page.waitForTimeout(800);
  const now = await inView(page);
  expect(now.tiles).toBeGreaterThan(3);
  expect(now.empty).toBe(0);
});

test("a page that draws itself has a picture, which then stands still", async ({ page }) => {
  const html = "<body><script>let n = 0; const go = () => { document.body.textContent = 'Drawn ' + ++n; requestAnimationFrame(go); }; requestAnimationFrame(go); setInterval(() => { document.title = String(++n); }, 5);</script>";
  await open(page, [{ title: "Game", cards: [{ name: "Game", html, w: 600, h: 400, x: 0, y: 0 }] }]);
  const thumb = tiles(page).first().locator(".p-thumb");
  await expect(thumb).toHaveCSS("opacity", "1");
  const drawn = thumb.frameLocator("iframe").frameLocator("iframe").locator("body");
  await expect(drawn).toContainText("Drawn");
  await page.waitForTimeout(2000);
  const last = await drawn.textContent();
  await page.waitForTimeout(400);
  expect(await drawn.textContent()).toBe(last);
});

test("a chain of animations stops too, and a page drawn by onload has a picture", async ({ page }) => {
  const chain = "<style>@keyframes a{to{left:9px}}@keyframes b{to{left:9px}}p{position:relative;animation:a .1s}</style><p>0</p><script>let n = 0; const p = document.querySelector('p'); p.addEventListener('animationend', () => { p.textContent = ++n; p.style.animationName = n % 2 ? 'b' : 'a'; });</script>";
  await open(page, [
    { title: "Chain", cards: [{ name: "Chain", html: chain, w: 600, h: 400, x: 0, y: 0 }] },
    { title: "Loaded", cards: [{ name: "Loaded", html: "<body onload=\"document.body.textContent='Drawn'\">", w: 600, h: 400, x: 0, y: 0 }] },
  ]);
  const inside = (i: number) => tiles(page).nth(i).locator(".p-thumb").frameLocator("iframe").frameLocator("iframe");
  await expect(inside(0).locator("body")).toHaveText("Drawn");
  const step = inside(1).locator("p");
  await expect(step).not.toHaveText("0");
  await page.waitForTimeout(2200);
  const last = await step.textContent();
  await page.waitForTimeout(500);
  expect(await step.textContent()).toBe(last);
});

test("a canvas changed meanwhile keeps its place, a new one comes first, the user stays where he is", async ({ page }) => {
  await open(page, [{ title: "One", cards: [text("A")] }, { title: "Two", cards: [text("B")] }]);
  await expect(names(page)).toHaveText(["Two", "One"]);
  const one = tiles(page).nth(1);
  const id = (await one.getAttribute("data-thread")) ?? "";
  const post = (path: string, threadId: string, input: object) => page.request.post(`/api/${path}`, { data: { threadId, input } });
  await post("tool/canvas_mode_create", id, text("C", 400));
  await post("thread", id.replace(/_0$/, "_9"), { title: "Three" });
  await post("tool/canvas_mode_create", id.replace(/_0$/, "_9"), text("D"));
  await one.getByRole("button").focus();
  await page.evaluate(() => window.dispatchEvent(new Event("reread")));
  await expect(names(page)).toHaveText(["Three", "Two", "One"]);
  await expect(tiles(page).nth(2)).toContainText("2 cards");
  const root = page.locator("#root");
  const field = search(page);
  await root.evaluate((el) => { el.style.display = "none"; });
  await page.waitForTimeout(100);
  await root.evaluate((el) => { el.style.display = ""; });
  await expect(field).toBeVisible();
  await page.waitForTimeout(100);
  await expect(field).not.toBeFocused();
});

test("a picture that failed once loads again by itself", async ({ page }) => {
  await page.route("**/api/rpc/cards", (route) => route.fulfill({ status: 500, body: "{}" }), { times: 1 });
  await open(page, [{ title: "Newsletter", cards: [text("Intro")] }]);
  await expect(tiles(page).first().locator(".p-thumb")).toHaveCount(1);
});

test("an image whose file failed once comes by itself", async ({ page }) => {
  await page.route("**/api/media/**", (route) => route.abort("failed"), { times: 1 });
  await open(page, [{ title: "Photos", cards: [{ name: "Photo", image: "/tmp/test.png", w: 400, h: 300, x: 0, y: 0 }] }]);
  const thumb = tiles(page).first().locator(".p-thumb");
  await expect(thumb).toHaveCSS("opacity", "0");
  await expect(thumb).toHaveAttribute("data-ready", "");
  await expect(thumb).toHaveCSS("opacity", "1");
});

test("a picture that does not load leaves an empty place, the canvas opens", async ({ page }) => {
  await page.route("**/api/rpc/cards", (route) => route.fulfill({ status: 500, body: "{}" }));
  await open(page, [{ title: "Newsletter", cards: [text("Intro")] }]);
  await page.getByRole("button", { name: "Newsletter" }).click();
  await expect(page.locator("article")).toHaveCount(1);
});

test("on a phone the list fits and a tap opens the chat", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 760 });
  await open(page, [{ title: "A very long name of a thread that does not fit on a phone", archived: true, cards: [text("Intro")] }], "&phone");
  await expect(page.getByText("Canvases open on a computer")).toBeVisible();
  await expect(search(page)).not.toBeFocused();
  expect(await page.locator(".p-list").evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await tiles(page).first().getByRole("button").click();
  await expect(page.getByText(/^Chat of thr_/)).toBeVisible();
});
