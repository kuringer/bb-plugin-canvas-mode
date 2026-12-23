import { expect, type Locator, type Page, test } from "@playwright/test";
import { add, field, select, shot, start } from "./commentActions";

const html = `<!doctype html><style>
body{display:flex;flex-direction:column;align-items:flex-start;gap:14px;box-sizing:border-box;margin:0;height:100vh;padding:34px 30px;background:#f4e7d3;color:#3a2115;font:14px/1.45 system-ui}
h1{margin:0;font:700 38px/1.05 Georgia,serif;letter-spacing:-.01em}p{margin:0;max-width:30ch;font-size:15px}
button{border:none;padding:10px 16px;border-radius:20px;background:#a84a1c;color:white;font:inherit;font-weight:600}footer{margin-top:auto;font-size:13px}</style>
<h1 id="ttl">Bread that smells like home</h1><p>Sourdough from our small oven. We bake every morning.</p>
<button>See the menu</button><footer>Open Mon-Sat from 6:30</footer>`;
const text = "# Why we bake at night\n\nWe let the dough rise for 18 hours. The bread gets a crisp crust and stays fresh for 3 days.\n\nOur flour comes from a mill 12 kilometres away. We know the man who grinds it.\n\nThe first loaves come out at 6:30. By nine most of them are gone.";
const chart = { type: "bar", labels: ["Aug", "Sep", "Okt", "Nov"], series: [{ name: "Sales", values: [35, 47, 52, 49] }] };
const demo = [
  { name: "Text for the web", text, w: 300, h: 400, x: 0, y: 0 },
  { name: "Direction A", html, w: 404, h: 364, x: 324, y: 0 },
  { name: "Sales, made-up numbers", chart, w: 300, h: 400, x: 752, y: 0 },
];

test("prototype: page element, selected words, bar, drafts after reload, one message and honest checks", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 760 });
  const a = await start(page, demo);
  await page.keyboard.press("c");
  const shield = page.locator(".p-shield");
  await shield.hover({ position: { x: 70, y: 55 } });
  await expect(page.locator(".p-part-hover")).toHaveText("Title");
  await shield.click({ position: { x: 70, y: 55 } });
  await add(page, "Title", "Shorten to 2 words");
  await select(page, page.locator(".p-text p").nth(1), "12 kilometres");
  await field(page).fill("Check that it is really 12");
  await shot(page, "1-editor");
  await field(page).press("Enter");
  await expect(page.locator(".p-chip")).toHaveCount(2);
  await page.locator('[data-label="Bar Okt"] rect').click();
  await add(page, "Bar Okt", "Highlight this month");
  await shield.hover({ position: { x: 54, y: 150 } });
  await expect(page.locator(".p-part-hover")).toHaveText("Paragraph");
  await expect(page.locator(".p-pin")).toHaveCount(3);
  await shot(page, "2-chips");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await shot(page, "5-dark");
  await page.reload();
  await expect(page.locator(".p-chip")).toHaveCount(3);
  await expect(page.locator(".p-word-mark").first()).toBeVisible();
  await page.waitForTimeout(450);
  await page.keyboard.press("c");
  await page.locator(".p-chip-go").nth(1).click();
  await expect(field(page)).toHaveValue("Check that it is really 12");
  await field(page).press("Escape");
  await expect(page.locator(".p-comment-mode")).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Send 3 comments" }).click();
  await expect(page.locator(".p-chip")).toHaveCount(0);
  await expect(page.locator("article[data-working]")).toHaveCount(3);
  await shot(page, "3-working");
  const { sent } = await a.state();
  expect(sent).toHaveLength(1);
  const context = sent[0]?.input.find((i) => i.visibility === "agent-only")?.text;
  for (const s of ["#ttl", "12 kilometres", "Bar Okt", "Sales", "Shorten to 2 words", "Highlight this month"]) expect(context).toContain(s);
  await a.update(1, { html: html.replace("Bread that smells like home", "Warm bread") });
  await a.update(0, { text: text.replace("kilometres away.", "kilometres from the oven.") });
  await a.update(2, { chart: { ...chart, series: [{ name: "Sales", values: [35, 47, 53, 49] }] } });
  await expect(page.locator(".p-pin[data-state=working]")).toHaveCount(3);
  await expect(page.locator("article[data-working]")).toHaveCount(3);
  await a.idle();
  await expect(page.locator(".p-pin[data-state=done]")).toHaveCount(3);
  await expect(page.locator(".p-part-box,.p-word-mark,article[data-working]")).toHaveCount(0);
  await expect(page.frameLocator("iframe").frameLocator("iframe").locator("h1")).toHaveText("Warm bread");
  await page.waitForTimeout(250);
  await shot(page, "4-done");
  await page.locator(".p-pin").first().click();
  await expect(page.locator(".p-pin")).toHaveCount(2);
});

