import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import process from "node:process";

export const TEMPLATES = [
  "svelte",
  "sveltekit",
  "preact",
  "react-router",
  "tanstack-start",
  "next",
  "nuxt",
  "astro",
] as const;

export const OPTIONS = {
  template: { type: "string", default: "svelte" },
  tailwind: { type: "boolean", default: false },
  preflight: { type: "boolean", default: false },
  ui: { type: "boolean", default: false },
} as const;

export const FLAGS: Record<
  keyof typeof OPTIONS,
  { value?: string; summary: string }
> = {
  template: {
    value: `<${TEMPLATES.join("|")}>`,
    summary: "Picks the framework of the app (default: `svelte`).",
  },
  tailwind: { summary: "Adds Tailwind CSS." },
  preflight: {
    summary:
      "Adds only Preflight (the CSS reset of Tailwind CSS) without its utility classes. `--tailwind` already includes it.",
  },
  ui: {
    summary:
      "Adds `@nativium/ui`, whose custom elements (dialogs, sheets, menus, and more) use native controls on iOS and Android.",
  },
};

type Template = (typeof TEMPLATES)[number];
type Options = {
  template: Template;
  tailwind: boolean;
  preflight: boolean;
  ui: boolean;
};
type File = string | { from: string };

const root = path.resolve(import.meta.dirname, "..");
const templates = path.join(root, "template");
const manifest = JSON.parse(
  readFileSync(path.join(root, "package.json"), "utf8"),
) as { version: string; devDependencies: Record<string, string> };

function version(name: string): string {
  if (name === "nativium" || name.startsWith("@nativium/"))
    return `^${manifest.version}`;
  const found = manifest.devDependencies[name];
  if (found == null) throw new Error(`no version for ${name}`);
  return found;
}

function dependencies(names: Array<string>): Record<string, string> {
  return Object.fromEntries(
    names
      .toSorted((a, b) => a.localeCompare(b))
      .map((name) => [name, version(name)]),
  );
}

const KEYWORDS = new Set(
  "abstract as assert boolean break byte case catch char class const continue default do double else enum extends false final finally float for fun goto if implements import in instanceof int interface is long native new null object package private protected public return short static strictfp super switch synchronized this throw throws transient true try typealias typeof val var void volatile when while".split(
    " ",
  ),
);

function slug(name: string): string {
  return name.toLowerCase().replaceAll(/[^a-z0-9]/g, "");
}

type Framework = {
  runtime: Array<string>;
  tools: Array<string>;
  check: string;
  imports: Record<string, string>;
  plugins: Array<string>;
};

const FRAMEWORKS: Record<Template, Framework> = {
  svelte: {
    runtime: ["@nativium/svelte", "svelte"],
    tools: ["@sveltejs/vite-plugin-svelte", "svelte-check"],
    check: "svelte-check",
    imports: { "@sveltejs/vite-plugin-svelte": "{ svelte }" },
    plugins: ["svelte()"],
  },
  sveltekit: {
    runtime: ["@nativium/svelte", "svelte"],
    tools: [
      "@nativium/sveltekit",
      "@sveltejs/adapter-node",
      "@sveltejs/kit",
      "@sveltejs/vite-plugin-svelte",
      "svelte-check",
    ],
    check: "svelte-kit sync && svelte-check",
    imports: {
      "@sveltejs/adapter-node": "adapter",
      "@sveltejs/kit/vite": "{ sveltekit }",
    },
    plugins: ["sveltekit({ adapter: adapter() })"],
  },
  preact: {
    runtime: ["preact"],
    tools: [],
    check: "tsc",
    imports: {},
    plugins: [],
  },
  "react-router": {
    runtime: [
      "@react-router/node",
      "@react-router/serve",
      "isbot",
      "react",
      "react-dom",
      "react-router",
    ],
    tools: [
      "@nativium/react-router",
      "@react-router/dev",
      "@types/react",
      "@types/react-dom",
    ],
    check: "react-router typegen && tsc",
    imports: { "@react-router/dev/vite": "{ reactRouter }" },
    plugins: ["reactRouter()"],
  },
  "tanstack-start": {
    runtime: [
      "@tanstack/react-router",
      "@tanstack/react-start",
      "react",
      "react-dom",
    ],
    tools: [
      "@nativium/tanstack-start",
      "@types/react",
      "@types/react-dom",
      "@vitejs/plugin-react",
    ],
    check: "tsc",
    imports: {
      "@tanstack/react-start/plugin/vite": "{ tanstackStart }",
      "@vitejs/plugin-react": "react",
    },
    plugins: ["tanstackStart()", "react()"],
  },
  next: {
    runtime: ["react", "react-dom", "react-server-dom-webpack", "vinext"],
    tools: [
      "@nativium/next",
      "@types/react",
      "@types/react-dom",
      "@vitejs/plugin-react",
      "@vitejs/plugin-rsc",
    ],
    check: "tsc",
    imports: { vinext: "vinext" },
    plugins: ["vinext()"],
  },
  nuxt: {
    runtime: ["nuxt", "vue"],
    tools: ["@nativium/nuxt", "vue-tsc"],
    check: "nuxt typecheck",
    imports: {},
    plugins: [],
  },
  astro: {
    runtime: ["@astrojs/node", "@astrojs/react", "astro", "react", "react-dom"],
    tools: [
      "@astrojs/check",
      "@nativium/astro",
      "@types/react",
      "@types/react-dom",
    ],
    check: "astro check",
    imports: {},
    plugins: [],
  },
};

