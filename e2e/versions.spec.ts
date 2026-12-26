// Versions of a card: looking at them changes nothing, putting one back swaps it with what is on the canvas.
import { expect, type Page, test } from "@playwright/test";
import { away, box, card, node, painted, saved, settled, slow, start, undo } from "./actions";
import { full, pair, panel, pick, picked, putBack, rewrite, rows } from "./versionActions";

const html = (n: number) => `<!doctype html><h1>Page ${n}</h1><div style="height:3000px;width:300px;background:linear-gradient(#fff,#${n}8c)">long</div>`;
const plain = (n: number) => `# Text ${n}`;
const chip = (page: Page, title: string) => node(page, title).getByRole("button", { name: `Versions of ${title}` });
/** The text of the pages and texts the full view shows, without the one that still waits. */
const shown = (page: Page) => full(page).locator(".p-layer:not([data-next])");
const pageIn = (page: Page, at = 0) => shown(page).nth(at).frameLocator("iframe").frameLocator("iframe").locator("h1");
/** Not the pins: their names begin the same way. */
const comments = (page: Page) => page.getByRole("toolbar", { name: "Full view" }).getByRole("button", { name: /^Comment/ });
const message = (page: Page) => page.getByLabel("Message", { exact: true });

/** The full view grows from the card when it opens. */
const grown = (page: Page) => full(page).evaluate(async (el) => { await Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)); });

/** A card with 4 versions: 4 is on the canvas. */
async function four(page: Page, kind: "text" | "html" = "text", more: Record<string, unknown>[] = []) {
  const content = kind === "text" ? plain : html;
  const a = await start(page, [{ name: "Alpha", [kind]: content(1), x: 0, y: 0, w: 420, h: 300 }, ...more]);
  for (const n of [2, 3, 4]) await rewrite(a, "Alpha", { [kind]: content(n) });
  await a.idle();
  await expect(chip(page, "Alpha")).toHaveText("v4");
  return a;
}
const open = async (page: Page) => {
  await chip(page, "Alpha").click();
  await expect(rows(page)).toHaveCount(4);
};
test("the chip comes with the first rewrite and opens the versions without marking the card", async ({ page }) => {
  const a = await start(page, [{ name: "Alpha", text: plain(1), x: 0, y: 0, w: 420, h: 300 }, { name: "Memo", note: "one", x: 500, y: 0 }]);
  await expect(page.locator(".p-version-chip")).toHaveCount(0);
  await node(page, "Alpha").click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Show whole card" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Versions" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await away(page);
  await rewrite(a, "Alpha", { text: plain(2) });
  await rewrite(a, "Memo", { note: "two" });
  await expect(chip(page, "Alpha")).toHaveText("v2");
  await expect(page.locator(".p-version-chip")).toHaveCount(1);
  const was = await saved(a, "Alpha");
  const b = await box(chip(page, "Alpha"));
  await page.mouse.move(b.x + 5, b.y + 5);
  await page.mouse.down();
  await page.mouse.move(b.x + 60, b.y + 40, { steps: 4 });
  await page.mouse.up();
  expect(await saved(a, "Alpha")).toMatchObject({ x: was.x, y: was.y });
  await expect(page.locator("article[data-selected]")).toHaveCount(0);
  await chip(page, "Alpha").click();
  await expect(rows(page)).toHaveText([/^v2On the canvas now.*agent$/, /^v1.*agent$/]);
  await expect(panel(page)).toContainText("Nothing changes until you put it back.");
  await page.keyboard.press("Escape");
  await expect(full(page)).toHaveCount(0);
});

