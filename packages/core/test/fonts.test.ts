import type { AddressInfo } from "node:net";
import { Buffer } from "node:buffer";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { expect, it } from "vitest";
import { FontFace, FontFaceSetLoadEvent } from "#dom/fonts";
import { document, flush, nativeHost } from "#renderer";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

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
  const app = launch(Counter);
  const style = document.createElement("style");
  style.textContent = [
    `@font-face { font-family: Face; src: url(http://127.0.0.1:${port}/face.ttf); font-weight: 400; }`,
    `@font-face { font-family: Face; src: url(http://127.0.0.1:${port}/bold.ttf); font-weight: bold; }`,
  ].join("\n");
  document.head!.append(style);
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
  style.remove();
  await app.destroy();
  await new Promise((resolve) => {
    server.close(resolve);
  });
});

function probeFont(): ArrayBuffer {
  const source = readFileSync(
    new URL("fixtures/fonts/faces.js", import.meta.url),
    "utf8",
  );
  const start = source.indexOf("  const font = () => {");
  const end = source.indexOf("  const attempt = ");
  const evaluate = Reflect.get(globalThis, "eval") as (code: string) => unknown;
  const build = evaluate(
    `(() => {${source.slice(start, end)}; return font; })()`,
  ) as () => ArrayBuffer;
  return build();
}

function reported(): Array<{ url?: string; status: string; family: string }> {
  return JSON.parse(nativeHost()?.fonts?.() ?? "[]") as Array<{
    url?: string;
    status: string;
    family: string;
  }>;
}

it("puts script faces in the document's font list and loads pending ones that layout wants", async () => {
  const app = launch(Counter);
  const { fonts } = document;
  const face = new FontFace("Probe Face", probeFont(), { weight: "bold" });
  fonts.add(face);
  flush();
  expect(
    reported().map((entry) => [
      entry.family,
      entry.status,
      entry.url?.startsWith("nativium-font:"),
    ]),
  ).toEqual([["Probe Face", "loaded", true]]);
  fonts.delete(face);
  flush();
  expect(reported()).toEqual([]);
  const remote = new FontFace(
    "Remote Face",
    "url(http://127.0.0.1:9/none.woff2)",
  );
  fonts.add(remote);
  const element = document.createElement("p");
  element.style.cssText = "font-family: 'Remote Face'";
  element.textContent = "text";
  document.body!.append(element);
  expect(remote.status).toBe("unloaded");
  app.settle();
  await Promise.resolve();
  await Promise.resolve();
  expect(remote.status).toBe("loading");
  await expect(remote.loaded).rejects.toMatchObject({ name: "NetworkError" });
  expect(remote.status).toBe("error");
  await fonts.ready;
  flush();
  expect(reported()).toEqual([]);
  element.remove();
  fonts.clear();
  await app.destroy();
});