const OVERRIDES: Partial<Record<Template, Record<string, string>>> = {
  next: { "fflate@<0.7.5": "^0.7.5" },
  nuxt: { "minimatch@>=7 <11.0.8": "^11.0.12", "tar@<8.0.2": "^8.1.7" },
};

function workspace(template: Template): string {
  const overrides = Object.entries(OVERRIDES[template] ?? {}).map(
    ([from, to]) => `  ${JSON.stringify(from)}: ${to}\n`,
  );
  return `allowBuilds:\n  core-js: false\n  esbuild: false\n${overrides.length > 0 ? `overrides:\n${overrides.join("")}` : ""}`;
}

const OWN_BUILD: Partial<Record<Template, string>> = {
  nuxt: "nuxt build",
  astro: "astro build",
};

function packageJson(
  name: string,
  { template, tailwind, ui }: Options,
): string {
  const framework = FRAMEWORKS[template];
  const runtime = [
    "@nativium/core",
    ...framework.runtime,
    ...(ui ? ["@nativium/ui"] : []),
  ];
  const build = OWN_BUILD[template];
  const tools = [
    "nativium",
    ...(build == null ? ["@nativium/vite", "vite"] : []),
    "@types/node",
    "typescript",
    ...framework.tools,
    ...(tailwind ? ["tailwindcss", "@tailwindcss/vite"] : []),
  ];
  return `${JSON.stringify(
    {
      name,
      type: "module",
      version: "0.1.0",
      private: true,
      scripts: {
        dev: "nativium dev",
        "dev:ios": "nativium dev ios",
        "dev:android": "nativium dev android",
        build: build ?? "vite build",
        "build:ios": "nativium build ios",
        "build:android": "nativium build android",
        check: framework.check,
      },
      dependencies: dependencies(runtime),
      devDependencies: dependencies(tools),
    },
    null,
    2,
  )}\n`;
}

function identity(name: string): { title: string; id: string } {
  return {
    title: `name: ${JSON.stringify(name)}`,
    id: `id: ${JSON.stringify(`com.example.${slug(name) || "app"}`)}`,
  };
}