test("up and down change the version in place, left and right the card", async ({ page }) => {
  await four(page, "text", [{ name: "Beta", text: "# Beta", x: 500, y: 0, w: 300, h: 200 }]);
  await node(page, "Alpha").locator(".p-shield, .p-body").first().dblclick();
  await expect(full(page)).toBeVisible();
  await expect(panel(page)).toHaveCount(0);
  await page.keyboard.press("ArrowDown");
  await expect(shown(page)).toContainText("Text 4");
  const toggle = page.getByRole("button", { name: "Versions, now version 4" });
  // The number stays inside the button, 8 px from its edge.
  expect(await toggle.evaluate((el) => {
    const text = document.createRange();
    text.setStart(el, 1);
    text.setEnd(el, el.childNodes.length - 1);
    return Math.round(el.getBoundingClientRect().right - text.getBoundingClientRect().right);
  })).toBe(8);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(rows(page)).toHaveCount(4);
  await page.keyboard.press("ArrowDown");
  await expect(shown(page)).toContainText("Text 3");
  await page.keyboard.press("ArrowDown");
  await expect(shown(page)).toContainText("Text 2");
  await expect(picked(page)).toContainText("v2");
  await page.keyboard.press("ArrowUp");
  await expect(shown(page)).toContainText("Text 3");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await expect(shown(page)).toContainText("Text 4");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  await expect(shown(page)).toContainText("Beta");
  // Beta has only what is on the canvas.
  await expect(panel(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Versions, now/ })).toHaveCount(0);
  await page.keyboard.press("ArrowLeft");
  await expect(rows(page)).toHaveCount(4);
  await expect(shown(page)).toContainText("Text 4");
});

test("a version put back takes the place, the undo returns it and the full view stays", async ({ page }) => {
  const a = await four(page);
  await open(page);
  await pick(page, 2);
  await expect(shown(page)).toContainText("Text 2");
  expect(await saved(a, "Alpha")).toMatchObject({ n: 4, content: plain(4) });
  await putBack(page, 2).click();
  const notice = page.locator(".p-notice", { hasText: "Version 2 is on the canvas. Version 4 stays in the list." });
  await expect(notice).toBeVisible();
  expect(await saved(a, "Alpha")).toMatchObject({ n: 2, content: plain(2) });
  await expect(rows(page)).toHaveText([/^v4/, /^v3/, /^v2On the canvas now/, /^v1/]);
  await expect(picked(page)).toContainText("v2");
  await expect(shown(page)).toContainText("Text 2");
  // The button is gone, the keys must still work.
  expect(await page.evaluate(() => !!document.activeElement?.closest(".p-full"))).toBe(true);
  await undo(page);
  await expect.poll(async () => (await saved(a, "Alpha")).content).toBe(plain(4));
  await expect(shown(page)).toContainText("Text 4");
  await expect(rows(page).first()).toContainText("On the canvas now");
  await expect(full(page)).toBeVisible();
  await pick(page, 1);
  await putBack(page, 1).click();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => (await saved(a, "Alpha")).n).toBe(4);
  await expect(full(page)).toBeVisible();
});

test("the undo of a chain goes back one step at a time, also from the canvas", async ({ page }) => {
  const a = await four(page);
  await open(page);
  for (const n of [2, 1]) {
    await pick(page, n);
    await putBack(page, n).click();
    await expect(rows(page).filter({ hasText: `v${n}` })).toContainText("On the canvas now");
  }
  await page.keyboard.press("Escape");
  await expect(full(page)).toHaveCount(0);
  await undo(page);
  await expect.poll(async () => (await saved(a, "Alpha")).n).toBe(2);
  await undo(page);
  await expect.poll(async () => (await saved(a, "Alpha")).n).toBe(4);
  await expect(node(page, "Alpha")).toContainText("Text 4");
});

test("an undo after the agent wrote again is refused and changes nothing", async ({ page }) => {
  const a = await four(page);
  await open(page);
  await pick(page, 2);
  await putBack(page, 2).click();
  await expect(rows(page).filter({ hasText: "v2" })).toContainText("On the canvas now");
  await rewrite(a, "Alpha", { text: plain(5) });
  await expect(shown(page)).toContainText("Text 5");
  await undo(page);
  await expect(page.locator(".p-error")).toContainText("the card changed meanwhile");
  expect(await saved(a, "Alpha")).toMatchObject({ n: 5, content: plain(5) });
});

