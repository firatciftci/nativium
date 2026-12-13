import { HeadlessHost } from "@nativium/core/internal/dev";
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { bundleApp } from "nativium/internal/build";

const counter = fileURLToPath(
  new URL("../../../apps/counter", import.meta.url),
);

async function until(isReady: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 400; attempt++) {
    try {
      if (isReady()) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("timed out");
}

it("restores form controls on a back navigation into a new document, not on a reload", async () => {
  const out = mkdtempSync(path.join(tmpdir(), "sn-bundle-"));
  const app = await bundleApp(counter, { hasBytecode: false, outDir: out });
  appendFileSync(
    path.join(app.bundle, "main.js"),
    `\ndocument.body.insertAdjacentHTML("beforeend", '<input name="text"><input type="checkbox" name="box">');`,
  );
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    const file = path.join(app.bundle, url.pathname);
    if (existsSync(file) && statSync(file).isFile()) {
      response.end(readFileSync(file));
      return;
    }
    response.statusCode = 404;
    response.end();
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as { port: number };
  const host = new HeadlessHost(`http://localhost:${port}/`, {
    script: path.join(app.bundle, "main.js"),
  });
  const boxes =
    "[...document.querySelectorAll('input')].map((input) => input.type === 'checkbox' ? input.checked : input.value).join(' ')";
  const leave = async (code: string): Promise<void> => {
    host.evaluate(`globalThis.__old = 1; ${code}`);
    await until(
      () =>
        host.evaluate("typeof __old") === "undefined" &&
        host.evaluate(boxes) !== "",
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
  };
  try {
    await host.start();
    await until(() => host.evaluate(boxes) === " false");
    host.evaluate(
      "document.querySelector('[name=text]').value = 'kept'; document.querySelector('[name=box]').checked = true",
    );
    await leave("location.href = '/?other'");
    expect(host.evaluate(boxes)).toBe(" false");
    await leave("history.back()");
    expect(host.evaluate(boxes)).toBe("kept true");
    await leave("location.reload()");
    expect(host.evaluate(boxes)).toBe(" false");
  } finally {
    host.close();
    server.close();
    rmSync(out, { recursive: true, force: true });
  }
}, 120_000);
