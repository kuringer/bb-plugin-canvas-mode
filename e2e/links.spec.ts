// Arrows between cards: the user pulls one from a dot at the side of a card.
import { expect, type Page, test } from "@playwright/test";
import type { Snapshot } from "../shared/model";
import { type Agent, away, box, drag, flap, idOf, node, nodes, saved, settled, shot, start, text, undo } from "./actions";

const arrow = (page: Page) => page.locator(".p-link-arrow");
const words = (page: Page) => page.locator(".p-link-words");
const links = async (a: Agent) => (await a.post<Snapshot>("rpc/canvas")).links.map(({ from, to, label }) => ({ from, to, label }));
async function dot(page: Page, name: string, side: string) {
  const b = await box(node(page, name));
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  const d = await box(page.locator(`.p-link-dot[data-side="${side}"]`));
  return { x: d.x + d.width / 2, y: d.y + d.height / 2 };
}
async function pull(page: Page, from: string, to: string, side = "right") {
  const d = await dot(page, from, side), t = await box(node(page, to));
  await page.mouse.move(d.x, d.y);
  await page.mouse.down();
  await page.mouse.move(t.x + t.width / 2, t.y + t.height / 2, { steps: 8 });
  await expect(page.locator(".p-link-target")).toBeVisible();
  await page.mouse.up();
}
/** Where a line starts and ends on the screen. */
const ends = (page: Page, parts = [0, 1]) => arrow(page).locator(".p-link-line").evaluate((p, parts) => {
  const path = p as SVGPathElement, m = path.getScreenCTM() as DOMMatrix;
  return parts.map((part) => { const q = path.getPointAtLength(part * path.getTotalLength()).matrixTransform(m); return { x: Math.round(q.x), y: Math.round(q.y) }; });
}, parts);

test("an arrow is pulled from card to card, gets words, follows the card, goes and comes back", async ({ page }) => {
  const agent = await start(page, [text("One", 0), text("Two", 500)]);
  const [one, two] = [await idOf(page, "One"), await idOf(page, "Two")];
  await pull(page, "One", "Two");
  await expect(arrow(page)).toHaveCount(1);
  await expect.poll(() => links(agent)).toEqual([{ from: one, to: two, label: "" }]);
  // The new arrow is selected: Enter writes on it.
  await page.keyboard.press("Enter");
  await page.getByLabel("Words on the arrow").fill("leads to");
  await shot(page, "arrow-words");
  await page.keyboard.press("Enter");
  await expect.poll(() => links(agent)).toEqual([{ from: one, to: two, label: "leads to" }]);
  await shot(page, "arrow-selected");
  await away(page);
  await expect(words(page)).toHaveText("leads to");
  await shot(page, "arrow");

  await drag(page, "Two", 0, 260);
  await expect.poll(async () => { const b = await box(node(page, "Two")), end = (await ends(page))[1]; return end && Math.abs(end.y - b.y - b.height / 2) < 12 && Math.abs(end.x - b.x) < 12; }).toBe(true);
  await undo(page);

  await words(page).getByText("leads to").click();
  await page.keyboard.press("Backspace");
  await expect(arrow(page)).toHaveCount(0);
  await expect.poll(() => links(agent)).toEqual([]);
  await expect(nodes(page)).toHaveCount(2);
  await undo(page);
  await expect(words(page)).toHaveText("leads to");
  await undo(page);
  await expect(words(page)).toHaveCount(0);
  await undo(page);
  await expect(arrow(page)).toHaveCount(0);
  await expect.poll(() => links(agent)).toEqual([]);
});

test("an arrow that ends nowhere, on its own card or with Escape is not drawn", async ({ page }) => {
  const agent = await start(page, [text("One", 0), text("Two", 500)]);
  const t = await box(node(page, "Two"));
  const over = { x: t.x + 60, y: t.y + 60 };
  for (const how of ["nowhere", "itself", "escape"]) {
    const d = await dot(page, "One", "right"), own = await box(node(page, "One"));
    await page.mouse.move(d.x, d.y);
    await page.mouse.down();
    const at = how === "nowhere" ? { x: d.x + 40, y: own.y + own.height + 80 } : how === "itself" ? { x: own.x + 60, y: own.y + 90 } : over;
    await page.mouse.move(at.x, at.y, { steps: 5 });
    await expect(page.locator(".p-link-pulled")).toHaveCount(1);
    if (how === "escape") await page.keyboard.press("Escape");
    await page.mouse.up();
    await expect(page.locator(".p-link-pulled")).toHaveCount(0);
  }
  await expect(arrow(page)).toHaveCount(0);
  expect(await links(agent)).toEqual([]);
  await expect(nodes(page).and(page.locator(".selected"))).toHaveCount(0);
});