test("a card that changed meanwhile is not overwritten, the user can try again", async ({ page }) => {
  const a = await four(page);
  await open(page);
  await pick(page, 2);
  const { release, calls } = await slow(page, "revert");
  await putBack(page, 2).click();
  await expect.poll(calls).toBe(1);
  await rewrite(a, "Alpha", { text: plain(5) });
  release();
  await expect(page.locator(".p-notice")).toContainText("The card changed meanwhile. Version 2 was not put back.");
  expect((await saved(a, "Alpha")).content).toBe(plain(5));
  await expect(rows(page).first()).toHaveText(/^v5On the canvas now/);
  await expect(shown(page)).toContainText("Text 2");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator(".p-notice")).toContainText("Version 2 is on the canvas. Version 5 stays in the list.");
  // The refused step is gone: 1 undo takes back the one that worked.
  await undo(page);
  await expect.poll(async () => (await saved(a, "Alpha")).content).toBe(plain(5));
});

test("an old version has no comments, C shows the current one", async ({ page }) => {
  await four(page);
  await open(page);
  await page.keyboard.press("c");
  await shown(page).locator("h2").click();
  await page.getByPlaceholder("What should change here?").fill("Shorter");
  await page.keyboard.press("Enter");
  const pins = full(page).locator(".p-pin");
  await expect(pins).toHaveCount(1);
  await pick(page, 3);
  await expect(shown(page)).toContainText("Text 3");
  await expect(pins).toHaveCount(0);
  await expect(comments(page)).toHaveAttribute("aria-pressed", "false");
  await shown(page).locator("h2").click();
  await expect(page.getByPlaceholder("What should change here?")).toHaveCount(0);
  await page.keyboard.press("c");
  await expect(shown(page)).toContainText("Text 4");
  await expect(pins).toHaveCount(1);
  await expect(comments(page)).toHaveAttribute("aria-pressed", "true");
});

test("Escape goes from two versions to the old one, to the current one and to the canvas", async ({ page }) => {
  await four(page, "html");
  await open(page);
  await pick(page, 2);
  await expect(pageIn(page)).toHaveText("Page 2");
  await pair(page).click();
  await expect(shown(page)).toHaveCount(2);
  await expect(pageIn(page, 1)).toHaveText("Page 4");
  // From inside the page, over the bridge.
  await pageIn(page).click();
  await page.keyboard.press("Escape");
  await expect(shown(page)).toHaveCount(1);
  await expect(pageIn(page)).toHaveText("Page 2");
  await message(page).fill("Half a mess");
  await pageIn(page).click();
  await page.keyboard.press("Escape");
  await expect(pageIn(page)).toHaveText("Page 4");
  await expect(picked(page)).toContainText("v4");
  await page.keyboard.press("Escape");
  await expect(full(page)).toHaveCount(0);
  await expect(message(page)).toHaveValue("Half a mess");
});

test("two versions side by side: the same size, each scrolls on its own", async ({ page }) => {
  await four(page, "html");
  await open(page);
  await pick(page, 2);
  await pair(page).click();
  await expect(pair(page)).toHaveAttribute("aria-pressed", "true");
  const sides = full(page).getByRole("article");
  await expect(sides).toHaveCount(2);
  await expect(sides.nth(0)).toHaveAccessibleName("Version 2");
  await expect(sides.nth(1)).toHaveAccessibleName("Now");
  await grown(page);
  const [a, b] = [await box(shown(page).nth(0)), await box(shown(page).nth(1))];
  for (const side of ["width", "height", "y"] as const) expect(a[side]).toBeCloseTo(b[side], 1);
  expect(a.width / a.height).toBeCloseTo(420 / (300 - 33), 0);
  expect(a.width).toBeLessThanOrEqual(420 * 1.2 + 1);
  await expect(pageIn(page, 1)).toHaveText("Page 4");
  await pageIn(page).hover();
  await page.mouse.wheel(0, 300);
  const top = (at: number) => shown(page).nth(at).frameLocator("iframe").frameLocator("iframe").locator("html").evaluate((e) => e.scrollTop);
  await expect.poll(() => top(0)).toBeGreaterThan(100);
  expect(await top(1)).toBe(0);
  // Another version on the left, still next to the current one.
  await page.keyboard.press("ArrowUp");
  await expect(pageIn(page)).toHaveText("Page 3");
  await expect(full(page).locator("iframe")).toHaveCount(2);
});

