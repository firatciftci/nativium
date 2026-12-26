import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { createInterface } from "node:readline";
import { chromium } from "playwright-core";
import { env } from "./frameworks/release.ts";

type Answer = {
  id: number;
  result?: {
    result?: { value?: unknown };
    exceptionDetails?: { text: string };
  };
};
type Listed = { type: string; webSocketDebuggerUrl: string };

async function evaluateIn(url: string, code: string): Promise<unknown> {
  const socket = new WebSocket(url);
  try {
    await once(socket, "open");
    const { promise, resolve, reject } = Promise.withResolvers<Answer>();
    socket.addEventListener("message", ({ data }) => {
      resolve(JSON.parse(String(data)) as Answer);
    });
    socket.addEventListener("close", () => {
      reject(new Error("the page closed"));
    });
    socket.send(
      JSON.stringify({
        id: 1,
        method: "Runtime.evaluate",
        params: { expression: code, awaitPromise: true, returnByValue: true },
      }),
    );
    const { result } = await promise;
    if (result?.exceptionDetails != null)
      throw new Error(result.exceptionDetails.text);
    return result?.result?.value;
  } finally {
    socket.close();
  }
}

export async function openOwnChromium(
  url: string,
  args: Array<string>,
): Promise<{
  run: (code: string) => Promise<unknown>;
  close: () => Promise<void>;
}> {
  const folder = mkdtempSync(
    path.join(process.platform === "linux" ? "/tmp" : tmpdir(), "nvc-"),
  );
  const browser = spawn(
    chromium.executablePath(),
    [
      "--headless=new",
      "--remote-debugging-port=0",
      "--no-sandbox",
      `--user-data-dir=${path.join(folder, "profile")}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--use-mock-keychain",
      "--password-store=basic",
      "--disable-background-networking",
      "--disable-component-update",
      ...args,
      url,
    ],
    { stdio: ["ignore", "ignore", "pipe"], env: { ...env, TMPDIR: folder } },
  );
  const exited = once(browser, "exit");
  let address = "";
  const lines = createInterface({ input: browser.stderr });
  for await (const line of lines) {
    address = /ws:\/\/([^/]+)\//u.exec(line)?.[1] ?? "";
    if (address !== "") break;
  }
  browser.stderr.resume();
  return {
    run: async (code) => {
      const response = await fetch(`http://${address}/json/list`);
      const pages = (await response.json()) as Array<Listed>;
      for (const page of pages) {
        if (page.type !== "page") continue;
        const state = await evaluateIn(
          page.webSocketDebuggerUrl,
          "document.prerendering",
        );
        if (state === false) return evaluateIn(page.webSocketDebuggerUrl, code);
      }
      throw new Error("Chromium shows no page");
    },
    close: async () => {
      browser.kill();
      await exited;
      rmSync(folder, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 100,
      });
    },
  };
}
