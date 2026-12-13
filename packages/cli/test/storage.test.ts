import { HeadlessHost } from "@nativium/core/internal/dev";
import {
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

const lab = fileURLToPath(new URL("../../../apps/lab", import.meta.url));

function text(host: HeadlessHost): string {
  return String(host.evaluate("document.body.textContent"));
}

async function until(isReady: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 400; attempt++) {
    if (isReady()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("timed out");
}

it("keeps IndexedDB and Cache API data across launches of a release bundle", async () => {
  const out = mkdtempSync(path.join(tmpdir(), "sn-bundle-"));
  const app = await bundleApp(lab, { hasBytecode: false, outDir: out });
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
  const address = server.address();
  const port =
    typeof address === "object" && address != null ? address.port : 0;
  const folder = mkdtempSync(path.join(tmpdir(), "sn-storage-"));
  const launch = async (): Promise<HeadlessHost> => {
    const host = new HeadlessHost(`http://localhost:${port}/`, {
      script: path.join(app.bundle, "main.js"),
      data: path.join(folder, "data.sqlite"),
    });
    await host.start();
    return host;
  };
  try {
    const first = await launch();
    await until(() => text(first).includes("No notes yet."));
    first.evaluate(`
      globalThis.result = null;
      (async () => {
        const request = indexedDB.open("lab-notes");
        const db = await new Promise((resolve, reject) => {
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        const transaction = db.transaction("notes", "readwrite");
        transaction.objectStore("notes").add({
          text: "From the first launch",
          created: 1,
          photo: new Blob(["pixels"], { type: "image/png" }),
          at: new Date(7),
        });
        await new Promise((resolve) => (transaction.oncomplete = resolve));
        const cache = await caches.open("pages");
        await cache.put("http://localhost/page", new Response("cached page"));
        const estimate = await navigator.storage.estimate();
        globalThis.result = estimate.usage > 0 ? "ok" : "no usage";
      })().catch((error) => (globalThis.result = String(error)));
    `);
    await until(() => first.evaluate("globalThis.result") != null);
    expect(first.evaluate("globalThis.result")).toBe("ok");
    first.close();

    const second = await launch();
    await until(() => text(second).includes("From the first launch"));
    second.evaluate(`
      globalThis.result = null;
      (async () => {
        const request = indexedDB.open("lab-notes");
        const db = await new Promise((resolve) => {
          request.onsuccess = () => resolve(request.result);
        });
        const get = db.transaction("notes").objectStore("notes").getAll();
        const [note] = await new Promise((resolve) => (get.onsuccess = () => resolve(get.result)));
        const page = await caches.match("http://localhost/page");
        globalThis.result = [
          note.photo instanceof Blob,
          await note.photo.text(),
          note.at.getTime(),
          await page.text(),
        ].join(" ");
      })().catch((error) => (globalThis.result = String(error)));
    `);
    await until(() => second.evaluate("globalThis.result") != null);
    expect(second.evaluate("globalThis.result")).toBe(
      "true pixels 7 cached page",
    );
    second.close();
  } finally {
    server.close();
    rmSync(folder, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  }
}, 120_000);
