import { HeadlessHost } from "@nativium/core/internal/dev";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { expect, vi } from "vitest";
import {
  bundleApp,
  compile,
  hermesc,
  idSegment,
} from "nativium/internal/build";
import { shardedIt } from "../../core/test/shard.ts";
import { releaseBuild, releaseCopy } from "./frameworks/release.ts";
import { updateKeys } from "./update-key.ts";

const it = shardedIt(3);

const feed = fileURLToPath(new URL("../../../apps/feed", import.meta.url));
const lab = fileURLToPath(new URL("../../../apps/lab", import.meta.url));
const counter = fileURLToPath(
  new URL("../../../apps/counter", import.meta.url),
);
const tla = fileURLToPath(new URL("fixtures/tla", import.meta.url));
const partsApp = fileURLToPath(new URL("fixtures/parts", import.meta.url));
const split = fileURLToPath(new URL("fixtures/split", import.meta.url));
const updates = fileURLToPath(
  new URL("fixtures/capabilities/updates", import.meta.url),
);
const STRICT_PROBE =
  "\nglobalThis.strictProbe = (function () { return this === undefined; })();\n";

async function serve(
  bundle: string,
  requests: Array<string> = [],
  onRequest: (pathname: string) => void = () => {},
): Promise<{ server: ReturnType<typeof createServer>; port: number }> {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    requests.push(url.pathname);
    onRequest(url.pathname);
    const file = path.join(bundle, url.pathname);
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
  return { server, port };
}

it("compiles the feed to bytecode and runs its release bundle strict from the bundled files", async () => {
  const out = mkdtempSync(path.join(tmpdir(), "sn-bundle-"));
  const bundle = await releaseCopy(feed, out);
  compile(bundle);
  expect(existsSync(path.join(bundle, "main.hbc"))).toBe(true);
  const map = JSON.parse(
    readFileSync(path.join(bundle, "main.hbc.map"), "utf8"),
  ) as { sources: Array<string> };
  expect(map.sources.some((source) => source.endsWith("post.ts"))).toBe(true);
  const requests: Array<string> = [];
  const { promise: imageRequested, resolve } = Promise.withResolvers<void>();
  const { server, port } = await serve(bundle, requests, (pathname) => {
    if (pathname.startsWith("/images/")) resolve();
  });
  const probe = path.join(bundle, "strict-probe.js");
  writeFileSync(
    probe,
    `${readFileSync(path.join(bundle, "main.js"), "utf8")}${STRICT_PROBE}`,
  );
  const host = new HeadlessHost(`http://localhost:${port}/`, { script: probe });
  try {
    await host.start();
    await imageRequested;
    expect(
      Number(host.evaluate('document.querySelectorAll("article").length')),
    ).toBeGreaterThanOrEqual(20);
    expect(existsSync(path.join(bundle, "api/posts/0.json"))).toBe(true);
    expect(requests).not.toContain("/api/posts/0.json");
    expect(host.evaluate("globalThis.strictProbe")).toBe(true);
  } finally {
    host.close();
    server.close();
    rmSync(out, { recursive: true, force: true });
  }
}, 180_000);

it("runs top-level await in Chromium's module order and compiles a worker that awaits", async () => {
  const out = mkdtempSync(path.join(tmpdir(), "sn-bundle-"));
  const app = await bundleApp(tla, { outDir: out });
  const { server, port } = await serve(app.bundle);
  const probe = path.join(app.bundle, "strict-probe.js");
  writeFileSync(
    probe,
    `${readFileSync(path.join(app.bundle, "main.js"), "utf8")}${STRICT_PROBE}`,
  );
  const host = new HeadlessHost(`http://localhost:${port}/`, { script: probe });
  try {
    await host.start();
    await vi.waitFor(
      () => {
        expect(
          String(host.evaluate("JSON.stringify(globalThis.tlaOrder)")),
        ).toContain("lazy 4");
      },
      { timeout: 60_000, interval: 25 },
    );
    expect(
      JSON.parse(String(host.evaluate("JSON.stringify(globalThis.tlaOrder)"))),
    ).toEqual([
      "slow start",
      "sibling",
      "slow end",
      "main",
      "lazy start",
      "lazy end",
      "lazy 4",
    ]);
    expect(host.evaluate("globalThis.strictProbe")).toBe(true);
    expect(
      readdirSync(app.bundle, { recursive: true, encoding: "utf8" }),
    ).toEqual(
      expect.arrayContaining([
        "main.hbc",
        expect.stringMatching(/worker-\w+\.hbc$/),
      ]),
    );
  } finally {
    host.close();
    server.close();
    rmSync(out, { recursive: true, force: true });
  }
}, 180_000);

