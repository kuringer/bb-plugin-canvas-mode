// 1 canvas for more threads: the offer, the picker, what both pages show, and the way out.
import { expect, type Page, test } from "@playwright/test";
import type { Snapshot } from "../shared/model";
import { nodes, settled, shot, start, text, undo } from "./actions";

/** Another thread with cards. Its title is unique: the tests share 1 server. */
async function other(page: Page, name: string, cards: object[]) {
  const threadId = `thr_${test.info().testId.slice(-12)}${test.info().retry}${name.toLowerCase()}`;
  const title = `${name} ${threadId.slice(4)}`;
  const post = async (path: string, input: object = {}) => {
    const res = await page.request.post(`/api/${path}`, { data: { threadId, input } });
    expect(res.ok()).toBe(true);
    return await res.json();
  };
  await post("thread", { title });
  for (const card of cards) await post("tool/canvas_mode_create", card);
  return { threadId, title, post };
}
const picker = (page: Page) => page.getByRole("dialog", { name: "Use the canvas of another thread" });
const shared = (page: Page) => page.getByRole("button", { name: /^Shared with/ });
const openPicker = async (page: Page) => {
  await page.locator(".react-flow__pane").click({ button: "right", position: { x: 20, y: 400 } });
  await page.getByRole("menuitem", { name: "Use the canvas of another thread…" }).click();
  await expect(picker(page)).toBeVisible();
};
const choose = async (page: Page, title: string) => {
  const find = page.getByLabel("Search threads");
  await expect(picker(page).getByRole("listitem").first()).toBeVisible();
  if (await find.count()) await find.fill(title);
  await picker(page).getByRole("button", { name: title }).click();
};

test("an empty canvas takes the cards of another thread, and both see each other's changes", async ({ page, context }) => {
  const old = await other(page, "Duna", [text("Map", 0), text("Parts", 320)]);
  const a = await start(page);
  await shot(page, "share-empty");
  await page.getByRole("button", { name: "Use the canvas of another thread…" }).click();
  await shot(page, "share-picker");
  await choose(page, old.title);
  await expect(nodes(page)).toHaveCount(2);
  await expect(shared(page)).toBeVisible();
  await expect(picker(page)).toHaveCount(0);
  await settled(page);
  const second = await context.newPage();
  await second.goto(`/?t=${old.threadId}`);
  await expect(nodes(second)).toHaveCount(2);
  await a.tool("canvas_mode_create", text("New", 640));
  await expect(nodes(second).filter({ hasText: "New" })).toBeVisible();
  await expect(shared(second)).toBeVisible();
  await shot(page, "share-canvas");
});

test("with cards of its own it says where they go, Escape and Back change nothing", async ({ page }) => {
  const old = await other(page, "Duna", [text("Map", 0)]);
  await start(page, [text("Mine", 0)]);
  await openPicker(page);
  await page.keyboard.press("Escape");
  await expect(picker(page)).toHaveCount(0);
  await openPicker(page);
  await choose(page, old.title);
  await expect(picker(page)).toContainText("Your own cards (1) move");
  await shot(page, "share-ask");
  await page.getByRole("button", { name: "Back" }).click();
  await expect(nodes(page)).toHaveCount(1);
  await choose(page, old.title);
  await page.getByRole("button", { name: "Share the canvas" }).click();
  await expect(nodes(page)).toHaveCount(2);
  const [map, mine] = await Promise.all(["Map", "Mine"].map((t) => nodes(page).filter({ hasText: t }).boundingBox()));
  expect(mine?.y).toBeGreaterThan((map?.y ?? 0) + (map?.height ?? 0));
});

test("who stops sharing has an empty canvas, and an undo from before does nothing to the others", async ({ page }) => {
  const old = await other(page, "Duna", [text("Map", 0), text("Parts", 320)]);
  const a = await start(page);
  await a.post("rpc/share", { withId: old.threadId });
  await expect(nodes(page)).toHaveCount(2);
  await settled(page);
  await nodes(page).filter({ hasText: "Parts" }).locator(".p-head").click();
  await page.keyboard.press("Backspace");
  await expect(nodes(page)).toHaveCount(1);
  await page.locator(".react-flow__pane").click({ position: { x: 5, y: 300 } });
  await shared(page).click();
  await page.getByRole("button", { name: "Stop sharing here" }).click();
  await shot(page, "share-leave");
  await page.getByRole("button", { name: "Stop sharing", exact: true }).click();
  await expect(page.getByText("The canvas is empty")).toBeVisible();
  await expect(shared(page)).toHaveCount(0);
  await undo(page);
  const left = await old.post("rpc/canvas");
  expect(left.artifacts).toHaveLength(1);
  expect(left.others).toBeUndefined();
});

test("unsent comments keep the thread on the canvas, and the panel says why", async ({ page }) => {
  const old = await other(page, "Duna", [text("Map", 0)]);
  const a = await start(page);
  const { artifacts } = await a.post<Snapshot>("rpc/share", { withId: old.threadId });
  await expect(nodes(page)).toHaveCount(1);
  await a.post("rpc/putComment", { draft: { artifactId: artifacts[0]?.id, text: "Bigger", anchor: { kind: "words", label: "Map", key: "p", quote: "Map", x: 50, y: 50, rev: 1 } } });
  await shared(page).click();
  await page.getByRole("button", { name: "Stop sharing here" }).click();
  await page.getByRole("button", { name: "Stop sharing", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText("Send or remove your comments first.");
  await shot(page, "share-comments");
  await expect(nodes(page)).toHaveCount(1);
});

test("another window of the thread goes to the shared canvas by itself", async ({ page }) => {
  const old = await other(page, "Duna", [text("Map", 0)]);
  const a = await start(page, [text("Mine", 0)]);
  await a.post("rpc/share", { withId: old.threadId });
  await expect(nodes(page)).toHaveCount(2);
  await expect(shared(page)).toBeVisible();
});

test("words still in the editor stay in the note when another window leaves the canvas", async ({ page }) => {
  const old = await other(page, "Duna", [{ name: "Note", note: "Old words" }]);
  const a = await start(page);
  await a.post("rpc/share", { withId: old.threadId });
  await expect(nodes(page)).toHaveCount(1);
  await settled(page);
  await nodes(page).locator(".p-note-text").dblclick();
  const field = nodes(page).locator("textarea");
  await field.fill("Typed a moment ago");
  await a.post("rpc/leave");
  await expect(page.getByText("The canvas is empty")).toBeVisible();
  await expect.poll(async () => (await old.post("rpc/canvas")).artifacts[0].content).toBe("Typed a moment ago");
});