function viteConfig(name: string, { template, tailwind }: Options): string {
  const framework = FRAMEWORKS[template];
  const imports: Record<string, string> = {
    ...framework.imports,
    "@nativium/vite": "{ nativium }",
    ...(tailwind && { "@tailwindcss/vite": "tailwindcss" }),
    vite: "{ defineConfig }",
  };
  const { title, id } = identity(name);
  const withOrigin = `{
      app: {
        ${title},
        ${id},
        origin: "https://example.com",
      },
    }`;
  const app: Record<Template, string> = {
    svelte: `{ app: { ${title}, ${id} } }`,
    sveltekit: withOrigin,
    preact: `{
      entry: "/src/main.tsx",
      app: { ${title}, ${id} },
    }`,
    "react-router": withOrigin,
    "tanstack-start": withOrigin,
    next: withOrigin,
    nuxt: withOrigin,
    astro: withOrigin,
  };
  const plugins = [
    ...(tailwind ? ["tailwindcss()"] : []),
    ...framework.plugins,
    `nativium(${app[template]})`,
  ];
  const lines = Object.entries(imports)
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([from, names]) => `import ${names} from "${from}";\n`);
  return `${lines.join("")}\nexport default defineConfig({\n  plugins: [\n${plugins.map((item) => `    ${item},\n`).join("")}  ],\n});\n`;
}

function nuxtConfig(name: string, { tailwind }: Options): string {
  const { title, id } = identity(name);
  return [
    ...(tailwind ? ['import tailwindcss from "@tailwindcss/vite";\n\n'] : []),
    "export default defineNuxtConfig({\n",
    '  modules: ["@nativium/nuxt"],\n',
    ...(tailwind
      ? ['  css: ["~/app.css"],\n', "  vite: { plugins: [tailwindcss()] },\n"]
      : []),
    "  app: {\n",
    "    head: {\n",
    '      htmlAttrs: { lang: "en" },\n',
    '      viewport:\n        "width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content",\n',
    "      meta: [\n",
    '        { name: "color-scheme", content: "light dark" },\n',
    '        { name: "text-scale", content: "scale" },\n',
    '        { name: "format-detection", content: "telephone=no" },\n',
    "      ],\n",
    "    },\n",
    "  },\n",
    "  nativium: {\n",
    "    app: {\n",
    `      ${title},\n`,
    `      ${id},\n`,
    '      origin: "https://example.com",\n',
    "    },\n",
    "  },\n",
    '  compatibilityDate: "2026-12-01",\n',
    "});\n",
  ].join("");
}

function astroConfig(name: string, { tailwind }: Options): string {
  const { title, id } = identity(name);
  return [
    'import node from "@astrojs/node";\n',
    'import react from "@astrojs/react";\n',
    'import nativium from "@nativium/astro";\n',
    ...(tailwind ? ['import tailwindcss from "@tailwindcss/vite";\n'] : []),
    'import { defineConfig } from "astro/config";\n\n',
    "export default defineConfig({\n",
    '  output: "server",\n',
    '  adapter: node({ mode: "standalone" }),\n',
    "  integrations: [\n",
    "    react(),\n",
    "    nativium({\n",
    "      app: {\n",
    `        ${title},\n`,
    `        ${id},\n`,
    '        origin: "https://example.com",\n',
    "      },\n",
    "    }),\n",
    "  ],\n",
    ...(tailwind ? ["  vite: { plugins: [tailwindcss()] },\n"] : []),
    "});\n",
  ].join("");
}

function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

const TSCONFIG = {
  compilerOptions: {
    target: "ES2024",
    module: "ESNext",
    moduleResolution: "bundler",
    lib: ["ES2024", "DOM"],
    types: ["node", "vite/client", "@nativium/vite/client"],
    strict: true,
    verbatimModuleSyntax: true,
    allowImportingTsExtensions: true,
    noEmit: true,
    skipLibCheck: true,
    isolatedModules: true,
  },
  include: ["src", "vite.config.ts"],
};

function read(file: string): string {
  return readFileSync(path.join(templates, file), "utf8");
}

function indexHtml(name: string, entry: string): string {
  return read("index.html")
    .replace("%name%", () =>
      name.replaceAll("&", "&amp;").replaceAll("<", "&lt;"),
    )
    .replace("%entry%", () => entry);
}

function withCss(file: string, css: string, hasTailwind: boolean): string {
  const source = read(file);
  if (!hasTailwind) return source;
  const end = source.indexOf("\n\n") + 1;
  return `${source.slice(0, end)}import "${css}";\n${source.slice(end)}`;
}