it("splits a release bundle into chunks that load when the app imports them", async () => {
  const out = mkdtempSync(path.join(tmpdir(), "sn-bundle-"));
  const app = await bundleApp(split, { outDir: out });
  const chunks = readdirSync(path.join(app.bundle, "__nativium/chunks"));
  expect(
    chunks
      .filter((file) => file.endsWith(".hbc"))
      .map((file) => file.replace(/-[\w-]{8}\.hbc$/, ""))
      .toSorted((left, right) => left.localeCompare(right)),
  ).toEqual(["first", "second", "shared.module.css"]);
  const main = readFileSync(path.join(app.bundle, "main.js"), "utf8");
  expect(main).not.toMatch(/lazyalpha|lazybeta/);
  const { server, port } = await serve(app.bundle);
  const host = new HeadlessHost(`http://localhost:${port}/`, {
    script: path.join(app.bundle, "main.js"),
  });
  try {
    await host.start();
    host.evaluate(`
      const native = __nativium;
      native.dialog = () => {
        (native.paused ?? native).dialogPause();
        setTimeout(() => { while ((native.paused ?? __nativium).dialogResume()); }, 0);
        return "";
      };
      alert("Before the import");
      splitLoad("first").then((module) => { globalThis.splitFirst = module.text; globalThis.splitTag = module[Symbol.toStringTag]; });
    `);
    await vi.waitFor(() => {
      expect(host.evaluate("globalThis.splitFirst")).toBe(
        "lazyalpha chunk 101",
      );
    });
    expect(host.evaluate("globalThis.splitTag")).toBe("Module");
    expect(
      host.evaluate('getComputedStyle(document.querySelector("p")).color'),
    ).toBe("rgb(0, 128, 0)");
    host.evaluate(
      'splitLoad("second").then((module) => { globalThis.splitSecond = module.text; })',
    );
    await vi.waitFor(() => {
      expect(host.evaluate("globalThis.splitSecond")).toBe(
        "lazybeta chunk 111",
      );
    });
    expect(host.evaluate('document.querySelector("p").textContent')).toBe(
      "lazybeta chunk 111",
    );
  } finally {
    host.close();
    server.close();
    rmSync(out, { recursive: true, force: true });
  }
}, 180_000);

it("keeps every global interface's Chromium name in a release bundle", async () => {
  const bundle = path.join(await releaseBuild(counter), "native");
  const { server, port } = await serve(bundle);
  const host = new HeadlessHost(`http://localhost:${port}/`, {
    script: path.join(bundle, "main.js"),
  });
  const aliases = new Map([
    ["WebKitMutationObserver", "MutationObserver"],
    ["WebKitCSSMatrix", "DOMMatrix"],
    ["FeaturePolicy", "PermissionsPolicy"],
  ]);
  try {
    await host.start();
    const names = JSON.parse(
      String(
        host.evaluate(
          'JSON.stringify(Object.getOwnPropertyNames(globalThis).filter((key) => /^[A-Z]/.test(key) && typeof globalThis[key] === "function" && Object.hasOwn(globalThis[key], "prototype")).map((key) => [key, globalThis[key].name]))',
        ),
      ),
    ) as Array<[string, string]>;
    expect(names.length).toBeGreaterThan(500);
    expect(
      names.filter(([key, name]) => name !== (aliases.get(key) ?? key)),
    ).toEqual([]);
    expect(host.evaluate('new Event("x").constructor.name')).toBe("Event");
  } finally {
    host.close();
    server.close();
  }
}, 120_000);

it("loads linked family parts at startup and XPath, IndexedDB, and canvas on first use in a release bundle", async () => {
  const out = mkdtempSync(path.join(tmpdir(), "sn-parts-"));
  const app = await bundleApp(partsApp, { outDir: out });
  const { server, port } = await serve(app.bundle);
  const host = new HeadlessHost(`http://localhost:${port}/`, {
    script: path.join(app.bundle, "main.js"),
  });
  const parts = (): unknown =>
    host.evaluate("Object.keys(globalThis.__nativiumParts ?? {}).join()");
  try {
    await host.start();
    expect(parts()).toBe("contacts,speech");
    expect(
      host.evaluate(
        "[typeof SpeechSynthesisUtterance, typeof navigator.contacts.select].join()",
      ),
    ).toBe("function,function");
    expect(
      host.evaluate(
        'document.evaluate("count(//button)", document, null, XPathResult.NUMBER_TYPE, null).numberValue',
      ),
    ).toBe(3);
    expect(
      host.evaluate(
        "[document.evaluate.length, document.evaluate.name, document.createExpression('//p').evaluate(document, 9).singleNodeValue.className, new XPathEvaluator().evaluate('string(//h1)', document).stringValue, String(XPathResult)].join()",
      ),
    ).toBe("2,evaluate,count,Parts,function XPathResult() { [native code] }");
    expect(parts()).toBe("contacts,speech,xpath");
    expect(
      await (host.evaluate(
        'new Promise((resolve, reject) => { const request = indexedDB.open("parts", 1); request.onupgradeneeded = () => request.result.createObjectStore("store"); request.onerror = () => reject(request.error); request.onsuccess = () => { const transaction = request.result.transaction("store", "readwrite"); transaction.objectStore("store").put("value", "key"); transaction.oncomplete = () => resolve([request.result instanceof IDBDatabase, String(indexedDB), IDBKeyRange.only(1).lower].join()); }; })',
      ) as Promise<string>),
    ).toBe("true,[object IDBFactory],1");
    expect(parts()).toBe("contacts,speech,xpath,indexeddb");
    expect(
      host.evaluate(
        'const context = document.createElement("canvas").getContext("2d"); context.fillStyle = "red"; [context instanceof CanvasRenderingContext2D, context.fillStyle, typeof createImageBitmap].join()',
      ),
    ).toBe("true,#ff0000,function");
    expect(
      await (host.evaluate(
        'new Promise((resolve) => document.createElement("canvas").toBlob((blob) => resolve([blob instanceof Blob, blob.type, blob.size > 0].join())))',
      ) as Promise<string>),
    ).toBe("true,image/png,true");
    expect(parts()).toBe("contacts,speech,xpath,indexeddb,canvas");
  } finally {
    host.close();
    server.close();
    rmSync(out, { recursive: true, force: true });
  }
}, 120_000);

