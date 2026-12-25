import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import type { Snapshot } from "../shared/model";
import { away, box, card, idOf, start, text } from "./actions";

const clip = fileURLToPath(new URL("./fixtures/clip.webm", import.meta.url));
const line = (name: string, value: number) => ({ name, values: [value, value + 1] });

test("the arrow goes to the next card when the focused video ends", async ({ page }) => {
  await start(page, [{ name: "Clip", video: clip, x: 0, y: 0, w: 480, h: 306 }, text("Next", 560)]);
  await card(page, "Clip").locator(".p-head").dblclick();
  const full = page.getByRole("region", { name: "Full view: Clip" });
  const play = full.getByRole("button", { name: "Play Clip" });
  const video = full.locator("video");
  await play.click();
  await expect(video).toBeFocused();
  await expect(video).toHaveAttribute("controls");
  // Seek, then let the actual media playback end without changing focus.
  await video.evaluate((v: HTMLVideoElement) => { v.currentTime = v.duration - 0.1; });
  await expect(play).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("region", { name: "Full view: Next" })).toBeVisible();
});

test("numbers on a chart distinguish small nonzero values and steps", async ({ page }) => {
  const chart = (values: number[]) => ({ type: "bar", labels: ["First", "Second"], series: [{ name: "Rate", values }] });
  await start(page, [
    { name: "Small", chart: chart([0.0012, 0.0034]), x: 0, y: 0, w: 410, h: 230 },
    { name: "Step", chart: chart([0.1, 0.06]), x: 460, y: 0, w: 410, h: 230 },
  ]);
  const small = card(page, "Small").getByRole("img");
  const step = card(page, "Step").getByRole("img");
  const ticks = (svg: typeof step) => svg.locator(":scope > g > line + text").allTextContents();
  expect(await small.locator("title").allTextContents()).toEqual(["First, Rate: 0.0012", "Second, Rate: 0.0034"]);
  expect(await small.getAttribute("aria-label")).toBe("Rate: First 0.0012, Second 0.0034");
  expect(await small.locator(".p-value").allTextContents()).toEqual(["0.0012", "0.0034"]);
  expect(await ticks(step)).toEqual(["0", "0.025", "0.05", "0.075", "0.1"]);
});

test("averages on a chart stay short enough for the labels over the bars", async ({ page }) => {
  const labels = ["Mon", "Tue", "Wed", "Thu", "Fri"];
  await start(page, [{ name: "Averages", chart: { type: "bar", unit: "%", labels, series: [{ name: "Avg", values: [100 / 3, 200 / 3, 41.23456, 2 / 3, 60] }] }, x: 0, y: 0, w: 410, h: 230 }]);
  const svg = card(page, "Averages").getByRole("img");
  await expect(svg.locator(".p-value")).toHaveText(["33.33", "66.67", "41.23", "0.667", "60"]);
  await expect(svg.locator("title").first()).toHaveText("Mon, Avg: 33.33 %");
});

test("a revision removes all polylines it drops", async ({ page }) => {
  const chart = (series: ReturnType<typeof line>[]) => ({ type: "line", labels: ["First", "Second"], series });
  const a = await start(page, [{ name: "Trends", chart: chart([line("B", 9), line("A", 3), line("A", 5)]) }]);
  const plot = card(page, "Trends").locator("svg.p-chart");
  await expect(plot.locator("polyline")).toHaveCount(3);
  await a.update(0, { chart: chart([line("A", 7)]) });
  await expect(plot).toHaveAttribute("aria-label", "A: First 7, Second 8");
  await expect(plot.locator("polyline")).toHaveCount(1);
  await expect(plot.locator("rect")).toHaveCount(0);
});

test("restoring the saved text clears the save error", async ({ page }) => {
  const a = await start(page, [{ name: "Scratch", note: "Original" }]);
  let calls = 0;
  await page.route("**/api/rpc/saveNote", async (route) => {
    calls++;
    await route.fulfill({ status: 503, json: { message: "Offline" } });
  });
  const field = page.getByLabel("Note text");
  const error = page.getByText("The last change was not saved.", { exact: false });
  await card(page, "Original").dblclick();
  await field.fill("Changed");
  await field.press("Escape");
  await expect(error).toBeVisible();
  await card(page, "Changed").dblclick();
  await field.fill("Original");
  await field.press("Escape");
  await expect(field).toHaveCount(0);
  const { artifacts } = await a.post<Snapshot>("rpc/canvas");
  expect(artifacts[0]?.content).toBe("Original");
  await expect(error).toHaveCount(0);
  expect(calls).toBe(1);
});

test("Escape during composition does not close the note editor", async ({ page }) => {
  await start(page, [{ name: "Scratch", note: "Original" }]);
  await card(page, "Original").dblclick();
  const field = page.getByLabel("Note text");
  await expect(field).toBeFocused();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", { text: "にほん", selectionStart: 3, selectionEnd: 3 });
  await page.keyboard.press("Escape");
  await expect(field).toBeFocused();
});