function sharedFiles(name: string, options: Options): Record<string, File> {
  const { template, tailwind } = options;
  const hasAppFolder = ["react-router", "next", "nuxt"].includes(template);
  return {
    ".gitignore":
      "node_modules/\ndist/\nbuild/\n.svelte-kit/\n.react-router/\n.tanstack/\n.nuxt/\n.output/\n.astro/\n.nativium/\n*.jks\n*.keystore\n",
    "AGENTS.md": { from: "AGENTS.md" },
    "package.json": packageJson(name, options),
    "pnpm-workspace.yaml": workspace(template),
    ...(template === "nuxt"
      ? { "nuxt.config.ts": nuxtConfig(name, options) }
      : template === "astro"
        ? { "astro.config.mjs": astroConfig(name, options) }
        : { "vite.config.ts": viteConfig(name, options) }),
    ...(tailwind && {
      [hasAppFolder ? "app/app.css" : "src/app.css"]: {
        from: stylesheet(options),
      },
    }),
  };
}

function stylesheet({ preflight }: Options): string {
  return preflight ? "preflight.css" : "app.css";
}

function files(name: string, options: Options): Record<string, File> {
  const { template, tailwind, ui } = options;
  const page = { from: ui ? "svelte/page-ui.svelte" : "svelte/page.svelte" };
  const shared = sharedFiles(name, options);
  if (template === "next")
    return {
      ...shared,
      "tsconfig.json": json({
        ...TSCONFIG,
        compilerOptions: {
          ...TSCONFIG.compilerOptions,
          jsx: "react-jsx",
          types: [...TSCONFIG.compilerOptions.types, "vinext/types"],
        },
        include: ["app", "vite.config.ts"],
      }),
      "app/layout.tsx": withCss("next/layout.tsx", "./app.css", tailwind),
      "app/page.tsx": { from: "next/page.tsx" },
      "app/counter.tsx": { from: "next/counter.tsx" },
    };
  if (template === "nuxt")
    return {
      ...shared,
      "tsconfig.json": json({
        files: [],
        references: [
          { path: "./.nuxt/tsconfig.app.json" },
          { path: "./.nuxt/tsconfig.server.json" },
          { path: "./.nuxt/tsconfig.shared.json" },
          { path: "./.nuxt/tsconfig.node.json" },
        ],
      }),
      "app/app.vue": { from: "nuxt/app.vue" },
      "app/pages/index.vue": { from: "nuxt/index.vue" },
      "server/api/greeting.ts": { from: "nuxt/greeting.ts" },
    };
  if (template === "astro")
    return {
      ...shared,
      "tsconfig.json": json({
        extends: "astro/tsconfigs/strict",
        compilerOptions: { jsx: "react-jsx", jsxImportSource: "react" },
        include: [".astro/types.d.ts", "src"],
      }),
      "src/pages/index.astro": tailwind
        ? read("astro/index.astro").replace(
            "---\n",
            '---\nimport "../app.css";\n',
          )
        : { from: "astro/index.astro" },
      "src/components/counter.tsx": { from: "astro/counter.tsx" },
    };
  if (template === "sveltekit")
    return {
      ...shared,
      "tsconfig.json": json({
        extends: "$app/tsconfig",
        include: ["src", "*.ts"],
      }),
      "src/app.d.ts": '/// <reference types="@nativium/vite/client" />\n',
      "src/app.html": { from: "svelte/app.html" },
      "src/routes/+page.svelte": page,
      ...(tailwind && {
        "src/routes/+layout.svelte": { from: "svelte/layout.svelte" },
      }),
    };
  if (template === "react-router")
    return {
      ...shared,
      "tsconfig.json": json({
        ...TSCONFIG,
        compilerOptions: {
          ...TSCONFIG.compilerOptions,
          jsx: "react-jsx",
          rootDirs: [".", "./.react-router/types"],
        },
        include: [".react-router/types/**/*", "app", "*.ts"],
      }),
      "react-router.config.ts": { from: "react-router/react-router.config.ts" },
      "app/root.tsx": withCss("react-router/root.tsx", "./app.css", tailwind),
      "app/routes.ts": { from: "react-router/routes.ts" },
      "app/routes/home.tsx": { from: "react-router/home.tsx" },
    };
  if (template === "tanstack-start")
    return {
      ...shared,
      "tsconfig.json": json({
        ...TSCONFIG,
        compilerOptions: { ...TSCONFIG.compilerOptions, jsx: "react-jsx" },
      }),
      "src/router.tsx": { from: "tanstack-start/router.tsx" },
      "src/routeTree.gen.ts": { from: "tanstack-start/routeTree.gen.ts" },
      "src/routes/__root.tsx": withCss(
        "tanstack-start/root.tsx",
        "../app.css",
        tailwind,
      ),
      "src/routes/index.tsx": { from: "tanstack-start/index.tsx" },
    };
  if (template === "preact")
    return {
      ...shared,
      "tsconfig.json": json({
        ...TSCONFIG,
        compilerOptions: {
          ...TSCONFIG.compilerOptions,
          jsx: "react-jsx",
          jsxImportSource: "preact",
        },
      }),
      "index.html": indexHtml(name, "/src/main.tsx"),
      "src/main.tsx": `import { render } from "preact";\nimport { App } from "./App.tsx";\nimport "./app.css";\n\nrender(<App />, document.body);\n`,
      "src/App.tsx": { from: "preact/App.tsx" },
      "src/app.css": `${tailwind ? `${read(stylesheet(options))}\n` : ""}${read("preact/app.css")}`,
    };
  const css = tailwind ? 'import "./app.css";\n' : "";
  return {
    ...shared,
    "tsconfig.json": json(TSCONFIG),
    "index.html": indexHtml(name, "/src/main.ts"),
    "src/main.ts": `import { mount } from "svelte";\nimport App from "./App.svelte";\n${css}\nmount(App, { target: document.body });\n`,
    "src/App.svelte": page,
  };
}

