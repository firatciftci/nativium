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
      entry: ["scripts/*.ts", "documentation/docs/*/examples/*/*.ts"],
      ignoreDependencies: ["@sveltejs/package", "@nativium/ui", "preact"],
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
      ignoreDependencies: ["@nativium/core"],
    },
    "apps/lab": {
      ignoreDependencies: ["@nativium/ui"],
      ignoreIssues: { "src/lib/components/ui/**": ["exports"] },
    },
    "frameworks/next": {
      entry: ["app/**/*.{ts,tsx}"],
      ignoreDependencies: ["next"],
    },
    "packages/cli": {
      entry: ["test/fixtures/**/main.js"],
      ignoreDependencies: ["@nativium/android", "@nativium/ios"],
    },
    "packages/core": {
      entry: [
        "test/fixtures/**/main.ts",
        "src/dev/{client,device,driver,remote,vite-client}.ts",
        "src/dom/index.ts",
        "src/web/globals.ts",
        "src/web/relay.ts",
        "src/web/script-parser-install.ts",
        "src/web/worker-runtime.ts",
        "src/headless-worker.ts",
        "src/headless-runtime.ts",
        "src/intl.ts",
        "test/fixtures/workers/*",
      ],
      ignore: ["src/vendor/**"],
    },
    "packages/svelte": {
      entry: [
        "src/{reactivity,runtime,test-runtime,view.svelte}.ts",
        "test/fixtures/{configured,golden,inline}/**/*.{js,svelte}",
      ],
    },
    "packages/sveltekit": { entry: ["src/start.ts"] },
    "packages/vite": { ignoreDependencies: [/^@formatjs\//] },
    "tools/oracle": {
      ignoreDependencies: [/^@webref\//, "@mdn/browser-compat-data"],
    },
    "packages/create": {
      ignore: ["template/**"],
      ignoreDependencies: [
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
        "vite",
        "vue",
        "vue-tsc",
      ],
    },
  },
  ignoreBinaries: ["cbindgen", "rustc", "rustfmt", "rustup", "sips"],
  compilers: { svelte: scripts },
} satisfies KnipConfig;
