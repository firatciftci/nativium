import { HeadlessHost } from "@nativium/core/internal/dev";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, expect, it, vi } from "vitest";
import { releaseCopy } from "./frameworks/release.ts";

const counter = fileURLToPath(
  new URL("../../../apps/counter", import.meta.url),
);
const out = mkdtempSync(path.join(tmpdir(), "sn-release-form-"));
const received: Array<string> = [];
const server = createServer((request, response) => {
  let body = "";
  request.setEncoding("utf8");
  request.on("data", (chunk: string) => {
    body += chunk;
  });
  request.on("end", () => {
    if (request.method === "POST") received.push(`${request.url} ${body}`);
    response.setHeader("content-type", "text/html");
    response.end("<p>sent</p>");
  });
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address() as { port: number };
const bundle = await releaseCopy(counter, out);

afterAll(() => {
  server.close();
  rmSync(out, { recursive: true, force: true });
});

it("reads and sends a form in a release build", async () => {
  const host = new HeadlessHost(`http://127.0.0.1:${port}/`, {
    script: path.join(bundle, "main.js"),
  });
  try {
    await host.start();
    expect(
      host.evaluate(`(() => {
        document.body.innerHTML = '<form method="post" action="/hit"><input name="a" value="1"><input name="b" value="two"></form>';
        const form = document.querySelector("form");
        const entries = JSON.stringify([...new FormData(form)]);
        form.requestSubmit();
        return entries;
      })()`),
    ).toBe('[["a","1"],["b","two"]]');
    await vi.waitFor(() => {
      expect(received).toEqual(["/hit a=1&b=two"]);
    }, 10_000);
  } finally {
    host.close();
  }
}, 60_000);
