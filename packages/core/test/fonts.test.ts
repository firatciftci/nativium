import type { AddressInfo } from "node:net";
import { render } from "@nativium/svelte/headless";
import { Buffer } from "node:buffer";
import { createServer } from "node:http";
import { expect, it } from "vitest";
import { FontFace, FontFaceSetLoadEvent } from "#dom/fonts";
import { document } from "#renderer";
import Counter from "./fixtures/Counter.svelte";

it("loads @font-face rules through document.fonts with Chromium's statuses and events", async () => {
  const server = createServer((request, response) => {
    if (request.url === "/face.ttf") {
      response.end(Buffer.from([0, 1, 0, 0, 0, 0, 0, 0]));
      return;
    }
    response.statusCode = 404;
    response.end();
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;
  const app = render(Counter);
  const style = document.createElement("style");
  style.textContent = [
    `@font-face { font-family: Face; src: url(http://127.0.0.1:${port}/face.ttf); font-weight: 400; }`,
    `@font-face { font-family: Face; src: url(http://127.0.0.1:${port}/bold.ttf); font-weight: bold; }`,
  ].join("\n");
  document.head.append(style);
  const { fonts } = document;
  const [regular, bold] = [...fonts];
  expect([fonts.size, regular?.weight, bold?.weight, regular?.status]).toEqual([
    2,
    "400",
    "bold",
    "unloaded",
  ]);
  expect(fonts.check("16px Face")).toBe(false);
  expect(regular?.width).toBe("normal");
  if (bold != null) bold.width = "condensed";
  expect([bold?.width, bold?.stretch]).toEqual(["condensed", "condensed"]);
  const events: Array<string> = [];
  for (const type of ["loadingdone", "loadingerror"])
    fonts.addEventListener(type, (event) => {
      if (event instanceof FontFaceSetLoadEvent)
        events.push(
          `${type} ${event.fontfaces.map((face) => face.weight).join(",")}`,
        );
    });
  const loaded = await fonts.load("16px Face");
  expect(loaded).toEqual([regular]);
  expect(fonts.check("16px Face")).toBe(true);
  expect(fonts.check("bold 16px Face")).toBe(false);
  await expect(bold?.load()).rejects.toMatchObject({ name: "NetworkError" });
  expect(fonts.status).toBe("loading");
  await fonts.ready;
  expect([fonts.status, regular?.status, bold?.status, events]).toEqual([
    "loaded",
    "loaded",
    "error",
    ["loadingdone 400", "loadingerror bold"],
  ]);
  expect(() => new FontFace("Face", "url(face.ttf)")).toThrow(TypeError);
  style.remove();
  await app.destroy();
  await new Promise((resolve) => {
    server.close(resolve);
  });
});