test("table, image, note, line series and page words at reduced zoom; selection and message go together", async ({ page }) => {
  const a = await start(page, [
    { name: "Prices", table: { columns: ["Price"], rows: [[123]] }, x: 0, y: 0 },
    { name: "Photo", image: "/tmp/test.png", x: 400, y: 0, w: 200, h: 150 },
    { name: "Sticky", note: "Here are numbers", x: 640, y: 0 },
    { name: "Chart", chart: { ...chart, type: "line" }, x: 0, y: 190 },
    { name: "Page", html, x: 520, y: 190, w: 404, h: 364 },
  ]);
  await page.getByRole("button", { name: "Zoom out" }).click();
  await page.waitForTimeout(250);
  await expect(page.locator(".p-zoom")).not.toHaveText("100%");
  await page.locator(".p-head").first().click();
  await page.keyboard.press("c");
  for (const [selector, label] of [["th", "Column Price"], ["td", "row 1"], [".p-image", "Point"], [".p-note-text", "Note"], ["circle[data-plot]", "Point Aug"]] as const) {
    await page.locator(selector).first().click();
    await add(page, label, `Change ${label}`);
  }
  await select(page, page.locator(".p-note-text"), "numbers");
  await add(page, "numbers", "Replace the word");
  await select(page, page.frameLocator("iframe").frameLocator("iframe").locator("h1"), "Bread", page.locator(".p-shield"));
  await add(page, "Bread", "Another word");
  await expect(page.locator(".p-send-comments")).toHaveText("Send 7 comments");
  const input = page.getByLabel("Message", { exact: true });
  await input.pressSequentially("I want both");
  await input.press("Escape");
  await expect(page.locator(".p-send-comments")).toHaveCount(0);
  await expect(page.locator(".p-comment-mode")).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator(".p-chips")).toHaveCount(0);
  const { sent } = await a.state();
  expect(sent).toHaveLength(1);
  expect(sent[0]?.input[0]?.text).toBe("I want both");
  const context = sent[0]?.input[1]?.text;
  for (const s of ["Selected", "Change Point Aug", "123", "Replace the word", "Another word"]) expect(context).toContain(s);
  await a.idle();
  await expect(page.locator(".p-chip")).toHaveCount(7);
  await expect(page.locator(".p-pin[data-state=done]")).toHaveCount(0);
});

test("draft edit, failed and queued delivery, missing part, delete and undo", async ({ page }) => {
  const a = await start(page, [{ name: "Text", text: "# Head\n\n- Item" }]);
  await page.keyboard.press("c");
  await page.locator(".p-text li").click();
  await add(page, "Item 1", "Fix");
  await page.locator(".p-pin").click();
  await field(page).press("End");
  await field(page).press("Shift+Enter");
  await field(page).pressSequentially("price");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.locator(".p-chip")).toContainText("price");
  const send = page.getByRole("button", { name: "Send 1 comment" });
  await page.route("**/api/send", (r) => r.abort(), { times: 1 });
  await send.click();
  await expect(page.getByRole("alert")).toContainText("The message was not sent");
  const queued = await a.post("queue/q_test");
  await page.route("**/api/send", (r) => r.fulfill({ json: queued }), { times: 1 });
  await send.click();
  await expect(page.getByText(/waits in the queue/)).toBeVisible();
  await page.reload();
  await expect(page.getByText(/waits in the queue/)).toBeVisible();
  await expect(send).toHaveCount(0);
  await a.post("cancel/q_test");
  await expect(send).toBeEnabled();
  await page.keyboard.press("c");
  await a.update(0, { text: "New text" });
  await expect(page.locator(".p-pin")).toHaveAttribute("title", /the part changed/);
  await page.keyboard.press("Escape");
  await page.locator(".p-head").click();
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(page.locator(".p-chip,.p-pin")).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await page.locator(".p-chip-go").click();
  await expect(field(page)).toHaveValue("Fix\nprice");
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
  await expect(page.locator(".p-chip,.p-pin")).toHaveCount(0);
});

