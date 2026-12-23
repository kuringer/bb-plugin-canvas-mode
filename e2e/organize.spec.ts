import { expect, type Locator, type Page, test } from "@playwright/test";
import type { Snapshot } from "../shared/model";
import { shot, start } from "./commentActions";

const text = (name: string, x: number, y = 0) => ({ name, text: `# ${name}\n\nBody of ${name}`, x, y, w: 260, h: 170 });
const three = [text("Alpha", 0), text("Beta", 300), text("Gamma", 600)];
const node = (page: Page, name: string) => page.locator(".react-flow__node", { hasText: name }).last();
const folder = (page: Page) => page.locator(".react-flow__node-folder");
const flap = (page: Page) => page.locator(".p-folder-flap");
const trash = (page: Page) => page.getByRole("button", { name: /^Trash/ });
const heads = (page: Page) => page.locator(".react-flow__node .p-head");
const box = async (el: Locator) => {
  const b = await el.boundingBox();
  if (!b) throw new Error("not on the screen");
  return b;
};
const corner = async (page: Page, side: "left" | "right") => {
  const b = await box(page.locator(".p-canvas"));
  return { x: side === "left" ? b.x + 90 : b.x + b.width - 90, y: b.y + b.height - 60 };
};
const center = async (el: Locator) => {
  const b = await box(el);
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
/** Grabs a card by its head and holds it at a point. */
async function hold(page: Page, name: string, to: { x: number; y: number }) {
  const b = await box(node(page, name).locator(".p-head"));
  await page.mouse.move(b.x + 40, b.y + 8);
  await page.mouse.down();
  await page.mouse.move(b.x + 60, b.y + 30, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 6 });
}
async function mark(page: Page, names: string[]) {
  for (const [i, name] of names.entries()) await node(page, name).locator(".p-head").click(i ? { modifiers: ["ControlOrMeta"] } : {});
}
async function makeFolder(page: Page, names: string[], title: string) {
  await mark(page, names);
  await page.keyboard.press("ControlOrMeta+g");
  await page.getByLabel("Folder name").fill(title);
  await page.keyboard.press("Enter");
  await expect(folder(page)).toContainText(title);
  // The view goes to rest before the next drag.
  await page.waitForTimeout(350);
}

test("a card dragged to the trash is gone, undo and the panel bring it back, emptying is for good", async ({ page }) => {
  const a = await start(page, three);
  await expect(trash(page)).toHaveAccessibleName("Trash, empty");
  await hold(page, "Alpha", await corner(page, "right"));
  await expect(page.locator(".p-zone-right")).toHaveAttribute("data-over", "true");
  await page.waitForTimeout(200);
  await shot(page, "org-trash-over");
  await page.mouse.up();
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
  await expect(trash(page)).toHaveAccessibleName("Trash, 1");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator(".react-flow__node")).toHaveCount(3);
  // It came back to where it was before the drag.
  expect((await a.post<Snapshot>("rpc/canvas")).artifacts.find((c) => c.title === "Alpha")).toMatchObject({ x: 0, y: 0 });

  await mark(page, ["Alpha", "Beta"]);
  await page.keyboard.press("Backspace");
  await trash(page).click();
  const panel = page.locator(".p-trash");
  await expect(panel.getByRole("listitem")).toHaveCount(2);
  await shot(page, "org-trash-open");
  await panel.getByRole("button", { name: "Put back: Alpha" }).click();
  await expect(node(page, "Alpha")).toBeVisible();
  await expect(panel.getByRole("listitem")).toHaveCount(1);
  const row = await center(panel.getByRole("listitem"));
  await page.mouse.move(row.x - 60, row.y);
  await page.mouse.down();
  await page.mouse.move(400, 520, { steps: 6 });
  await page.mouse.up();
  await expect(node(page, "Beta")).toBeVisible();
  const at = await box(node(page, "Beta"));
  expect(400).toBeGreaterThan(at.x);
  expect(400).toBeLessThan(at.x + at.width);

  await node(page, "Beta").locator(".p-head").click();
  await page.keyboard.press("Backspace");
  await trash(page).click();
  await panel.getByRole("button", { name: "Empty trash" }).click();
  await panel.getByRole("button", { name: "Delete 1" }).click();
  await expect(panel).toContainText("The trash is empty.");
  expect((await a.post<Snapshot>("rpc/canvas")).artifacts).toHaveLength(2);
});