test("the agent writes while the user looks at an old version: the look stays, the list grows", async ({ page }) => {
  const a = await four(page);
  await open(page);
  await pick(page, 2);
  await expect(shown(page)).toContainText("Text 2");
  await rewrite(a, "Alpha", { text: plain(5) });
  await expect(rows(page)).toHaveCount(5);
  await expect(rows(page).first()).toHaveText(/^v5On the canvas now/);
  await expect(shown(page)).toContainText("Text 2");
  await expect(picked(page)).toContainText("v2");
  await page.keyboard.press("Escape");
  await expect(shown(page)).toContainText("Text 5");
  // At the current one the new one comes by itself.
  await rewrite(a, "Alpha", { text: plain(6) });
  await expect(shown(page)).toContainText("Text 6");
  await expect(picked(page)).toContainText("v6");
});

test("the message and chip describe the visible version while the selected one loads", async ({ page }) => {
  const a = await four(page);
  const { release } = await slow(page, "version", { all: true });
  await open(page);
  await pick(page, 1);
  await expect(picked(page)).toContainText("v1");
  await expect(shown(page)).toContainText("Text 4");
  const chip = page.locator(".p-chips > li");
  expect((await a.say("Use what I see")).context).not.toContain("looking at version");
  await expect(chip).toHaveText("Alpha");
  release();
  await expect(chip).toContainText("looking at version 1");
});

test("a message says which old version the user looks at", async ({ page }) => {
  const a = await four(page);
  await open(page);
  const padding = await page.locator(".p-chips > li").evaluate((el) => {
    const { paddingLeft, paddingRight } = getComputedStyle(el);
    return { paddingLeft, paddingRight };
  });
  expect(padding.paddingRight).toBe(padding.paddingLeft);
  await pick(page, 2);
  await expect(page.locator(".p-chips")).toContainText("Alpha, looking at version 2");
  const old = await a.say("Take the title from here");
  expect(old.context).toContain("looking at version 2 of");
  await a.idle();
  await page.keyboard.press("Escape");
  await expect(page.locator(".p-chips")).not.toContainText("looking at");
  expect((await a.say("And now")).context).not.toContain("looking at version");
});

test("the old page stays until the next one has loaded, a late answer never shows", async ({ page }) => {
  await four(page, "html");
  await open(page);
  // What the user sees in every frame: the title of the page in front, "" = nothing.
  await page.evaluate(() => {
    const seen: string[] = [];
    Object.assign(window, { seen, watch: true });
    const look = () => {
      const front = Array.from(document.querySelectorAll(".p-full .p-layer:not([data-next]) iframe"));
      const number = front.length === 1 ? front[0]?.getAttribute("srcdoc")?.match(/Page (\d)/)?.[1] : undefined;
      const label = document.querySelector(".p-version-tag")?.textContent ?? "Version 4";
      const chip = document.querySelector(".p-chip-version")?.textContent ?? ", looking at version 4";
      seen.push(label === `Version ${number}` && chip === `, looking at version ${number}` ? String(number) : `${number}: ${label}, ${chip}`);
      if ((window as unknown as { watch: boolean }).watch) requestAnimationFrame(look);
    };
    look();
  });
  // The first asked version answers last.
  let release = () => {};
  const held = new Promise<void>((r) => { release = r; });
  await page.route("**/api/rpc/version", async (r) => { if (r.request().postDataJSON().input.n === 2) await held; await r.continue(); });
  await page.keyboard.press("ArrowDown");
  await expect(pageIn(page)).toHaveText("Page 3");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(pageIn(page)).toHaveText("Page 1");
  release();
  await painted(page);
  await expect(picked(page)).toContainText("v1");
  await expect(pageIn(page)).toHaveText("Page 1");
  expect(await full(page).locator("iframe").count()).toBeLessThanOrEqual(2);
  const seen = await page.evaluate(() => { Object.assign(window, { watch: false }); return (window as unknown as { seen: string[] }).seen; });
  expect([...new Set(seen)]).toEqual(["4", "3", "1"]);
});

