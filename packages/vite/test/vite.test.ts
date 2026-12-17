import type { OutgoingHttpHeaders } from "node:http";
import type { ConfigPluginContext, Plugin, ResolvedConfig } from "vite";
import { workerRuntime } from "@nativium/core/internal/build";
import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";
import { documentSource } from "#document-markup";
import {
  documentHeaders,
  documentPolicy,
  isCrossOriginIsolated,
  reportingEndpoints,
  securityPolicies,
} from "#isolation";
import { lowerCss, scoped } from "#plugins";
import { emitWorkers } from "#workers";

it("runs a scoped plugin's environment config hook only for its environment", async () => {
  const seen: Array<string> = [];
  const plugin: Plugin = {
    name: "probe",
    configEnvironment(name) {
      seen.push(name);
      return { define: { probe: "1" } };
    },
  };
  const env = { command: "serve" as const, mode: "development" };
  const context = {} as ConfigPluginContext;
  const [web] = scoped([plugin], "web");
  const [native] = scoped([plugin], "native");
  const call = async (
    target: Plugin | undefined,
    name: string,
  ): Promise<unknown> => {
    const hook = target?.configEnvironment;
    const handler = typeof hook === "function" ? hook : hook?.handler;
    return handler?.call(context, name, {}, env);
  };
  expect(await call(web, "native")).toBeNull();
  expect(await call(web, "client")).toEqual({ define: { probe: "1" } });
  expect(await call(native, "client")).toBeNull();
  expect(await call(native, "native")).toEqual({ define: { probe: "1" } });
  expect(seen).toEqual(["client", "native"]);
});

it("gives the native document the attributes, head, and body markup of index.html, without the body's scripts", () => {
  const source = documentSource(
    `<!doctype html>
<html lang="tr" dir="ltr">
  <head><title>Notes</title><script type="module" src="/src/main.ts"></script></head>
  <body class="app">
    <main id="app"></main>
    <script type="module" src="/src/other.ts"></script>
  </body>
</html>`,
    {
      renderer: "/renderer.ts",
      stylesheet: "/stylesheet.ts",
      linked: () => null,
      styled: (index) => `/style-${index}.css`,
    },
  );
  const calls: Array<[string, string, string]> = [];
  const element = (tag: string) => ({
    innerHTML: "",
    setAttribute: (name: string, value: string): void => {
      calls.push([tag, name, value]);
    },
    insertAdjacentHTML: (_: string, markup: string): void => {
      calls.push([tag, "markup", markup]);
    },
  });
  const html = element("html");
  const head = element("head");
  const body = element("body");
  runInNewContext(source.split("\n").slice(1).join("\n"), {
    html,
    head,
    body,
    document: {},
  });
  expect(calls).toEqual([
    ["html", "lang", "tr"],
    ["html", "dir", "ltr"],
    [
      "head",
      "markup",
      '<title>Notes</title><script type="module" src="/src/main.ts"></script>',
    ],
    ["body", "class", "app"],
  ]);
  expect(Reflect.get(body, "innerHTML")).toBe('<main id="app"></main>');
});

async function emittedScripts(
  canReachRuntime: boolean,
): Promise<Array<string>> {
  const files: Array<string> = [];
  await emitWorkers(
    {
      emitFile: (file) => {
        files.push(file.fileName);
        return file.fileName;
      },
    },
    {
      assets: new Map(),
      workers: new Set(),
      canReachRuntime,
      serve: (file) => file,
    },
  );
  return files;
}

it("ships the worker runtime in a release build whose code reaches workers", async () => {
  expect(await emittedScripts(true)).toEqual([
    "__nativium/script-parser.js",
    "__nativium/script-parser.js.map",
    "__nativium/worker-runtime.js",
    "__nativium/worker-runtime.js.map",
    "__nativium/realm-runtime.js",
    "__nativium/realm-runtime.js.map",
    "__nativium/workers.json",
  ]);
}, 60_000);

it("leaves the worker runtime out of a release build with no workers", async () => {
  expect(await emittedScripts(false)).toEqual([
    "__nativium/script-parser.js",
    "__nativium/script-parser.js.map",
    "__nativium/realm-runtime.js",
    "__nativium/realm-runtime.js.map",
    "__nativium/workers.json",
  ]);
}, 60_000);