test("a click on the line selects it, Delete removes the arrow and never a card", async ({ page }) => {
  const agent = await start(page, [text("One", 0), text("Two", 500)]);
  await agent.tool("canvas_mode_link", { items: [{ from: await idOf(page, "One"), to: await idOf(page, "Two"), label: "then" }] });
  await expect(arrow(page)).toHaveCount(1);
  await node(page, "One").locator(".p-head").click();
  const [at] = await ends(page, [0.3]);
  await page.mouse.click(at?.x ?? 0, at?.y ?? 0);
  await expect(arrow(page)).toHaveAttribute("data-selected", "true");
  await expect(page.locator(".react-flow__node.selected")).toHaveCount(0);
  // A marked card takes the keys back.
  await node(page, "One").locator(".p-head").click();
  await expect(arrow(page)).not.toHaveAttribute("data-selected", "true");
  await words(page).getByText("then").click();
  await page.getByRole("button", { name: "Delete arrow" }).click();
  await expect(arrow(page)).toHaveCount(0);
  await expect(nodes(page)).toHaveCount(2);
  await expect.poll(() => links(agent)).toEqual([]);
});

test("the arrow of a card in a folder leads to the folder, and inside only its own arrows are seen", async ({ page }) => {
  const agent = await start(page, [text("One", 0), text("Two", 400), text("Three", 800)]);
  const [one, two, three] = [await idOf(page, "One"), await idOf(page, "Two"), await idOf(page, "Three")];
  await agent.tool("canvas_mode_link", { items: [{ from: one, to: two }, { from: two, to: three, label: "inside" }] });
  await expect(arrow(page)).toHaveCount(2);
  await agent.post("rpc/group", { ids: [two, three] });
  await expect(flap(page)).toBeVisible();
  await expect(arrow(page)).toHaveCount(1);
  await expect(page.locator(".p-link-line[data-dashed]")).toHaveCount(1);
  await settled(page);
  await shot(page, "arrow-folder");
  await page.locator(".p-folder").dblclick();
  await expect(nodes(page)).toHaveCount(2);
  await expect(words(page)).toHaveText("inside");
  await expect(arrow(page)).toHaveCount(1);
  expect(await links(agent)).toHaveLength(2);
  expect((await saved(agent, "Two")).parent).not.toBeNull();
});

test("the words keep what was written when the user clicks elsewhere, Escape gives them up", async ({ page }) => {
  const agent = await start(page, [text("One", 0), text("Two", 500)]);
  await agent.tool("canvas_mode_link", { items: [{ from: await idOf(page, "One"), to: await idOf(page, "Two"), label: "old" }] });
  await words(page).getByText("old").dblclick();
  await page.getByLabel("Words on the arrow").fill("lost");
  await page.keyboard.press("Escape");
  await expect(words(page)).toHaveText("old");
  await page.keyboard.press("Enter");
  await page.getByLabel("Words on the arrow").fill("kept");
  await away(page);
  await expect(words(page)).toHaveText("kept");
  await expect.poll(async () => (await links(agent))[0]?.label).toBe("kept");
});

const message = (page: Page) => page.getByLabel("Message", { exact: true });
/** The rpc waits for the returned release. */
async function slow(page: Page, rpc: string) {
  let release = () => {}, calls = 0;
  const held = new Promise<void>((r) => { release = r; });
  await page.route(`**/api/rpc/${rpc}`, async (route) => { if (++calls === 1) await held; await route.continue(); });
  return { release, calls: () => calls };
}