test("marked cards dragged to the corner make a folder; it opens, closes and everything can be undone", async ({ page }) => {
  await start(page, three);
  await mark(page, ["Alpha", "Beta"]);
  await hold(page, "Beta", await corner(page, "left"));
  await expect(page.locator(".p-ghost b")).toHaveText("2");
  await page.waitForTimeout(200);
  await shot(page, "org-new-folder-over");
  await page.mouse.up();
  await expect(page.getByLabel("Folder name")).toBeFocused();
  await page.keyboard.type("Drafts");
  await page.keyboard.press("Enter");
  await expect(folder(page)).toContainText("Drafts");
  await expect(flap(page)).toHaveText("2 cards");
  await shot(page, "org-folder");

  await folder(page).locator(".p-folder-flap").dblclick();
  await expect(page.getByRole("navigation", { name: "Path" })).toContainText("Canvas/Drafts");
  await expect(heads(page)).toHaveCount(2);
  await page.waitForTimeout(300);
  await shot(page, "org-inside");
  for (const name of ["Alpha", "Beta"]) await expect(node(page, name)).toBeInViewport({ ratio: 1 });
  const [one, two] = await Promise.all([box(node(page, "Alpha")), box(node(page, "Beta"))]);
  expect(one.x + one.width).toBeLessThan(two.x);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(folder(page)).toBeVisible();
  // The rename, then the folder.
  await page.keyboard.press("ControlOrMeta+z");
  await expect(folder(page)).not.toContainText("Drafts");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(folder(page)).toHaveCount(0);
  await expect(heads(page)).toHaveCount(3);
});

test("a drop on a folder puts the card in; staying over it opens it under the hand", async ({ page }) => {
  const a = await start(page, three);
  await makeFolder(page, ["Alpha"], "Box");
  await hold(page, "Beta", await center(folder(page)));
  await expect(page.locator(".p-folder")).toHaveAttribute("data-over", "over");
  await shot(page, "org-folder-over");
  await page.mouse.up();
  await expect(flap(page)).toHaveText("2 cards");
  await expect(heads(page)).toHaveCount(1);

  await hold(page, "Gamma", await center(folder(page)));
  await expect(page.getByRole("navigation", { name: "Path" })).toContainText("Box");
  await expect(heads(page)).toHaveCount(3);
  await page.mouse.move(640, 480, { steps: 5 });
  await page.waitForTimeout(100);
  const held = await box(node(page, "Gamma"));
  // The card stays in the hand.
  expect(640).toBeGreaterThan(held.x);
  expect(640).toBeLessThan(held.x + held.width);
  await page.mouse.up();
  const { artifacts } = await a.post<Snapshot>("rpc/canvas");
  const box1 = artifacts.find((c) => c.kind === "folder");
  await expect.poll(async () => (await a.post<Snapshot>("rpc/canvas")).artifacts.filter((c) => c.parent === box1?.id).length).toBe(3);
  const dropped = await box(node(page, "Gamma"));
  expect(Math.abs(dropped.x - held.x)).toBeLessThan(3);
  // The undo also returns to the surface the card came from.
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.getByRole("navigation", { name: "Path" })).toHaveCount(0);
  await expect(node(page, "Gamma")).toBeVisible();
  await expect(flap(page)).toHaveText("2 cards");
});

test("out of a folder through the corner and through the path; Escape gives the drag up", async ({ page }) => {
  await start(page, three);
  await makeFolder(page, ["Alpha", "Beta", "Gamma"], "Box");
  await page.keyboard.press("Enter");
  await expect(heads(page)).toHaveCount(3);
  await page.waitForTimeout(300);
  const before = await box(node(page, "Alpha"));
  await hold(page, "Alpha", await corner(page, "right"));
  await page.keyboard.press("Escape");
  await expect(page.locator(".p-drop")).toHaveCount(0);
  await page.mouse.up();
  await expect.poll(async () => Math.round((await box(node(page, "Alpha"))).x - before.x)).toBe(0);
  await expect(trash(page)).toHaveAccessibleName("Trash, empty");

  await hold(page, "Alpha", await corner(page, "left"));
  await expect(page.locator(".p-zone-left")).toContainText("Out to canvas");
  await page.mouse.up();
  await expect(heads(page)).toHaveCount(2);
  await hold(page, "Beta", await center(page.getByRole("navigation", { name: "Path" }).getByRole("button")));
  await page.mouse.up();
  await expect(heads(page)).toHaveCount(1);
  await page.getByRole("navigation", { name: "Path" }).getByRole("button").click();
  await expect(heads(page)).toHaveCount(2);
  await expect(flap(page)).toHaveText("1 card");
});

