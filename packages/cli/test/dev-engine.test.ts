import { HeadlessHost } from "@nativium/core/internal/dev";
import { nativium } from "@nativium/vite";
import { engineTable } from "@nativium/vite/internal/engine";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { afterAll, expect, it, vi } from "vitest";

const INTEGRATION = fileURLToPath(
  import.meta.resolve("@nativium/core/integration"),
);
const CORE = path.join(path.dirname(INTEGRATION), path.sep);

const CJS_IMPORT = String.raw`__vite_ssr_import_\d+__\.default`;
const GENERATED_IMPORT = String.raw`const [\w$]+ = (?:\(\(m, n\) => [^;]*\)\(\(0,${CJS_IMPORT}\), \d\)|${CJS_IMPORT}(?:\["[^"]*"\])?);`;
const GENERATED_IMPORTS = new RegExp(`(?:${GENERATED_IMPORT} ?){2,}`, "g");

type Answer = { url?: string; id?: string; code?: string; key?: string };

const temporary = (name: string): string =>
  realpathSync.native(mkdtempSync(path.join(tmpdir(), name)));
const root = temporary("sn-dev-engine-app-");
const shell = temporary("sn-dev-engine-shell-");
writeFileSync(path.join(root, "style.css"), "p { color: green; }\n");
writeFileSync(
  path.join(root, "main.js"),
  `import "/@vite/client";\nimport "./style.css";\nimport { serverData } from ${JSON.stringify(INTEGRATION)};\ndocument.body.textContent = typeof serverData === "function" ? String(document.createElement("p").localName) : "";\n`,
);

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

function tableCode(code: string, key: string): string {
  const start = code.indexOf(
    `${JSON.stringify(key)}: [async function anonymous(`,
  );
  if (start === -1) return "";
  const body = code.indexOf("\n", start) + 1;
  return code.slice(body, code.indexOf("\n}, [", body));
}

function withSortedImports(code: string): string {
  return code.replaceAll(GENERATED_IMPORTS, (imports) =>
    Array.from(
      imports.matchAll(new RegExp(GENERATED_IMPORT, "g")),
      ([line]) => line,
    )
      .toSorted((a, b) => a.localeCompare(b))
      .join(""),
  );
}

function linesOnlyIn(code: string, other: string): Array<string> {
  const lines = new Set(other.split("\n"));
  return code
    .split("\n")
    .filter((line) => !lines.has(line))
    .slice(0, 10);
}

afterAll(() => {
  Reflect.set(WebSocket.prototype, "addEventListener", addEventListener);
  rmSync(root, { recursive: true, force: true });
  rmSync(shell, { recursive: true, force: true });
});

it("runs the engine modules a dev app embeds without receiving their code", async () => {
  const table = await engineTable(shell);
  const file = path.join(shell, "engine.js");
  writeFileSync(file, table.code);
  const server = await createServer({
    root,
    configFile: false,
    mode: "development",
    logLevel: "error",
    plugins: [nativium({ entry: "/main.js" })],
    server: { port: 0 },
  });
  await server.listen();
  const host = new HeadlessHost(server.resolvedUrls?.local[0] ?? "", {
    engine: file,
  });
  try {
    await host.start();
    await vi.waitFor(
      () => {
        expect(host.evaluate("document.body?.textContent")).toBe("p");
      },
      { timeout: 60_000, interval: 25 },
    );
    const keys = new Set(table.modules.map(({ key }) => key));
    const skipped = answers.filter(
      ({ code, key }) => code == null && key != null && keys.has(key),
    );
    expect(skipped.length).toBeGreaterThan(300);
    for (const name of ["/core/src/renderer.ts", "virtual:nativium/intl"]) {
      const answer = answers.find(({ id }) => id?.endsWith(name) === true);
      expect(answer?.key).toBeTypeOf("string");
      expect(answer?.code).toBeUndefined();
    }
    expect(
      answers.filter(({ code, key = "" }) => code != null && keys.has(key)),
    ).toEqual([]);
    expect(
      answers
        .filter(({ code, id = "" }) => code != null && id.includes(CORE))
        .map(({ id, key, code = "" }) => {
          const built = table.modules.find((module) => module.id === id);
          return {
            id,
            key,
            engineKey: built?.key,
            served: withSortedImports(code),
            engine: withSortedImports(
              built == null ? "" : tableCode(table.code, built.key),
            ),
          };
        })
        .filter(({ served, engine }) => served !== engine)
        .map(({ served, engine, ...module }) => ({
          ...module,
          onlyServed: linesOnlyIn(served, engine),
          onlyEngine: linesOnlyIn(engine, served),
        })),
    ).toEqual([]);
  } finally {
    host.close();
    await server.close();
  }
}, 120_000);
