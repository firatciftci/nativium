import { expect, it } from "vitest";
import { launch } from "@nativium/core/headless";

it("lays out a top-layer element that becomes a surface from the surface's origin", async () => {
  const app = launch((body) => {
    body.innerHTML = `<div style="height: 2000px"></div><dialog><p class="content">Hi</p></dialog>`;
  });
  const dialog = app.find(
    (element): element is HTMLDialogElement => element.localName === "dialog",
  );
  dialog.showModal();
  app.settle();
  expect(app.rect(dialog).y).toBeLessThan(2000);
  dialog.dataset.nativiumSurface = "fill";
  app.settle();
  expect(app.rect(dialog).y).toBe(0);
  expect(
    app.rect(app.find((element) => element.matches(".content"))).y,
  ).toBeLessThan(100);
  await app.destroy();
});
