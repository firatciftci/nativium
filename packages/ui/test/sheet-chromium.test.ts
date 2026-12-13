import { afterAll, expect, it } from "vitest";
import { webPage } from "./web.ts";

const { browser, page } = await webPage("sheet.ts");

afterAll(async () => {
  await browser.close();
});

async function stage(attributes: string): Promise<void> {
  await page.evaluate((markup) => {
    document.body.innerHTML = markup;
    const sheet = document.querySelector("nv-sheet");
    sheet?.addEventListener("snap", () => {
      document.body.dataset.snaps =
        `${document.body.dataset.snaps ?? ""} ${sheet.snapPoint ?? ""}`.trim();
    });
    sheet?.show();
  }, `<button id="page">Page</button><nv-sheet ${attributes}><p style="height: 120px">Filters</p></nv-sheet>`);
}

async function drag(dy: number): Promise<void> {
  const handle = page.locator("nv-sheet").locator(".handle");
  const box = await handle.boundingBox();
  if (box == null) throw new Error("no handle");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let step = 1; step <= 10; step++)
    await page.mouse.move(x, y + (dy * step) / 10);
  await page.waitForTimeout(150);
  await page.mouse.up();
  await page.waitForTimeout(400);
}

async function state(): Promise<{
  open: boolean;
  modal: boolean;
  height: number;
  bottom: number;
  snaps: string;
}> {
  return page.evaluate(() => {
    const dialog = document
      .querySelector("nv-sheet")
      ?.shadowRoot?.querySelector("dialog");
    const rect = dialog?.getBoundingClientRect();
    return {
      open: dialog?.open ?? false,
      modal: dialog?.matches(":modal") ?? false,
      height: Math.round(rect?.height ?? 0),
      bottom: Math.round(innerHeight - (rect?.bottom ?? 0)),
      snaps: document.body.dataset.snaps ?? "",
    };
  });
}

it("sits on the bottom edge at its first snap point and moves between them with the handle", async () => {
  await stage(`snap-points="148px 355px 1"`);
  await page.waitForTimeout(400);
  expect(await state()).toMatchObject({
    open: true,
    modal: true,
    height: 148,
    bottom: 0,
  });
  await drag(-210);
  expect(await state()).toMatchObject({ height: 355, snaps: "355px" });
  await drag(180);
  expect(await state()).toMatchObject({ height: 148, snaps: "355px 148px" });
  await drag(120);
  expect(await state()).toMatchObject({ open: false });
});

it("springs back from a short drag, and a non-modal sheet keeps the page usable", async () => {
  await stage(`modal="false"`);
  await drag(20);
  expect(await state()).toMatchObject({ open: true, modal: false, bottom: 0 });
  await page.locator("#page").click();
  expect(await state()).toMatchObject({ open: true });
});
