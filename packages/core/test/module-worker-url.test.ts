import type { AddressInfo } from "node:net";
import { render } from "@nativium/svelte/headless";
import { originalMetaURL } from "@nativium/vite/internal/workers";
import { createServer } from "node:http";
import { afterAll, afterEach, expect, it } from "vitest";
import type { Headless } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.svelte";

const SOURCES = new Map([
  [
    "/worker.mjs",
    'import { label } from "./dep.mjs";\nexport default label;\nself.onmessage = async (event) => {\n  const { twice } = await import("./lazy.mjs");\n  postMessage([label, twice(event.data), import.meta.url, typeof importScripts]);\n};\n',
  ],
  ["/dep.mjs", 'export const label = "dep";\n'],
  ["/lazy.mjs", "export const twice = (value) => value * 2;\n"],
  ["/plain.txt", "export const nope = 1;\n"],
]);

const server = createServer((request, response) => {
  const path = new URL(request.url ?? "/", "http://localhost").pathname;
  const source = SOURCES.get(path);
  if (source == null) {
    response.writeHead(404);
    response.end();
    return;
  }
  response.writeHead(200, {
    "content-type": path.endsWith(".mjs") ? "text/javascript" : "text/plain",
  });
  response.end(source);
});
await new Promise<void>((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const session: { app: Headless | null } = { app: null };

afterEach(async () => {
  await session.app?.destroy();
  session.app = null;
});

afterAll(() => {
  server.close();
});

it("runs a module worker from an http URL as a module with its imports", async () => {
  session.app = render(Counter, { url: `${origin}/` });
  const worker = new Worker(`${origin}/worker.mjs`, { type: "module" });
  const answer = new Promise<unknown>((resolve) => {
    worker.addEventListener("message", (event) => resolve(event.data), {
      once: true,
    });
  });
  worker.postMessage(21);
  expect(await answer).toEqual(["dep", 42, `${origin}/worker.mjs`, "function"]);
  worker.terminate();
});

it("fails a module worker whose script isn't JavaScript", async () => {
  session.app = render(Counter, { url: `${origin}/` });
  const worker = new Worker(`${origin}/plain.txt`, { type: "module" });
  const event = await new Promise<Event>((resolve) => {
    worker.addEventListener("error", resolve, { once: true });
  });
  expect(event.constructor.name).toBe("Event");
  worker.terminate();
});

it("keeps a prebundled dependency's import.meta.url on its original file", () => {
  const transform = originalMetaURL.transform as (
    code: string,
    id: string,
  ) => string | null;
  const code = transform(
    "export const worker = new URL(`./worker.mjs`, import.meta.url).href;",
    "/work/node_modules/pkg/dist/main.mjs?v=1",
  );
  expect(code).toBe(
    'export const worker = new URL(`./worker.mjs`, new URL("/@fs/work/node_modules/pkg/dist/main.mjs", import.meta.url).href).href;',
  );
  expect(
    transform("export const x = import.meta.url;", "/work/src/app.ts"),
  ).toBeNull();
});