it("leaves out the parts of API families that a release bundle never reaches", async () => {
  const bundle = path.join(await releaseBuild(counter), "native");
  expect(
    [
      "canvas",
      "contacts",
      "credentials",
      "digitalgoods",
      "domains",
      "eventsource",
      "geolocation",
      "indexeddb",
      "realm-runtime",
      "speech",
      "subtle",
      "xpath",
    ].filter((name) =>
      existsSync(path.join(bundle, "__nativium", `${name}.js`)),
    ),
  ).toEqual([]);
  const { server, port } = await serve(bundle);
  const host = new HeadlessHost(`http://localhost:${port}/`, {
    script: path.join(bundle, "main.js"),
  });
  try {
    await host.start();
    expect(
      host.evaluate(
        '["XPathResult", "indexedDB", "IDBKeyRange", "OffscreenCanvas", "SubtleCrypto", "speechSynthesis", "GeolocationPosition", "PublicKeyCredential", "ContactsManager", "DigitalGoodsService", "EventSource"].map((name) => typeof globalThis[name]).join() + "," + typeof navigator.geolocation + "," + typeof navigator.credentials',
      ),
    ).toBe(
      "undefined,undefined,undefined,undefined,undefined,undefined,undefined,undefined,undefined,undefined,undefined,undefined,undefined",
    );
    expect(
      host.evaluate(
        'try { document.createElement("canvas").getContext("2d"); } catch (error) { [error.name, error.message].join(": "); }',
      ),
    ).toBe(
      'NotSupportedError: this build doesn\'t link canvas, because the build found no use of it; add "canvas" to capabilities.include in nativium()',
    );
    expect(
      host.evaluate(
        'try { document.body.append(document.createElement("ifr" + "ame")); "appended"; } catch (error) { [error.name, error.message].join(": "); }',
      ),
    ).toBe(
      'NotSupportedError: this build doesn\'t link frames, because the build found no use of it; add "frames" to capabilities.include in nativium()',
    );
  } finally {
    host.close();
    server.close();
  }
}, 120_000);