test("failed Put back keeps the card in the trash list", async ({ page }) => {
  const a = await start(page, [text("Keep", 0)]);
  await card(page, "Keep").locator(".p-head").click();
  await page.keyboard.press("Backspace");
  const trash = page.getByRole("button", { name: "Trash, 1", exact: true });
  await trash.click();
  const panel = page.locator(".p-trash");
  const restore = panel.getByRole("button", { name: "Put back: Keep" });
  await page.route("**/api/rpc/restore", (route) => route.abort(), { times: 1 });
  await restore.click();
  await expect(page.getByRole("alert").filter({ hasText: "It was not put back" })).toBeVisible();
  const { trashed } = await a.post<Snapshot>("rpc/canvas");
  expect(trashed).toBe(1);
  await expect(restore).toBeVisible();
  await restore.click();
  await expect(card(page, "Keep")).toBeVisible();
});

test("leading blank lines do not hide the note name", async ({ page }) => {
  const a = await start(page, [{ name: "Scratch", note: "Original" }]);
  await card(page, "Original").dblclick();
  const field = page.getByLabel("Note text");
  await field.fill("\nFind recipe");
  await field.press("Escape");
  await expect.poll(async () => (await a.post<Snapshot>("rpc/canvas")).artifacts[0]?.content).toBe("\nFind recipe");
  await card(page, "Find recipe").click();
  const chip = page.getByRole("list", { name: "Message is about" }).getByRole("listitem");
  await expect(chip).toHaveText("Find recipe");
  await page.keyboard.press("Backspace");
  await page.getByRole("button", { name: "Trash, 1", exact: true }).click();
  const panel = page.locator(".p-trash");
  await expect(panel.getByRole("listitem")).toHaveCount(1);
  await expect(panel.getByRole("button", { name: "Put back: Find recipe" })).toBeVisible();
});

test("selected card chips get the dock's height and end padding", async ({ page }) => {
  await start(page, [text("Keep", 0)]);
  await card(page, "Keep").locator(".p-head").click();
  const chip = page.getByRole("list", { name: "Message is about" }).getByRole("listitem");
  await expect(chip).toHaveCSS("height", "24px");
  await expect(chip).toHaveCSS("padding-right", "2px");
});

test("Ctrl shortcuts are shown on Windows", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "platform", { value: "Win32" }));
  await start(page, [text("One", 0), text("Two", 300)]);
  const pane = page.locator(".react-flow__pane");
  const kbd = (name: string) => page.getByRole("menuitem", { name: new RegExp(`^${name}`) }).locator("kbd");
  await pane.click({ button: "right", position: { x: 40, y: 190 } });
  const select = await kbd("Select all").innerText();
  await page.keyboard.press("Escape");
  await away(page);
  await page.keyboard.press("Control+a");
  await expect(page.locator(".react-flow__node.selected")).toHaveCount(2);
  await card(page, "One").locator(".p-head").click({ button: "right" });
  const group = await kbd("New folder").innerText();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+g");
  await page.getByLabel("Folder name").fill("Batch");
  await page.keyboard.press("Enter");
  await page.locator(".p-folder").click({ button: "right" });
  const ungroup = await kbd("Take apart").innerText();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+Shift+g");
  await expect(page.locator(".p-folder")).toHaveCount(0);
  expect([select, group, ungroup]).toEqual(["Ctrl+A", "Ctrl+G", "Ctrl+Shift+G"]);
});

test("editing from the visible part of an arrow reveals its field", async ({ page }) => {
  const a = await start(page, [text("One", 0), text("Two", 650)]);
  await a.tool("canvas_mode_link", { items: [{ from: await idOf(page, "One"), to: await idOf(page, "Two"), label: "words" }] });
  const canvas = page.locator(".p-canvas");
  const bounds = await box(canvas);
  const right = bounds.x + bounds.width;
  const line = page.locator(".p-link-line");
  const at = (fraction: number) => line.evaluate((el: SVGPathElement, fraction) => {
    const p = el.getPointAtLength(fraction * el.getTotalLength()).matrixTransform(el.getScreenCTM() ?? undefined);
    return { x: p.x, y: p.y };
  }, fraction);
  const mid = await at(0.5);
  const dx = right + 110 - mid.x;
  await page.mouse.move(bounds.x + 45, bounds.y + 130);
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(bounds.x + 45 + dx, bounds.y + 130, { steps: 6 });
  await page.mouse.up({ button: "middle" });
  await expect.poll(async () => (await at(0.5)).x).toBeGreaterThan(right + 95);
  const visible = await at(0.07);
  expect(visible.x).toBeLessThan(right - 5);
  await page.mouse.dblclick(visible.x, visible.y);
  const field = page.getByRole("textbox", { name: "Words on the arrow" });
  await expect(field).toBeFocused();
  await expect(field).toBeInViewport({ ratio: 0.99 });
});

test("the old text is saved again when only the answer to the last save got lost", async ({ page }) => {
  const a = await start(page, [{ name: "Scratch", note: "Before" }]);
  const stored = async () => (await a.post<Snapshot>("rpc/canvas")).artifacts.map((c) => c.content);
  await page.route("**/api/rpc/saveNote", async (route) => {
    await route.fetch();
    await route.abort();
  }, { times: 1 });
  const lost = page.waitForEvent("requestfailed", (r) => r.url().endsWith("/rpc/saveNote"));
  const field = page.getByLabel("Note text");
  await card(page, "Before").dblclick();
  await field.fill("Changed");
  await lost;
  expect(await stored()).toEqual(["Changed"]);
  await field.fill("Before");
  await field.press("ControlOrMeta+Enter");
  await expect.poll(stored).toEqual(["Before"]);
  await expect(page.locator(".p-note-error")).toHaveCount(0);
});