test("a click on a dot that lies over the next card selects that card", async ({ page }) => {
  const agent = await start(page, [text("One", 0), { ...text("Two", 284), w: 260 }]);
  const zoom = () => page.locator(".react-flow__viewport").evaluate((e) => new DOMMatrix(getComputedStyle(e).transform).a);
  const c = await box(node(page, "One"));
  await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2);
  await page.keyboard.down("Control");
  await expect(async () => { await page.mouse.wheel(0, 12); expect(await zoom()).toBeLessThan(0.32); }).toPass({ intervals: [20] });
  await page.keyboard.up("Control");
  await settled(page);
  const at = await dot(page, "One", "right"), two = await box(node(page, "Two"));
  const x = two.x + 4, y = at.y;
  await page.mouse.move(x, y, { steps: 5 });
  await expect(page.locator('.p-link-dot[data-side="right"]')).toHaveCount(1);
  await page.mouse.click(x, y);
  await expect(node(page, "Two")).toHaveClass(/selected/);
  await expect(arrow(page)).toHaveCount(0);
  expect(await links(agent)).toEqual([]);
});

test("a click into the message ends the words and keeps the keyboard there", async ({ page }) => {
  const agent = await start(page, [text("One", 0), text("Two", 500)]);
  await agent.tool("canvas_mode_link", { items: [{ from: await idOf(page, "One"), to: await idOf(page, "Two"), label: "old" }] });
  await words(page).getByText("old").dblclick();
  await page.getByLabel("Words on the arrow").fill("new");
  await message(page).click();
  await expect(words(page)).toContainText("new");
  await expect(message(page)).toBeFocused();
  await page.keyboard.type("change this");
  await expect(message(page)).toHaveValue("change this");
});

test("a message waits for the undo of an arrow that is still being saved", async ({ page }) => {
  const agent = await start(page, [text("One", 0), text("Two", 500)]);
  const save = await slow(page, "link");
  await page.route("**/api/rpc/unlink", async (r) => { await new Promise((d) => setTimeout(d, 100)); await r.continue(); });
  await pull(page, "One", "Two");
  await expect.poll(save.calls).toBe(1);
  await undo(page);
  const sent = agent.say("Look");
  await page.waitForTimeout(150);
  save.release();
  expect((await sent).context).not.toContain("Arrows the user drew");
  expect(await links(agent)).toEqual([]);
});

test("a message waits for the words written just before it", async ({ page }) => {
  const agent = await start(page, [text("One", 0), text("Two", 500)]);
  await agent.tool("canvas_mode_link", { items: [{ from: await idOf(page, "One"), to: await idOf(page, "Two"), label: "old" }] });
  const save = await slow(page, "link");
  await words(page).getByText("old").dblclick();
  await page.getByLabel("Words on the arrow").fill("new");
  await page.keyboard.press("Enter");
  await expect.poll(save.calls).toBe(1);
  const sent = agent.say("Look");
  await page.waitForTimeout(150);
  save.release();
  expect((await sent).context).toContain('on it: "new"');
});

test("an arrow drawn twice during a slow save is 1 step back", async ({ page }) => {
  const agent = await start(page, [text("One", 0), text("Two", 500)]);
  const x = (await saved(agent, "Two")).x;
  await drag(page, "Two", 80, 0);
  await expect.poll(async () => (await saved(agent, "Two")).x).not.toBe(x);
  const save = await slow(page, "link");
  await pull(page, "One", "Two");
  await expect.poll(save.calls).toBe(1);
  await pull(page, "One", "Two");
  save.release();
  await expect(arrow(page)).toHaveCount(1);
  await undo(page);
  await expect(arrow(page)).toHaveCount(0);
  await undo(page);
  await expect.poll(async () => (await saved(agent, "Two")).x).toBe(x);
  expect(save.calls()).toBe(1);
});