it("compiles the main, Intl, worker runtime, and worker scripts as strict bytecode", async () => {
  const out = mkdtempSync(path.join(tmpdir(), "sn-bundle-"));
  try {
    const app = await bundleApp(lab, { outDir: out });
    const scripts = readdirSync(app.bundle, {
      recursive: true,
      encoding: "utf8",
    }).filter((file) => file.endsWith(".hbc"));
    expect(scripts).toEqual(
      expect.arrayContaining([
        "main.hbc",
        "intl.hbc",
        path.join("__nativium", "worker-runtime.hbc"),
        path.join("__nativium", "realm-runtime.hbc"),
        expect.stringMatching(/items-worker-\w+\.hbc$/),
      ]),
    );
    for (const file of scripts) {
      const dump = execFileSync(
        hermesc(),
        ["-dump-bytecode", path.join(app.bundle, file)],
        { encoding: "utf8", maxBuffer: 2 ** 30 },
      );
      expect({
        file,
        loose: [...new Set(dump.match(/^\s+[A-Z]\w*Loose\b/gm))],
      }).toEqual({ file, loose: [] });
    }
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}, 120_000);

it("compiles a fresh binding for each loop iteration", () => {
  const bundle = mkdtempSync(path.join(tmpdir(), "sn-hbc-"));
  try {
    writeFileSync(
      path.join(bundle, "main.js"),
      "const read = [];\nfor (const value of [1, 2, 3]) read.push(() => value);\nglobalThis.read = read;\n",
    );
    writeFileSync(
      path.join(bundle, "main.js.map"),
      JSON.stringify({ version: 3, sources: [], names: [], mappings: "" }),
    );
    compile(bundle);
    const dump = execFileSync(
      hermesc(),
      ["-dump-bytecode", path.join(bundle, "main.hbc")],
      { encoding: "utf8" },
    );
    expect(dump.indexOf("CreateFunctionEnvironment")).toBeGreaterThan(
      dump.indexOf("IteratorNext"),
    );
  } finally {
    rmSync(bundle, { recursive: true, force: true });
  }
});

it("compiles v-flag, modifier, and duplicate-group regular expressions", () => {
  const bundle = mkdtempSync(path.join(tmpdir(), "sn-hbc-"));
  const patterns = [
    String.raw`/[\p{L}--\p{Script=Latin}]/v`,
    String.raw`/^[\q{abc|d}\p{RGI_Emoji}]+$/v`,
    "/(?i:a)b/",
    String.raw`/(?:(?<a>x)|(?<a>y))\k<a>/`,
  ];
  try {
    writeFileSync(
      path.join(bundle, "main.js"),
      `globalThis.patterns = [${patterns.join(", ")}];\n`,
    );
    writeFileSync(
      path.join(bundle, "main.js.map"),
      JSON.stringify({ version: 3, sources: [], names: [], mappings: "" }),
    );
    compile(bundle);
    const dump = execFileSync(
      hermesc(),
      ["-dump-bytecode", path.join(bundle, "main.hbc")],
      { encoding: "utf8" },
    );
    for (const pattern of patterns) expect(dump).toContain(pattern);
  } finally {
    rmSync(bundle, { recursive: true, force: true });
  }
});

it("compiles listed workers with async break checks", () => {
  const bundle = mkdtempSync(path.join(tmpdir(), "sn-hbc-"));
  try {
    writeFileSync(path.join(bundle, "main.js"), "globalThis.main = 1;\n");
    mkdirSync(path.join(bundle, "__nativium"));
    mkdirSync(path.join(bundle, "assets"));
    writeFileSync(
      path.join(bundle, "assets", "spin.js"),
      "for (;;) globalThis.count = (globalThis.count ?? 0) + 1;\n",
    );
    writeFileSync(
      path.join(bundle, "__nativium", "workers.json"),
      JSON.stringify(["assets/spin.js"]),
    );
    compile(bundle);
    expect(existsSync(path.join(bundle, "assets", "spin.js"))).toBe(false);
    expect(existsSync(path.join(bundle, "__nativium", "workers.json"))).toBe(
      false,
    );
    const dump = (file: string): string =>
      execFileSync(hermesc(), ["-dump-bytecode", file], { encoding: "utf8" });
    expect(dump(path.join(bundle, "assets", "spin.hbc"))).toContain(
      "AsyncBreakCheck",
    );
    expect(dump(path.join(bundle, "main.hbc"))).not.toContain(
      "AsyncBreakCheck",
    );
  } finally {
    rmSync(bundle, { recursive: true, force: true });
  }
});

it("keeps a default app ID segment valid as a Java package name", () => {
  expect(idSegment("Counter")).toBe("counter");
  expect(idSegment("Native")).toBe("nativeapp");
  expect(idSegment("class")).toBe("classapp");
  expect(idSegment("2048")).toBe("app2048");
});

it("exits after printing its output when the app's build wraps process.stdout", () => {
  const wrap =
    "data:text/javascript,const write = process.stdout.write.bind(process.stdout); process.stdout.write = (chunk) => write(chunk);";
  const keys = mkdtempSync(path.join(tmpdir(), "sn-update-key-"));
  const key = path.join(keys, "update-key.pem");
  writeFileSync(key, updateKeys()[0]);
  try {
    const result = spawnSync(
      process.execPath,
      [
        "--import",
        wrap,
        fileURLToPath(new URL("../src/cli.ts", import.meta.url)),
        "update",
        "--key",
        key,
        "--sequence",
        "1",
      ],
      { cwd: updates, encoding: "utf8", timeout: 120_000 },
    );
    expect({
      status: result.status,
      output: result.stdout.trim().split("\n").at(-1),
      errors: result.status === 0 ? "" : result.stderr,
    }).toEqual({
      status: 0,
      output: path.join(updates, "dist", "update"),
      errors: "",
    });
  } finally {
    const dist = path.join(updates, "dist");
    const built = existsSync(dist) ? readdirSync(dist) : [];
    for (const entry of built)
      rmSync(path.join(dist, entry), { recursive: true, force: true });
    rmSync(keys, { recursive: true, force: true });
  }
}, 180_000);
