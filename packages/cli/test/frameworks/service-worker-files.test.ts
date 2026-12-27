import { ROUTES } from "@nativium/core/internal/build";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { prerender } from "#prerender";
import { stop } from "./harness.ts";
import { proxy } from "./redirects.ts";
import { bundle, copyApp, root } from "./release.ts";
import { serveBuilt } from "./web-builds.ts";

const FILE = "/precached.js";

it("doesn't record what the app's service worker asks for", async () => {
  const scratch = path.join(import.meta.dirname, "../.scratch");
  mkdirSync(scratch, { recursive: true });
  const folder = mkdtempSync(path.join(scratch, "service-worker-"));
  const app = path.join(folder, "astro");
  copyApp(path.join(root, "frameworks/astro"), app);
  writeFileSync(
    path.join(app, "public", FILE),
    "globalThis.isPrecached = true;",
  );
  writeFileSync(
    path.join(app, "public/worker.js"),
    `addEventListener("install", (event) => { event.waitUntil(caches.open("files").then((cache) => cache.addAll(["${FILE}"]))); });`,
  );
  const counter = path.join(app, "src/components/Counter.tsx");
  writeFileSync(
    counter,
    `${readFileSync(counter, "utf8")}
const workers = globalThis.navigator?.serviceWorker;
let isReady = workers == null;
void workers?.register("/worker.js");
void workers?.ready.then(() => { isReady = true; });
void (async () => { while (!isReady) { await fetch("/picture.svg"); await new Promise((resolve) => setTimeout(resolve, 50)); } })();
`,
  );
  const out = path.join(folder, "out");
  try {
    await bundle(app, out);
    const { child, started } = serveBuilt("astro", app);
    const asked: Array<string> = [];
    try {
      const front = await proxy(
        new URL(await started).origin,
        (url) => {
          asked.push(url);
          return null;
        },
        null,
      );
      for (const file of [FILE, "/picture.svg"])
        rmSync(path.join(out, "native", file));
      const main = path.join(out, "native/main.js");
      writeFileSync(
        main,
        readFileSync(main, "utf8").replace(`globalThis.${ROUTES} = `, "void "),
      );
      try {
        const { responses } = await prerender(
          { root: app, outDir: path.join(out, "native"), hooks: undefined },
          async () => ({ url: front.origin, close: async () => {} }),
        );
        expect(asked).toContain(FILE);
        expect(Object.keys(responses)).toEqual(["/"]);
      } finally {
        front.close();
      }
    } finally {
      await stop(child);
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}, 300_000);
