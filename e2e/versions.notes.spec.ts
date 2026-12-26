import { expect, type Page, test } from "@playwright/test";
import { node, painted, saved, slow, start, undo } from "./actions";
import { full, pair, panel, pick, picked, putBack, rewrite, rows } from "./versionActions";

async function openNote(page: Page) {
  const a = await start(page, [{ name: "Memo", note: "one", x: 0, y: 0 }]);
  await rewrite(a, "Memo", { note: "two" });
  await a.idle();
  await node(page, "two").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Versions" }).click();
  await expect(rows(page)).toHaveCount(2);
  return a;
}

test("the right click opens the versions of a note too", async ({ page }) => {
  await openNote(page);
  await pick(page, 1);
  await expect(full(page).locator(".p-note-text")).toHaveText("one");
  await expect(page.locator(".p-chips")).toHaveText("one, looking at version 1");
  await full(page).locator(".p-note-text").dblclick();
  await expect(full(page).locator("textarea")).toHaveCount(0);
});

test("a note being written is a version that steps back, not a second note", async ({ page }) => {
  const a = await openNote(page);
  const { calls, release } = await slow(page, "saveNote");
  await full(page).locator(".p-note-text").dblclick();
  await full(page).locator("textarea").fill("two and mine");
  await pick(page, 1);
  await expect.poll(calls).toBe(1);
  await painted(page);
  await expect(picked(page)).toContainText("v2");
  release();
  await putBack(page, 1).click();
  await expect.poll(async () => (await saved(a, "Memo")).content).toBe("one");
  await expect(page.locator(".react-flow__node")).toHaveCount(1);
  await undo(page);
  await expect.poll(async () => (await saved(a, "Memo")).content).toBe("two and mine");
  await expect(page.locator(".react-flow__node")).toHaveCount(1);
});

test("resuming a note cancels the version choice waiting for its save", async ({ page }) => {
  await openNote(page);
  const { calls, release } = await slow(page, "saveNote");
  const field = full(page).locator("textarea");
  const note = full(page).locator(".p-note-text");
  await note.dblclick();
  await field.fill("First edit");
  await pick(page, 1);
  await expect.poll(calls).toBe(1);
  await note.dblclick();
  await field.fill("Still typing");
  release();
  await expect(rows(page)).toHaveCount(3);
  await expect(field).toHaveValue("Still typing");
  await expect(picked(page)).toContainText("v3");
});

for (const how of ["click", "arrow"]) test(`a failed save keeps the note and its error in view on a version ${how}`, async ({ page }) => {
  const a = await openNote(page);
  const note = full(page).locator(".p-note-text");
  await page.route("**/api/rpc/saveNote", (r) => r.fulfill({ status: 500, json: { message: "Offline" } }));
  await note.dblclick();
  await full(page).locator("textarea").fill("Unsent draft");
  if (how === "click") await pick(page, 1);
  else {
    await panel(page).getByRole("listbox").focus();
    await page.keyboard.press("ArrowDown");
  }
  await expect(note).toContainText("The last change was not saved");
  await expect(note).toContainText("Unsent draft");
  await expect(picked(page)).toContainText("v2");
  await expect(pair(page)).toHaveCount(0);
  await page.unroute("**/api/rpc/saveNote");
  await pick(page, 1);
  await pair(page).click();
  await expect(note).toHaveText(["one", "Unsent draft"]);
  expect((await saved(a, "Memo")).content).toBe("Unsent draft");
});

test("a cached note still matches its saved number after a round trip and an edit", async ({ page }) => {
  const a = await openNote(page);
  const { id, rev } = await saved(a, "Memo");
  await a.post("rpc/saveNote", { id, baseRev: rev, text: "Mine" });
  const note = full(page).locator(".p-note-text");
  for (const n of [1, 3]) {
    await expect(rows(page)).toHaveCount(3);
    await pick(page, n);
    await putBack(page, n).click();
    await expect(picked(page)).toContainText(`v${n}On the canvas now`);
  }
  await note.dblclick();
  await full(page).locator("textarea").fill("Mine edited");
  await expect.poll(async () => (await saved(a, "Memo")).content).toBe("Mine edited");
  await pick(page, 1);
  await putBack(page, 1).click();
  await expect(picked(page)).toContainText("v1On the canvas now");
  await pick(page, 3);
  const savedVersion = await a.post<{ content: string }>("rpc/version", { id, n: 3 });
  await expect(note).toHaveText(savedVersion.content);
  expect(savedVersion.content).toBe("Mine");
});