test("arrows under 1 line go together: a refused delete leaves them all", async ({ page }) => {
  const agent = await start(page, [text("One", 0), text("Two", 400), text("Three", 800)]);
  const [one, two, three] = [await idOf(page, "One"), await idOf(page, "Two"), await idOf(page, "Three")];
  await agent.tool("canvas_mode_link", { items: [{ from: one, to: two, label: "First" }, { from: one, to: three, label: "Second" }] });
  await agent.post("rpc/group", { ids: [two, three] });
  await expect(arrow(page)).toHaveCount(1);
  const both = async () => (await links(agent)).map((l) => l.label);
  let calls = 0;
  await page.route("**/api/rpc/unlink", (route) => (++calls === 1 ? route.fulfill({ status: 503, json: { message: "down" } }) : route.continue()));
  const remove = async () => {
    await words(page).getByText("First, Second").click();
    await page.getByRole("button", { name: "Delete 2 arrows" }).click();
  };
  await remove();
  await expect.poll(() => calls).toBe(1);
  await expect(words(page)).toHaveText("First, Second");
  expect(await both()).toEqual(["First", "Second"]);
  await remove();
  await expect.poll(both).toEqual([]);
  await undo(page);
  await expect.poll(both).toEqual(["First", "Second"]);
});

test("words of the agent put back by undo are not told as the user's", async ({ page }) => {
  const agent = await start(page, [text("One", 0), text("Two", 500)]);
  await agent.tool("canvas_mode_link", { items: [{ from: await idOf(page, "One"), to: await idOf(page, "Two"), label: "agent words" }] });
  await words(page).getByText("agent words").dblclick();
  await page.getByLabel("Words on the arrow").fill("mine");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await links(agent))[0]?.label).toBe("mine");
  expect((await agent.say("One")).context).toContain('on it: "mine"');
  await undo(page);
  await expect.poll(async () => (await links(agent))[0]?.label).toBe("agent words");
  expect((await agent.say("Two")).context).toContain('on it, words of the agent: "agent words"');
});

test("a selected card does not cover the words of an arrow next to it", async ({ page }) => {
  const agent = await start(page, [text("One", 0), text("Two", 340)]);
  await agent.tool("canvas_mode_link", { items: [{ from: await idOf(page, "One"), to: await idOf(page, "Two"), label: "watch this first" }] });
  const two = await box(node(page, "Two"));
  await page.mouse.click(two.x + two.width / 2, two.y + 12);
  await expect(node(page, "Two")).toHaveClass(/selected/);
  const w = await box(words(page));
  expect(w.x + w.width).toBeGreaterThan(two.x + 4);
  expect(await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest(".p-link-words"), [w.x + w.width - 3, w.y + w.height / 2] as const)).toBe(true);
});

test("between close cards neither the words nor a dot lie on the tip of an arrow", async ({ page }) => {
  const agent = await start(page, [text("One", 0), text("Two", 340)]);
  await agent.tool("canvas_mode_link", { items: [{ from: await idOf(page, "One"), to: await idOf(page, "Two"), label: "watch this first" }] });
  const two = await box(node(page, "Two"));
  await page.mouse.click(two.x + two.width / 2, two.y + 12);
  await expect(page.locator(".p-link-dot")).toHaveCount(4);
  const tip = await box(arrow(page).locator(".p-link-tip"));
  const apart = (b: typeof tip) => b.x >= tip.x + tip.width || tip.x >= b.x + b.width || b.y >= tip.y + tip.height || tip.y >= b.y + b.height;
  expect(apart(await box(words(page)))).toBe(true);
  const d = await box(page.locator('.p-link-dot[data-side="left"]'));
  // What is seen of the dot, not the room to grab it.
  expect(apart({ x: d.x + d.width / 2 - 6, y: d.y + d.height / 2 - 6, width: 12, height: 12 })).toBe(true);
});

test("2 arrows between close cards: the words of one do not cover the other", async ({ page }) => {
  const agent = await start(page, [text("One", 0), text("Two", 340)]);
  const [one, two] = [await idOf(page, "One"), await idOf(page, "Two")];
  await agent.tool("canvas_mode_link", { items: [{ from: one, to: two, label: "there" }, { from: two, to: one, label: "back" }] });
  await expect(words(page)).toHaveCount(2);
  for (const tip of await page.locator(".p-link-tip").all()) for (const word of await words(page).all()) {
    const a = await box(tip), b = await box(word);
    expect(b.y >= a.y + a.height || a.y >= b.y + b.height).toBe(true);
  }
  await page.screenshot({ path: "/tmp/tips-two.png" });
});