test("comment mode keeps pan and zoom but not node selection or drag; Escape cancels the editor first", async ({ page }) => {
  await start(page, [{ name: "Text", text: "# Head\n\nParagraph" }]);
  const trigger = page.getByRole("button", { name: "Comment C" });
  await trigger.click();
  const node = page.locator(".react-flow__node");
  const place = () => node.evaluate((e) => (e as HTMLElement).style.transform);
  const old = await place();
  const drag = async (target: Locator) => {
    const b = await target.boundingBox();
    if (!b) throw new Error("Missing drag target");
    await page.mouse.move(b.x + 20, b.y + 15);
    await page.mouse.down();
    await page.mouse.move(b.x + 80, b.y + 15, { steps: 6 });
    await page.mouse.up();
  };
  await drag(page.locator(".p-head"));
  expect(await place()).toEqual(old);
  await expect(node).not.toHaveClass(/selected/);
  const view = () => page.locator(".react-flow__viewport").evaluate((e) => (e as HTMLElement).style.transform);
  const before = await view();
  await drag(page.locator(".react-flow__pane"));
  await expect.poll(view).not.toBe(before);
  await page.getByRole("button", { name: "Zoom out" }).click();
  await expect(page.locator(".p-zoom")).not.toHaveText("100%");
  await page.locator(".p-text h2").click();
  await expect(page.getByRole("dialog")).toContainText("Heading");
  await field(page).press("Escape");
  await expect(trigger).toHaveAttribute("aria-pressed", "true");
  await page.locator(".p-text p").hover();
  await expect(page.locator(".p-part-hover")).toHaveText("Paragraph 1");
  await page.keyboard.press("Escape");
  await expect(trigger).toHaveAttribute("aria-pressed", "false");
  await drag(page.locator(".p-head"));
  await expect.poll(place).not.toBe(old);
});

const inner = (page: Page) => page.frameLocator("iframe").frameLocator("iframe");
const away = (page: Page) => page.locator(".react-flow__pane").click({ position: { x: 5, y: 300 } });
async function clickInner(page: Page, el: Locator) {
  const b = await el.boundingBox();
  if (!b) throw new Error("Missing element");
  await page.mouse.click(b.x + 10, b.y + 8);
}
async function marked(page: Page, el: Locator) {
  await expect.poll(async () => {
    const expected = await el.boundingBox();
    const actual = await page.locator("[data-mark]").first().boundingBox({ timeout: 500 }).catch(() => null);
    return expected && actual ? Math.abs(expected.y - actual.y - 4) : 999;
  }, { timeout: 2500 }).toBeLessThan(1);
}

test("review: a moved page element follows its quote and sends the new address", async ({ page }) => {
  const a = await start(page, [{ name: "S", html: "<p>First</p><p>Second</p>", w: 400, h: 300 }]);
  await page.keyboard.press("c");
  const el = inner(page).getByText("First");
  await clickInner(page, el);
  await add(page, "Paragraph", "Shorten");
  await a.update(0, { html: "<p>New</p><p>First</p><p>Second</p>" });
  await expect(inner(page).getByText("New")).toBeVisible();
  await marked(page, el);
  await page.locator(".p-send-comments button").click();
  await expect(page.locator(".p-chip")).toHaveCount(0);
  expect((await a.state()).sent[0]?.input[1]?.text).toContain("p:nth-of-type(2)");
});

test("review: duplicate page ids never address the first element instead of the second", async ({ page }) => {
  await start(page, [{ name: "S", html: "<p id=a>First</p><p id=a>Second</p>", w: 400, h: 300 }]);
  await page.keyboard.press("c");
  const el = inner(page).getByText("Second");
  await clickInner(page, el);
  await add(page, "Paragraph", "Fix");
  await marked(page, el);
});

test("review: a shifted cell follows its quote and sends the new row", async ({ page }) => {
  const table = { columns: ["City"], rows: [["Zilina"], ["Martin"]] };
  const a = await start(page, [{ name: "T", table }]);
  await page.keyboard.press("c");
  const city = page.getByRole("cell", { name: "Zilina" });
  await city.click();
  await add(page, "row 1", "Here");
  await a.update(0, { table: { ...table, rows: [["Kosice"], ...table.rows] } });
  await expect(page.getByText("Kosice")).toBeVisible();
  await marked(page, city);
  await page.locator(".p-send-comments button").click();
  await expect(page.locator(".p-chip")).toHaveCount(0);
  expect((await a.state()).sent[0]?.input[1]?.text).toContain("row 2");
});

test("review: repeated blocks are ambiguous after insertion", async ({ page }) => {
  const text = "- Yes\n\n- No\n\n- Yes";
  const a = await start(page, [{ name: "T", text }]);
  await page.keyboard.press("c");
  await page.locator(".p-text li").last().click();
  await add(page, "Item 3", "This one");
  await a.update(0, { text: `- Other\n\n${text}` });
  await expect(page.locator(".p-pin")).toHaveAttribute("title", /the part changed/);
  await expect(page.locator("[data-mark]")).toHaveCount(0);
});

