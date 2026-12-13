import type { Controller as Connected } from "@nativium/core/internal/dev";
import { Controller, HeadlessHost } from "@nativium/core/internal/dev";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, vi } from "vitest";
import { bundleApp, devServer, stop, tap, text } from "./harness.ts";

const root = fileURLToPath(
  new URL("../../../../frameworks/react-router", import.meta.url),
);

async function walk(
  run: (code: string) => unknown,
  act: (selector: string) => unknown,
): Promise<void> {
  const read = async (selector: string): Promise<unknown> =>
    run(text(selector));
  await vi.waitFor(
    async () => {
      expect(await read("h1")).toBe("React Router");
    },
    { timeout: 120_000, interval: 50 },
  );
  expect(await run('document.querySelectorAll("li").length')).toBe(2);
  expect(await read(".count")).toBe("Count: 0");
  await act(".count");
  await vi.waitFor(async () => {
    expect(await read(".count")).toBe("Count: 1");
  });
  await act(".about");
  await vi.waitFor(async () => {
    expect(await read(".message")).toBe("From the server");
  });
  expect(await run("location.pathname")).toBe("/about");
  await act(".home");
  await vi.waitFor(async () => {
    expect(await read("h1")).toBe("React Router");
  });
  expect(await run('document.querySelectorAll("li").length')).toBe(2);
}

it("runs React Router in development, with loaders on the dev server", async () => {
  const { child, output, started } = devServer(root, ["headless"]);
  let controller: Connected | null = null;
  try {
    const url = await started;
    const connected = await Controller.connect(url);
    controller = connected;
    await walk(
      async (code) => connected.drive("eval", [code], "headless"),
      async (selector) => connected.drive("tap", [selector], "headless"),
    );
    const page = await fetch(url);
    expect(await page.text()).toContain("<h1>React Router</h1>");
  } catch (error) {
    throw new Error(`${String(error)}\n${output.join("")}`, { cause: error });
  } finally {
    controller?.close();
    await stop(child);
  }
}, 300_000);

it("runs React Router in a release build, with loaders on the app's origin", async () => {
  const out = mkdtempSync(path.join(tmpdir(), "nativium-react-router-"));
  const { child, output, started } = devServer(root, []);
  let host: HeadlessHost | null = null;
  try {
    const bundle = await bundleApp(root, out);
    expect(existsSync(path.join(bundle, "main.hbc"))).toBe(true);
    const created = new HeadlessHost(await started, {
      script: path.join(bundle, "main.js"),
    });
    host = created;
    await created.start();
    await walk(
      (code) => created.evaluate(code),
      (selector) => created.evaluate(tap(selector)),
    );
  } catch (error) {
    throw new Error(`${String(error)}\n${output.join("")}`, { cause: error });
  } finally {
    host?.close();
    await stop(child);
    rmSync(out, { recursive: true, force: true });
  }
}, 300_000);