test("an old page runs in the sandbox like the current one", async ({ page }) => {
  const a = await start(page, [{ name: "Alpha", html: "<h1>Old</h1><script>try { top.document.title = 'out'; } catch { document.querySelector('h1').textContent = 'Kept in'; } fetch('/api/probe/x').catch(() => {})</script>", x: 0, y: 0, w: 420, h: 300 }]);
  await rewrite(a, "Alpha", { html: html(2) });
  await expect(chip(page, "Alpha")).toHaveText("v2");
  await chip(page, "Alpha").click();
  await expect(rows(page)).toHaveCount(2);
  const { probes } = await a.post<{ probes: number }>("probe");
  await pick(page, 1);
  await expect(pageIn(page)).toHaveText("Kept in");
  for (const frame of await full(page).locator("iframe").all()) await expect(frame).toHaveAttribute("sandbox", "allow-scripts");
  expect((await a.post<{ probes: number }>("probe")).probes).toBe(probes + 1);
});

test("a narrow window puts the panel under the card and the versions one above the other", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const a = await start(page, [{ name: "Alpha", text: plain(1), x: 0, y: 0, w: 420, h: 300 }]);
  await rewrite(a, "Alpha", { text: plain(2) });
  await settled(page);
  await chip(page, "Alpha").click();
  await pick(page, 1);
  await pair(page).click();
  await grown(page);
  const [top, bottom] = [await box(shown(page).nth(0)), await box(shown(page).nth(1))];
  expect(bottom.y).toBeGreaterThan(top.y + top.height);
  expect((await box(panel(page))).y).toBeGreaterThan(bottom.y + bottom.height - 1);
  await expect(card(page, "Alpha")).toHaveCount(1);
  await page.getByRole("button", { name: "Latest messages" }).click();
  await expect(page.locator(".p-timeline")).toBeVisible();
  await expect.poll(async () => (await box(shown(page).first())).height).toBeGreaterThan(120);
  const tag = await box(full(page).locator(".p-version-tag").first());
  expect((await box(shown(page).first())).y).toBeGreaterThanOrEqual(tag.y + tag.height);
  await expect(putBack(page, 1)).toBeInViewport({ ratio: 1 });
  await pair(page).click();
  await expect(picked(page)).toBeVisible();
});

test("a page put back from side by side stays until the agent's next one has loaded", async ({ page }) => {
  const a = await four(page, "html");
  await open(page);
  await pick(page, 1);
  await pair(page).click();
  await expect(full(page).locator(".p-full-card")).toHaveCount(2);
  await putBack(page, 1).click();
  await expect(full(page).locator(".p-full-card")).toHaveCount(1);
  await expect(pageIn(page)).toHaveText("Page 1");
  await page.evaluate(() => {
    const w = window as Window & { waited?: boolean };
    new MutationObserver(() => { w.waited ||= !!document.querySelector(".p-full .p-layer[data-next]"); }).observe(document.body, { subtree: true, childList: true, attributes: true });
  });
  await rewrite(a, "Alpha", { html: html(5) });
  await expect(pageIn(page)).toHaveText("Page 5");
  expect(await page.evaluate(() => (window as Window & { waited?: boolean }).waited)).toBe(true);
});
