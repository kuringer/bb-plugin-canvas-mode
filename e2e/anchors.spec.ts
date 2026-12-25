import { expect, type Page, test } from "@playwright/test";
import { type Agent, add, box, select, start } from "./actions";

const inner = (page: Page) => page.frameLocator("iframe").frameLocator("iframe");

/** The mark is drawn at the old place until the new page answers; a message sent before that carries the old address. */
async function remarked(page: Page, scene: Agent, html: string) {
  const mark = page.locator(".p-word-mark[data-mark]").first();
  const { x, y } = await box(mark);
  await scene.update(0, { html });
  // The mark is gone for a moment while the page loads.
  await expect.poll(async () => { const now = await mark.boundingBox({ timeout: 500 }).catch(() => null); return now ? Math.hypot(now.x - x, now.y - y) : 0; }).toBeGreaterThan(2);
}

async function ambiguous(page: Page, scene: Agent, change: object) {
  // Before the revision, even a repeated/empty quote has a valid exact address.
  await expect(page.locator("[data-mark]").first()).toBeVisible();
  await scene.update(0, change);
  await expect.soft(page.locator(".p-pin")).toHaveAttribute("title", /the part changed/, { timeout: 1800 });
  await expect.soft(page.locator("[data-mark]")).toHaveCount(0, { timeout: 300 });
  await page.locator(".p-send-comments button").click();
  await expect(page.locator(".p-chip")).toHaveCount(0);
  const context = (await scene.state()).sent[0]?.input[1]?.text;
  expect.soft(context).toContain('"rev":1');
  expect(context).toContain("find the place by the quote");
}

test("same cell value at the old row is not evidence after insertion", async ({ page }) => {
  const table = { columns: ["Status", "Task"], rows: [["Done", "A"], ["Done", "B"], ["No", "C"]] };
  const scene = await start(page, [{ name: "Tasks", table }]);
  await page.keyboard.press("c");
  await page.getByRole("cell", { name: "Done" }).nth(1).click();
  await add(page, "row 2", "B is not done");
  await ambiguous(page, scene, { table: { ...table, rows: [["No", "New"], ...table.rows] } });
});

for (const tag of ["svg", "button"]) {
  test(`old page address cannot prove a repeated or empty quote: ${tag}`, async ({ page }) => {
    const html = (names: string[]) => names.map((name) => tag === "svg"
      ? `<svg width="200" height="60" style="display:block;background:${name}"></svg>`
      : `<section style="height:60px">${name}<button>Buy</button></section>`).join("");
    const names = tag === "svg" ? ["red", "blue"] : ["Basic", "Pro"];
    const scene = await start(page, [{ name: "S", html: html(names), w: 400, h: 300 }]);
    await page.keyboard.press("c");
    const b = await inner(page).locator(tag).nth(1).boundingBox();
    if (!b) throw new Error("Missing element");
    await page.mouse.click(b.x + 10, b.y + 8);
    await add(page, tag === "svg" ? "svg" : "Button", "Edit the second one");
    await ambiguous(page, scene, { html: html(["green", ...names]) });
  });
}

for (const kind of ["block", "words", "page words"]) {
  test(`duplicate at the exact offset after a revision: ${kind}`, async ({ page }) => {
    const card = kind === "page words" ? { html: "<p>Small house</p><p>Small house</p>" } : { text: "Small house\n\nSmall house" };
    const scene = await start(page, [{ name: "S", ...card }]);
    await page.keyboard.press("c");
    const item = page.locator(".p-text p").last();
    if (kind === "block") await item.click();
    else if (kind === "words") await select(page, item, "Small");
    else await select(page, inner(page).locator("p").last(), "Small", page.locator(".p-shield"));
    await add(page, kind === "block" ? "Paragraph 2" : "Small", "Change");
    await ambiguous(page, scene, { name: "New name" });
  });
}

for (const visible of [true, false]) {
  test(`page words in source code do not count as a match: visible=${visible}`, async ({ page }) => {
    const scene = await start(page, [{ name: "Sales", html: "<p>Total sales</p>" }]);
    await page.keyboard.press("c");
    await select(page, inner(page).locator("p"), "Total", page.locator(".p-shield"));
    await add(page, "Total", "Clarify the label");
    const source = '<body><script>const label = "Total"</script>';
    if (!visible) return ambiguous(page, scene, { html: source });
    await remarked(page, scene, `${source}<style>/* Total */</style><p>New Total sales</p>`);
    expect((await scene.say("Change")).context).toContain('"rev":2');
  });
}

test("duplicate chart labels and values require verification after a revision", async ({ page }) => {
  const chart = { type: "bar", labels: ["A", "A"], series: [{ name: "S", values: [1, 1] }] };
  const scene = await start(page, [{ name: "Chart", chart }]);
  await page.keyboard.press("c");
  await page.locator("[data-plot] rect").last().click();
  await add(page, "Bar A", "Change");
  await ambiguous(page, scene, { name: "New name" });
});

test("source code between the marked words does not cut the quote", async ({ page }) => {
  const scene = await start(page, [{ name: "Sales", html: "<p>Total sales</p>" }]);
  const p = inner(page).locator("p");
  await page.keyboard.press("c");
  await select(page, p, "Total sales", page.locator(".p-shield"));
  await add(page, "Total sales", "Clarify the label");
  await remarked(page, scene, "<h1>New</h1><p>Total <script>const label = 1</script>sales</p>");
  await expect(p).toHaveJSProperty("innerText", "Total sales");
  expect((await scene.say("Change")).context).toContain('"rev":2');
});