it("keeps class fields and private members native for Hermes V1", async () => {
  const code = await workerRuntime();
  expect(code).toMatch(/this\.#\w+/);
  expect(code).not.toContain("classPrivateFieldInitSpec");
}, 60_000);

function config(
  command: "build" | "serve",
  server: OutgoingHttpHeaders,
  preview: OutgoingHttpHeaders,
  plugins: Array<Plugin> = [],
): ResolvedConfig {
  const resolved: Pick<
    ResolvedConfig,
    "command" | "plugins" | "preview" | "server"
  > = {
    command,
    server: { headers: server } as ResolvedConfig["server"],
    preview: { headers: preview } as ResolvedConfig["preview"],
    plugins,
  };
  return resolved as ResolvedConfig;
}

function isIsolated(resolved: ResolvedConfig): boolean {
  return isCrossOriginIsolated(documentHeaders(resolved));
}

it("declares a document cross-origin isolated from the headers Chromium requires", () => {
  const isolating = {
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Embedder-Policy": "require-corp",
  };
  expect(isIsolated(config("serve", isolating, {}))).toBe(true);
  expect(isIsolated(config("build", isolating, {}))).toBe(false);
  expect(isIsolated(config("build", {}, isolating))).toBe(true);
  expect(
    isIsolated(
      config(
        "serve",
        {
          "cross-origin-opener-policy": 'same-origin; report-to="x"',
          "cross-origin-embedder-policy": "credentialless",
        },
        {},
      ),
    ),
  ).toBe(true);
  expect(
    isIsolated(
      config(
        "serve",
        {
          ...isolating,
          "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
        },
        {},
      ),
    ),
  ).toBe(false);
  const integration: Plugin = {
    name: "integration",
    api: { nativium: { documentHeaders: () => isolating } },
  };
  expect(isIsolated(config("serve", {}, {}, [integration]))).toBe(true);
});

it("declares the document's Content Security Policy from the config and integrations", () => {
  const integration: Plugin = {
    name: "integration",
    api: {
      nativium: {
        documentHeaders: () => ({
          "Content-Security-Policy-Report-Only": "connect-src 'self'",
        }),
      },
    },
  };
  const resolved = config(
    "serve",
    { "Content-Security-Policy": ["script-src 'self'", "img-src 'none'"] },
    { "Content-Security-Policy": "default-src 'none'" },
    [integration],
  );
  expect(securityPolicies(documentHeaders(resolved))).toEqual([
    { text: "script-src 'self'", disposition: "enforce" },
    { text: "img-src 'none'", disposition: "enforce" },
    { text: "connect-src 'self'", disposition: "report" },
  ]);
});

it("declares the document's reporting endpoints from the config and integrations", () => {
  const integration: Plugin = {
    name: "integration",
    api: {
      nativium: {
        documentHeaders: () => ({
          "Reporting-Endpoints": 'crash-reporting="https://r.example/c"',
        }),
      },
    },
  };
  expect(
    reportingEndpoints(
      documentHeaders(
        config(
          "build",
          {},
          {
            "Reporting-Endpoints": [
              'default="https://r.example/d"',
              'main="https://r.example/m"',
            ],
          },
        ),
      ),
    ),
  ).toBe('default="https://r.example/d", main="https://r.example/m"');
  expect(
    reportingEndpoints(documentHeaders(config("serve", {}, {}, [integration]))),
  ).toBe('crash-reporting="https://r.example/c"');
  expect(reportingEndpoints(documentHeaders(config("serve", {}, {})))).toBe("");
});

it("declares the document policy from the config", () => {
  expect(
    documentPolicy(
      documentHeaders(
        config(
          "build",
          {},
          { "Document-Policy": "include-js-call-stacks-in-crash-reports" },
        ),
      ),
    ),
  ).toBe("include-js-call-stacks-in-crash-reports");
  expect(documentPolicy(documentHeaders(config("serve", {}, {})))).toBe("");
});

it("keeps a font shorthand before the font longhands that follow it when lowering", () => {
  const lowered = lowerCss(
    ".a { font: 600 15px / 1.6 serif; font-variant-numeric: tabular-nums; & b { font: 12px serif; font-kerning: none; font-style: italic !important } }",
    "a.css",
  );
  expect(lowered).not.toContain("nativium-font-order");
  expect(lowered.indexOf("font: 600 15px / 1.6 serif")).toBeLessThan(
    lowered.indexOf("font-variant-numeric"),
  );
  expect(lowered.indexOf("font: 12px serif")).toBeLessThan(
    lowered.indexOf("font-kerning"),
  );
});