function pascal(name: string): string {
  return name
    .split(/[^a-z0-9]+/i)
    .filter((part) => part !== "")
    .map((part) => part[0]!.toUpperCase() + part.slice(1))
    .join("");
}

function moduleFiles(name: string): Record<string, string> {
  const type = pascal(name);
  const file = name.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-");
  const word = slug(name);
  const namespace = `com.example.${KEYWORDS.has(word) ? `${word}module` : word}`;
  return {
    ".gitignore": "node_modules/\n",
    "package.json": `${JSON.stringify(
      {
        name,
        type: "module",
        version: "0.1.0",
        exports: { ".": `./src/${file}.native.ts` },
        files: ["src", "ios", "android"],
        scripts: { test: "vitest run", check: "tsc" },
        peerDependencies: dependencies(["@nativium/core"]),
        devDependencies: dependencies([
          "@nativium/core",
          "@nativium/vite",
          "@types/node",
          "typescript",
          "vite",
          "vitest",
        ]),
        nativium: { android: { namespace } },
      },
      null,
      2,
    )}\n`,
    "tsconfig.json": json({
      ...TSCONFIG,
      include: ["src", "test", "vite.config.ts"],
    }),
    "vite.config.ts": `import { nativium } from "@nativium/vite";\nimport { defineConfig } from "vite";\n\nexport default defineConfig({ plugins: [nativium()] });\n`,
    [`src/${file}.native.ts`]: `import { defineModule } from "@nativium/core/native";

export interface ${type} {
  /** Returns a greeting from the platform. */
  hello(name: string): string;
  /** The name and version of the operating system. */
  system(): Promise<string>;
}

export default defineModule<${type}>("${type}", {
  ios: "${type}Module",
  android: "${type}Module",
  web: () => import("./${file}.web.ts"),
});
`,
    [`src/${file}.web.ts`]: `import type { WebModule } from "@nativium/core/native";
import type { ${type} } from "./${file}.native.ts";

export default {
  hello: (name) => \`Hello, \${name}, from the web\`,
  system: async () => navigator.userAgent,
} satisfies WebModule<${type}>;
`,
    [`ios/${type}Module.swift`]: String.raw`import Nativium
import UIKit

final class ${type}Module: ${type}Spec {
  func hello(name: String) -> String {
    "Hello, \(name), from iOS"
  }

  @MainActor func system() async -> String {
    "\(UIDevice.current.systemName) \(UIDevice.current.systemVersion)"
  }
}
`,
    [`android/${namespace.replaceAll(".", "/")}/${type}Module.kt`]: `package ${namespace}

import android.os.Build

class ${type}Module : ${type}Spec() {
  override fun hello(name: String): String = "Hello, $name, from Android"

  override suspend fun system(): String = "Android \${Build.VERSION.RELEASE}"
}
`,
    [`test/${file}.fake.ts`]: `import type { WebModule } from "@nativium/core/native";
import type { ${type} } from "../src/${file}.native.ts";

export default {
  hello: (name) => \`Hello, \${name}, from the fake\`,
  system: async () => "Fake 1.0",
} satisfies WebModule<${type}>;
`,
    [`test/${file}.test.ts`]: `import { launch } from "@nativium/core/headless";
import { describe, expect, it } from "vitest";
import ${type} from "../src/${file}.native.ts";
import fake from "./${file}.fake.ts";

const SIDES = { web: {}, fake: { modules: { "${name}/${type}": fake } } };

for (const [side, options] of Object.entries(SIDES))
  describe(side, () => {
    it("greets by name at once", async () => {
      const app = launch(() => {}, options);
      expect(${type}.hello("Ada")).toMatch(/^Hello, Ada, from /);
      await app.destroy();
    });

    it("names the system", async () => {
      const app = launch(() => {}, options);
      expect(await ${type}.system()).not.toBe("");
      await app.destroy();
    });
  });
`,
  };
}