const rows = Array.from({ length: 30 }, (_, i) => `<p style="height:40px;margin:0">Row ${i}</p>`).join("");
const longPage = `<!doctype html><body style='margin:0'>${rows}`;
test("review: hide marks in the live page, remeasure when closed", async ({ page }) => {
  await start(page, [{ name: "S", html: longPage, w: 400, h: 300 }]);
  await page.keyboard.press("c");
  const shield = page.locator(".p-shield");
  await shield.click({ position: { x: 30, y: 60 } });
  await add(page, "Paragraph", "Row");
  await page.keyboard.press("Escape");
  await shield.dblclick({ position: { x: 200, y: 200 } });
  await inner(page).locator("body").evaluate(() => window.scrollTo(0, 40));
  await shot(page, process.env.REVIEW_STAGE ?? "live-page");
  await expect(page.locator(".p-pin,[data-mark]")).toHaveCount(0);
  await away(page);
  await marked(page, inner(page).getByText("Row 1", { exact: true }));
});

test("review: offscreen and unresponsive pages do not claim the part changed", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const a = await start(page, [{ name: "S", html: longPage, w: 400, h: 300 }]);
  const shield = page.locator(".p-shield");
  await shield.dblclick();
  await inner(page).locator("body").evaluate(() => window.scrollTo(0, 600));
  await away(page);
  await page.keyboard.press("c");
  await shield.click({ position: { x: 30, y: 60 } });
  await add(page, "Paragraph", "Row");
  await page.reload();
  await expect(page.locator(".p-pin")).toHaveAttribute("title", /out of view/);
  // A later message listener cannot reliably stop an earlier one on Window. Break serialization in the inner frame.
  await a.update(0, { html: `${longPage}<script id="silent">JSON.stringify=()=>{throw Error('silent')}</script>` });
  await expect(inner(page).locator("#silent")).toBeAttached();
  await expect(page.locator(".p-pin")).toHaveAttribute("title", /does not respond/);
  await a.update(0, { rev: 2, html: "<p>New</p>" });
  await expect(page.locator(".p-pin")).toHaveAttribute("title", /the part changed/);
  expect(errors).toEqual([]);
});

test("review: send waits for the typed second comment even with slow storage", async ({ page }) => {
  const a = await start(page, [{ name: "Text", text: "First\n\nSecond" }]);
  await page.keyboard.press("c");
  await page.locator(".p-text p").first().click();
  await add(page, "Paragraph 1", "First comment");
  await page.locator(".p-text p").last().click();
  await field(page).fill("Second comment");
  await page.route("**/api/rpc/putComment", async (r) => { await page.waitForTimeout(300); await r.continue(); });
  await page.locator(".p-send-comments button").click();
  await expect.poll(async () => (await a.state()).sent.length).toBe(1);
  expect((await a.state()).sent[0]?.input[1]?.text).toContain("Second comment");
  await expect(page.locator(".p-pin[data-state=working]")).toHaveCount(2);
});

test("review: click away saves, Escape and Cancel discard", async ({ page }) => {
  await start(page, [{ name: "Text", text: "First" }]);
  await page.keyboard.press("c");
  await page.locator(".p-text p").click();
  await field(page).fill("Save me");
  await away(page);
  await expect(page.locator(".p-chip")).toContainText("Save me");
  await page.locator(".p-chip-go").click();
  await field(page).fill("No");
  await field(page).press("Escape");
  await page.locator(".p-chip-go").click();
  await expect(field(page)).toHaveValue("Save me");
  await field(page).fill("Nor this");
  await page.getByText("Cancel", { exact: true }).click();
  await page.reload();
  await expect(page.locator(".p-chip")).toContainText("Save me");
});

test("untrusted page cannot create a comment; invalid, huge and silent replies fall back to a point", async ({ page }) => {
  const a = await start(page, [{ name: "Test", html: `<script>
    // The test page must suppress the real probe even if an earlier Window listener runs first.
    document.elementFromPoint = () => { throw Error("silent"); };
    parent.parent.postMessage("canvas-mode:part:{}", "*");
    addEventListener("message", e => {
      e.stopImmediatePropagation();
      if (e.data.x > 300) return;
      const send = data => e.source.postMessage("canvas-mode:part:"+JSON.stringify(data), "*");
      const reply = {id:e.data.id, label:"Forgery",key:"p",quote:"Not from the user",rects:[{x:0,y:0,w:400,h:400}]};
      send({...reply,id:"wrong"});
      send({...reply,quote:"a".repeat(100000)});
      send({...reply,rects:Array(40).fill(reply.rects[0])});
      send({...reply,rects:[{x:-900,y:-900,w:10,h:10}]});
    },true);
    </script><p>Test</p>` }]);
  await page.keyboard.press("c");
  const shield = page.locator(".p-shield");
  await shield.hover({ position: { x: 80, y: 80 } });
  await expect(page.locator(".p-part-hover")).toContainText("Point");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  for (const x of [80, 450]) {
    await shield.click({ position: { x, y: 100 } });
    await add(page, "Point", "Here");
  }
  await page.getByRole("button", { name: "Send 2 comments" }).click();
  await expect(page.locator(".p-chip")).toHaveCount(0);
  expect((await a.state()).sent[0]?.input[1]?.text).not.toContain("Forgery");
});
