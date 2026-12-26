import { HeadlessHost } from "@nativium/core/internal/dev";
import { nativium } from "@nativium/vite";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { afterAll, expect, it, vi } from "vitest";

type Answer = { url?: string; code?: string; key?: string };

const scratch = fileURLToPath(
  new URL("../../core/test/fixtures/.scratch/", import.meta.url),
);
mkdirSync(scratch, { recursive: true });
const root = mkdtempSync(path.join(scratch, "module-cache-"));
const SHOWN = path.join(root, "shown.js");
const shown = (text: string): string =>
  `export const text = ${JSON.stringify(text)};\nif (import.meta.hot) import.meta.hot.accept((next) => { document.body.textContent = next.text; });\n`;
writeFileSync(
  path.join(root, "main.js"),
  `import { text } from "./shown.js";\ndocument.body.textContent = text;\n`,
);
writeFileSync(SHOWN, shown("first"));

const answers: Array<Answer> = [];
const addEventListener = Reflect.get(
  WebSocket.prototype,
  "addEventListener",
) as (...args: Array<unknown>) => void;
WebSocket.prototype.addEventListener = function (
  this: WebSocket,
  type: string,
  listener: EventListenerOrEventListenerObject,
  options?: AddEventListenerOptions | boolean,
): void {
  if (type === "message" && typeof listener === "function")
    Reflect.apply(addEventListener, this, [
      type,
      (event: MessageEvent<string>) => {
        const result = (
          JSON.parse(event.data) as {
            payload?: { data?: { data?: { result?: Answer } } };
          }
        ).payload?.data?.data?.result;
        if (result?.url != null) answers.push(result);
        listener(event);
      },
      options,
    ]);
  else Reflect.apply(addEventListener, this, [type, listener, options]);
} as typeof WebSocket.prototype.addEventListener;

const server = await createServer({
  root,
  configFile: false,
  mode: "development",
  logLevel: "error",
  plugins: [nativium({ entry: "/main.js" })],
  server: { port: 0 },
});
await server.listen();
const host = new HeadlessHost(server.resolvedUrls?.local[0] ?? "");

afterAll(async () => {
  Reflect.set(WebSocket.prototype, "addEventListener", addEventListener);
  host.close();
  await server.close();
  rmSync(root, { recursive: true, force: true });
}, 60_000);

async function showing(text: string, write?: () => void): Promise<void> {
  write?.();
  let polls = 0;
  await vi.waitFor(
    () => {
      polls += 1;
      if (polls % 40 === 0) write?.();
      expect(
        host.evaluate(
          "globalThis.isOld === true ? null : document.body?.textContent",
        ),
      ).toBe(text);
    },
    { timeout: 60_000, interval: 25 },
  );
}

async function reload(): Promise<void> {
  host.evaluate("globalThis.isOld = true; __nativium.reload()");
  await showing("first");
}

function shownAnswers(): Array<Answer> {
  return answers.splice(0).filter(({ url }) => url === "/shown.js");
}

it("sends a document only the modules its host doesn't hold, and HMR updates in full", async () => {
  await host.start();
  await showing("first");
  const first = answers.splice(0);
  expect(first.length).toBeGreaterThan(100);
  expect(first.every(({ code }) => typeof code === "string")).toBe(true);

  await reload();
  const second = answers.splice(0);
  expect(second.length).toBe(first.length);
  expect(second.filter(({ code }) => code != null)).toEqual([]);
  expect(second.every(({ key }) => typeof key === "string")).toBe(true);

  await showing("second", () => {
    writeFileSync(SHOWN, shown("second"));
  });
  await showing("first", () => {
    writeFileSync(SHOWN, shown("first"));
  });
  const updates = shownAnswers();
  expect(updates.every(({ code }) => typeof code === "string")).toBe(true);
  expect(updates.at(-1)?.code).toContain('"first"');

  await reload();
  const [reloaded] = shownAnswers();
  expect(reloaded?.code).toBeUndefined();
  expect(reloaded?.key).toBeTypeOf("string");
}, 120_000);