function write(directory: string, entries: Array<[string, File]>): string {
  const target = path.resolve(directory);
  if (existsSync(target) && readdirSync(target).length > 0)
    throw new Error(`${target} is not empty`);
  for (const [file, content] of entries) {
    const destination = path.join(target, file);
    mkdirSync(path.dirname(destination), { recursive: true });
    if (typeof content === "string") writeFileSync(destination, content);
    else cpSync(path.join(templates, content.from), destination);
  }
  return target;
}

function next(target: string, command: string): string {
  const relative = path.relative(process.cwd(), target);
  return `Created ${target}\n\n  cd ${relative === "" ? "." : relative}\n  pnpm install\n  ${command}\n`;
}

export function createModule(directory: string): string {
  const name = path.basename(path.resolve(directory));
  if (!/^[a-z][\w.-]*$/i.test(name))
    throw new Error(
      `${JSON.stringify(name)} can't name a module; start it with a letter and use letters, digits, dots, dashes, and underscores`,
    );
  return next(write(directory, Object.entries(moduleFiles(name))), "pnpm test");
}

export function create(
  directory: string,
  {
    template,
    tailwind,
    preflight,
    ui,
  }: { template: string; tailwind: boolean; preflight: boolean; ui: boolean },
): string {
  const known = TEMPLATES.find((name) => name === template);
  if (known == null)
    throw new Error(
      `${JSON.stringify(template)} isn't a template; use one of ${TEMPLATES.join(", ")}`,
    );
  if (ui && known !== "svelte" && known !== "sveltekit")
    throw new Error("--ui needs the svelte or sveltekit template");
  const name = path.basename(path.resolve(directory));
  const entries = Object.entries(
    files(name, {
      template: known,
      tailwind: tailwind || preflight,
      preflight: preflight && !tailwind,
      ui,
    }),
  );
  return next(write(directory, entries), "pnpm dev");
}

export function scaffold(
  [directory, name]: Array<string>,
  options: {
    template: string;
    tailwind: boolean;
    preflight: boolean;
    ui: boolean;
  },
): string {
  if (directory == null) throw new Error("usage: nativium create <directory>");
  if (directory !== "module") return create(directory, options);
  if (name == null)
    throw new Error("usage: nativium create module <directory>");
  return createModule(name);
}