test("the menu moves a card to a folder, takes a folder apart and deletes it with its cards", async ({ page }) => {
  await start(page, three);
  await makeFolder(page, ["Alpha"], "Box");
  await node(page, "Beta").locator(".p-head").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move to…" }).click();
  await shot(page, "org-move-menu");
  await page.getByRole("menuitem", { name: "Box" }).click();
  await expect(flap(page)).toHaveText("2 cards");
  await folder(page).click();
  await page.keyboard.press("F2");
  await page.getByLabel("Folder name").fill("Renamed");
  await page.keyboard.press("Enter");
  await expect(folder(page)).toContainText("Renamed");
  await folder(page).click();
  await page.keyboard.press("ControlOrMeta+Shift+g");
  await expect(folder(page)).toHaveCount(0);
  await expect(heads(page)).toHaveCount(3);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(flap(page)).toHaveText("2 cards");
  await folder(page).click();
  await page.keyboard.press("Backspace");
  await expect(heads(page)).toHaveCount(1);
  await trash(page).click();
  await expect(page.locator(".p-trash li")).toHaveCount(1);
  await expect(page.locator(".p-trash li")).toContainText("folder, 2 cards");
  await page.getByRole("button", { name: /^Put back/ }).click();
  await expect(flap(page)).toHaveText("2 cards");
});

test("full view: one card, arrows, the message is about it, Escape goes back", async ({ page }) => {
  const a = await start(page, three);
  await mark(page, ["Alpha", "Gamma"]);
  await node(page, "Beta").locator(".p-head").dblclick();
  const full = page.locator(".p-full");
  await expect(full).toContainText("Body of Beta");
  await expect(full).toContainText("2 / 3");
  await page.waitForTimeout(300);
  await shot(page, "org-full");
  await page.keyboard.press("ArrowRight");
  await expect(full).toContainText("Body of Gamma");
  await page.keyboard.press("ArrowLeft");
  await expect(full).toContainText("Body of Beta");
  const about = page.getByRole("list", { name: "Message is about" });
  await expect(about.getByRole("listitem")).toHaveCount(1);
  await expect(about).toContainText("Beta");
  await page.getByLabel("Message", { exact: true }).fill("Shorter");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByLabel("Message", { exact: true })).toHaveValue("");
  const sent = (await a.state()).sent.at(-1)?.input.find((i) => i.visibility === "agent-only")?.text ?? "";
  expect(sent).toContain('"Beta"');
  expect(sent).not.toContain("Body of Alpha");
  // The card stays in front of the user while the agent works on it.
  await expect(full).toContainText("Body of Beta");
  await page.locator(".p-full-area").focus();
  await page.keyboard.press("Escape");
  await expect(full).toHaveCount(0);
  await node(page, "Alpha").locator(".p-head").click();
  await page.keyboard.press("Enter");
  await expect(full).toContainText("Body of Alpha");
  await page.getByRole("navigation", { name: "Path" }).getByRole("button", { name: "Canvas" }).click();
  await expect(full).toHaveCount(0);
});

test("a message from an open folder tells the agent where to put new cards; one added elsewhere is announced", async ({ page }) => {
  const a = await start(page, three);
  await makeFolder(page, ["Alpha"], "Box");
  await page.keyboard.press("Enter");
  await expect(heads(page)).toHaveCount(1);
  await page.getByLabel("Message", { exact: true }).fill("Another one");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByLabel("Message", { exact: true })).toHaveValue("");
  const sent = (await a.state()).sent.at(-1)?.input.find((i) => i.visibility === "agent-only")?.text ?? "";
  const id = sent.match(/in: "(\w+)"/)?.[1];
  expect(sent).toMatch(/inside the folder \w+ "Box"/);
  await a.post("tool/canvas_mode_create", { name: "Delta", text: "Body of Delta", in: id });
  await expect(node(page, "Delta")).toBeVisible();
  await a.post("tool/canvas_mode_create", { name: "Epsilon", text: "Body of Epsilon" });
  await expect(page.getByText("Added on the canvas: Epsilon")).toBeVisible();
  await page.getByRole("button", { name: "Show", exact: true }).click();
  await expect(node(page, "Epsilon")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Path" })).toHaveCount(0);
});

test("a narrow window keeps the path, the trash and the controls apart", async ({ page }) => {
  await page.setViewportSize({ width: 560, height: 720 });
  await start(page, three);
  await makeFolder(page, ["Alpha", "Beta"], "Box");
  await page.getByRole("button", { name: "Show whole canvas" }).click();
  await page.waitForTimeout(350);
  await folder(page).click();
  await shot(page, "org-narrow");
  const parts = [page.locator(".p-top"), page.locator(".p-pill"), page.locator(".p-controls"), page.locator(".p-dock")];
  const boxes = await Promise.all(parts.map(box));
  for (const [i, b] of boxes.entries()) for (const o of boxes.slice(i + 1)) {
    expect(b.x + b.width <= o.x || o.x + o.width <= b.x || b.y + b.height <= o.y || o.y + o.height <= b.y).toBe(true);
  }
});
