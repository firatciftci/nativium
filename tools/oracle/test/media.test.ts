import type { IncomingMessage, ServerResponse } from "node:http";
import { installWindow, render } from "@nativium/svelte/headless";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { afterAll, describe, expect, it } from "vitest";
import { MEDIA_SCENARIOS, runMedia } from "#media";
import { MEDIA_RECORDINGS } from "#media-recordings";
import { phone, PHONE_ARGS, PHONE_META } from "#phone";
import Empty from "./Empty.svelte";

const ROOT = path.resolve(
  import.meta.dirname,
  "../../../apps/lab/public/media",
);
const TYPES: Record<string, string> = {
  ".webm": "video/webm",
  ".mp4": "video/mp4",
  ".mp3": "audio/mpeg",
};
const KEPT_UPDATES = new Set(["seeked", "pause", "ended"]);

function normalize(log: Array<string>): Array<string> {
  return log.filter(
    (entry, index) =>
      entry !== "timeupdate" || KEPT_UPDATES.has(log[index + 1] ?? ""),
  );
}

async function serve(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const file = path.join(
    ROOT,
    new URL(request.url ?? "/", "http://oracle").pathname,
  );
  try {
    const bytes = await readFile(file);
    const range = /bytes=(\d+)-(\d*)/.exec(request.headers.range ?? "");
    const start = Number(range?.[1] ?? 0);
    const end =
      range?.[2] == null || range[2] === ""
        ? bytes.length - 1
        : Number(range[2]);
    response.writeHead(range == null ? 200 : 206, {
      "content-type": TYPES[path.extname(file)] ?? "application/octet-stream",
      "accept-ranges": "bytes",
      "content-length": end - start + 1,
      ...(range != null && {
        "content-range": `bytes ${start}-${end}/${bytes.length}`,
      }),
    });
    response.end(bytes.subarray(start, end + 1));
  } catch {
    response.writeHead(request.url === "/" ? 200 : 404, {
      "content-type": "text/html",
    });
    response.end(`<!doctype html>${PHONE_META}<body></body>`);
  }
}

const server = createServer((request, response) => {
  void serve(request, response);
});
await new Promise<void>((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
const address = server.address();
const origin = `http://127.0.0.1:${typeof address === "object" && address != null ? address.port : 0}/`;
const chromiumServer = await chromium.launchServer({ args: PHONE_ARGS });
const browser = await chromium.connect(chromiumServer.wsEndpoint());

afterAll(async () => {
  await chromiumServer.close();
  server.close();
});

installWindow();

describe("media events match Chromium", () => {
  for (const name of MEDIA_SCENARIOS) {
    const expected = normalize(MEDIA_RECORDINGS[name] ?? []);

    it.concurrent(`${name} in Chromium`, async () => {
      const page = await browser.newPage(phone());
      await page.goto(origin);
      const log = await page.evaluate(runMedia, [name, origin] as [
        string,
        string,
      ]);
      await page.close();
      expect(normalize(log)).toEqual(expected);
    }, 30_000);

    it(`${name} in the headless host`, async () => {
      const app = render(Empty);
      const log = await runMedia([name, pathToFileURL(`${ROOT}/`).href]);
      await app.destroy();
      expect(normalize(log)).toEqual(expected);
    });
  }
});
