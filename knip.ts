import type { KnipConfig } from "knip";
import { parse } from "svelte/compiler";

type Span = { start: number; end: number };

function span(node: object): Span {
  return node as Span;
}

function scripts(source: string): string {
  const { module, instance } = parse(source, { modern: true });
  const parts: Array<string> = [];
  if (module != null) {
    const { start, end } = span(module.content);
    parts.push(source.slice(start, end));
  }
  if (instance != null) {
    let { start } = span(instance.content);
    let code = "";
    for (const node of instance.content.body)
      if (node.type === "ExportNamedDeclaration" && node.declaration != null) {
        code += source.slice(start, span(node).start);
        start = span(node.declaration).start;
      }
    parts.push(code + source.slice(start, span(instance.content).end));
  }
  return parts.join("\n");
}

export default {
  workspaces: {
    ".": {
      entry: ["scripts/**/*.ts", "documentation/docs/*/examples/*/*.ts"],
      ignore: ["hermes/bytecode/**"],
      ignoreDependencies: ["@sveltejs/package"],
      ignoreUnresolved: ["./gradlew"],
      ignoreBinaries: [
        "bwrap",
        "fuse2fs",
        "fusermount",
        "hdiutil",
        "journalctl",
        "mkfs.ext2",
        "mount",
        "sample",
        "sqlite3",
        "systemd-run",
        "umount",
        "xattr",
      ],
    },
    "apps/kit": {
      entry: [
        "src/routes/**/+*.{ts,svelte}",
        "src/hooks.{client,server}.ts",
        "src/params.ts",
      ],
      ignoreUnresolved: [/^\$app\//],
    },
    "apps/corpus": {
      entry: ["src/routes/*.ts", "public/sw.js"],
      ignore: ["public/fixtures/**"],
    },
    "apps/lab": { ignoreIssues: { "src/lib/components/ui/**": ["exports"] } },
    "frameworks/next": {
      entry: ["app/**/*.{ts,tsx}"],
      ignoreDependencies: ["next"],
    },
    "frameworks/next-pages": {
      entry: ["pages/**/*.{ts,tsx}", "middleware.ts", "next.config.mjs"],
      ignoreDependencies: ["next"],
    },
    "frameworks/tanstack-start": {
      entry: ["src/routes/**/*.tsx"],
      ignoreDependencies: [
        "@tanstack/react-query",
        "@tanstack/react-router-ssr-query",
      ],
      ignoreUnresolved: ["./routeTree.gen"],
    },
    "tools/push-check": { entry: ["public/sw.js"] },
    "packages/cli": {
      entry: ["test/fixtures/**/*.{js,ts}"],
      ignoreDependencies: ["computed-lib", "styled-export", "tailwindcss"],
    },
    "packages/core": {
      entry: [
        "src/dev/{client,device,driver,remote,vite-client}.ts",
        "src/dom/index.ts",
        "src/web/globals.ts",
        "src/web/realm-runtime.ts",
        "src/web/part-loader.ts",
        "src/dom/imported-styles.ts",
        "src/web/relay.ts",
        "src/web/script-parser-install.ts",
        "src/web/worker-runtime.ts",
        "src/headless-worker.ts",
        "src/headless-runtime.ts",
        "src/intl.ts",
        "test/fixtures/**/*.{js,ts}",
        "src/**/*.native.ts",
      ],
      ignore: ["src/vendor/**", "test/fixtures/specs/golden/**"],
    },
    "packages/svelte": {
      entry: [
        "src/{reactivity,runtime,test-runtime,view.svelte}.ts",
        "test/fixtures/{configured,golden,inline,platform}/**/*.{js,svelte}",
      ],
    },
    "packages/astro": { entry: ["src/islands.ts"] },
    "packages/sveltekit": { entry: ["src/start.ts"] },
    "packages/nuxt": { ignoreDependencies: ["vue"] },
    "packages/react-router": {
      entry: ["src/start.ts"],
      ignoreDependencies: ["@react-router/dev"],
    },
    "packages/vite": {
      ignoreDependencies: [/^@formatjs\//, "cldr-core", "make-plural-compiler"],
    },
    "tools/oracle": {
      ignoreDependencies: [/^@webref\//, "@mdn/browser-compat-data", "svelte"],
    },
    "packages/create": {
      ignore: ["template/**"],
      ignoreDependencies: [
        /^@astrojs\//,
        /^@react-router\//,
        /^@tanstack\//,
        /^@types\/react/,
        "@vitejs/plugin-react",
        "@sveltejs/vite-plugin-svelte",
        "astro",
        "isbot",
        "react",
        "react-dom",
        "react-router",
        "@sveltejs/adapter-node",
        "@sveltejs/kit",
        "@tailwindcss/vite",
        "@vitejs/plugin-rsc",
        "nuxt",
        "preact",
        "react-server-dom-webpack",
        "svelte",
        "svelte-check",
        "tailwindcss",
        "vinext",
        "vue",
        "vue-tsc",
      ],
    },
  },
  ignoreDependencies: [/^@nativium\//],
  ignoreExportsUsedInFile: true,
  ignoreBinaries: [
    "build",
    "c++",
    "cbindgen",
    "cc",
    "clang",
    "clang++",
    "cmake",
    "gn",
    "make",
    "ninja",
    "nm",
    "rustc",
    "rustfmt",
    "rustup",
    "sips",
    "uvx",
    "zig",
  ],
  compilers: { svelte: scripts },
} satisfies KnipConfig;
