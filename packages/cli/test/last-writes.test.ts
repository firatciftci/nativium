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
import { isDeepStrictEqual } from "node:util";
import { chromium } from "playwright-core";
import { afterAll, beforeAll, expect, inject, it } from "vitest";
import { releaseCopy } from "./frameworks/release.ts";

type Read = (source: string) => Promise<unknown>;

const lab = fileURLToPath(new URL("../../../apps/lab", import.meta.url));
const out = mkdtempSync(path.join(tmpdir(), "sn-bundle-"));
const built = { bundle: "" };
const FORMS = ["commit", "unique", "twice", "put", "read"];
const ENDS = ["pagehide", "before", "after"];
const NAMES = ENDS.flatMap((end) => FORMS.map((form) => `${end} ${form}`));

const OPEN = `
globalThis.isOld = undefined;
globalThis.db = null;
const opening = indexedDB.open("last", 1);
opening.onupgradeneeded = () => {
  for (const name of ${JSON.stringify(NAMES)}) {
    const store = opening.result.createObjectStore(name, { autoIncrement: true });
    store.createIndex("owner", "owner", { unique: true });
    store.put({ owner: "first", text: "first" }, "note");
  }
};
opening.onsuccess = () => {
  globalThis.db = opening.result;
};
`;

function leave(last: Array<string>): string {
  return `
globalThis.isOld = true;
const note = { owner: "last", text: "last" };
const forms = {
  commit: (begin) => {
    const [transaction, store] = begin();
    store.put(note, "note");
    transaction.commit();
  },
  unique: (begin) => {
    const [transaction, store] = begin();
    store.delete("note");
    store.put({ owner: "first", text: "last" }, "note");
    transaction.commit();
  },
  twice: (begin) => {
    for (const text of ["next", "last"]) {
      const [transaction, store] = begin();
      store.put({ owner: "last", text }, "note");
      transaction.commit();
    }
  },
  put: (begin) => {
    begin()[1].put(note, "note");
  },
  read: (begin) => {
    const [, store] = begin();
    store.get("note").onsuccess = () => store.put(note, "note");
  },
};
const write = (end, names) => {
  for (const name of names)
    forms[name](() => {
      const transaction = db.transaction(end + " " + name, "readwrite");
      return [transaction, transaction.objectStore(end + " " + name)];
    });
};
addEventListener("pagehide", () => write("pagehide", ${JSON.stringify(last)}));
setTimeout(() => {
  write("before", Object.keys(forms));
  location.reload();
  write("after", Object.keys(forms));
}, 0);
`;
}

const HOLD = `
globalThis.isOld = true;
performance.now = () => 0;
const store = db.transaction("before put", "readwrite").objectStore("before put");
const read = () => {
  store.get("note").onsuccess = read;
};
read();
location.reload();
`;

const LOADED =
  'globalThis.isOld !== true && document.readyState === "complete"';

const READ = `
globalThis.kept = null;
const names = ${JSON.stringify(NAMES)};
const reading = db.transaction(names);
const found = {};
for (const name of names)
  reading.objectStore(name).get("note").onsuccess = ({ target }) => {
    found[name] = target.result?.text;
  };
reading.oncomplete = () => {
  globalThis.kept = JSON.stringify(found);
};
`;

async function until(read: Read, source: string): Promise<string> {
  for (let attempt = 0; attempt < 400; attempt++) {
    try {
      const value = await read(`String(${source})`);
      if (value !== "null" && value !== "undefined" && value !== "false")
        return String(value);
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`timed out waiting for ${source}`);
}

async function kept(
  run: Read,
  last: Array<string>,
): Promise<Record<string, string>> {
  const evaluate = async (body: string): Promise<unknown> =>
    run(`(() => {${body}})()`);
  await evaluate(OPEN);
  await until(run, "globalThis.db");
  await evaluate(leave(last));
  await until(run, LOADED);
  await evaluate(OPEN);
  await until(run, "globalThis.db");
  await evaluate(READ);
  return JSON.parse(await until(run, "globalThis.kept")) as Record<
    string,
    string
  >;
}

async function released(use: (run: Read) => Promise<void>): Promise<void> {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    const file = path.join(built.bundle, url.pathname);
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
    script: path.join(built.bundle, "main.js"),
  });
  try {
    await host.start();
    await use(async (source) => host.evaluate(source));
  } finally {
    host.close();
    server.close();
  }
}

beforeAll(async () => {
  built.bundle = await releaseCopy(lab, out);
}, 300_000);

afterAll(() => {
  rmSync(out, { recursive: true, force: true });
});

it("keeps the IndexedDB writes of a page's last tasks, as Chromium does, and all of those in pagehide", async () => {
  const browser = await chromium.connect(inject("chromium"));
  const expected = Object.fromEntries(
    NAMES.map((name) => [
      name,
      name === "pagehide commit" || !name.startsWith("pagehide")
        ? "last"
        : "first",
    ]),
  );
  let measured: Record<string, string> = {};
  for (
    let attempt = 0;
    attempt < 5 && !isDeepStrictEqual(measured, expected);
    attempt++
  ) {
    const page = await browser.newPage();
    await page.route("http://localhost/**", async (route) =>
      route.fulfill({
        body: "<!doctype html><html><body></body></html>",
        contentType: "text/html",
      }),
    );
    await page.goto("http://localhost/");
    measured = await kept(async (source) => page.evaluate(source), ["commit"]);
    await page.close();
  }
  await browser.close();
  expect(measured).toEqual(expected);

  await released(async (run) => {
    const found = await kept(run, FORMS);
    expect(found).toEqual(
      Object.fromEntries(NAMES.map((name) => [name, "last"])),
    );
  });
}, 60_000);

it("leaves a page whose clock stands still and whose transaction always asks for more", async () => {
  await released(async (run) => {
    await run(`(() => {${OPEN}})()`);
    await until(run, "globalThis.db");
    await run(`(() => {${HOLD}})()`);
    await until(run, LOADED);
  });
}, 60_000);
