import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, expect, it } from "vitest";
import { create } from "create-nativium";

const root = mkdtempSync(path.join(tmpdir(), "sn-create-"));

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

function scaffold(
  name: string,
  options: {
    template: string;
    tailwind: boolean;
    preflight?: boolean;
    ui: boolean;
  },
): string {
  const directory = path.join(root, name);
  create(directory, { preflight: false, ...options });
  return directory;
}

it("creates the files that the project structure page lists", () => {
  const app = scaffold("my-app", {
    template: "svelte",
    tailwind: false,
    ui: false,
  });
  const files = readdirSync(app, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      path
        .relative(app, path.join(entry.parentPath, entry.name))
        .split(path.sep)
        .join("/"),
    )
    .toSorted((a, b) => a.localeCompare(b));
  expect(files).toEqual([
    ".gitignore",
    "AGENTS.md",
    "index.html",
    "package.json",
    "pnpm-workspace.yaml",
    "src/App.svelte",
    "src/main.ts",
    "tsconfig.json",
    "vite.config.ts",
  ]);
  expect(readFileSync(path.join(app, "vite.config.ts"), "utf8")).toBe(
    `import { nativium } from "@nativium/vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    svelte(),
    nativium({ app: { name: "my-app", id: "com.example.myapp" } }),
  ],
});
`,
  );
});

it("writes a SvelteKit config with the plugins on their own lines", () => {
  const app = scaffold("todos", {
    template: "sveltekit",
    tailwind: true,
    ui: true,
  });
  expect(readFileSync(path.join(app, "vite.config.ts"), "utf8")).toBe(
    `import { nativium } from "@nativium/vite";
import adapter from "@sveltejs/adapter-node";
import { sveltekit } from "@sveltejs/kit/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    tailwindcss(),
    sveltekit({ adapter: adapter() }),
    nativium({
      app: {
        name: "todos",
        id: "com.example.todos",
        origin: "https://example.com",
      },
    }),
  ],
});
`,
  );
});

it("adds only Preflight through the Tailwind Vite plugin", () => {
  const app = scaffold("reset", {
    template: "sveltekit",
    tailwind: false,
    preflight: true,
    ui: false,
  });
  expect(readFileSync(path.join(app, "src/app.css"), "utf8")).toBe(
    '@import "tailwindcss/preflight.css" layer(base);\n',
  );
  expect(readFileSync(path.join(app, "vite.config.ts"), "utf8")).toContain(
    "tailwindcss(),",
  );
  const manifest = JSON.parse(
    readFileSync(path.join(app, "package.json"), "utf8"),
  ) as { devDependencies: Record<string, string> };
  expect(Object.keys(manifest.devDependencies)).toEqual(
    expect.arrayContaining(["tailwindcss", "@tailwindcss/vite"]),
  );
});

it("writes a Preact app whose entry is a .tsx file", () => {
  const app = scaffold("notes", {
    template: "preact",
    tailwind: false,
    ui: false,
  });
  expect(readFileSync(path.join(app, "vite.config.ts"), "utf8")).toBe(
    `import { nativium } from "@nativium/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    nativium({
      entry: "/src/main.tsx",
      app: { name: "notes", id: "com.example.notes" },
    }),
  ],
});
`,
  );
  expect(readFileSync(path.join(app, "index.html"), "utf8")).toContain(
    'src="/src/main.tsx"',
  );
});

it("rejects a template it doesn't know, and --ui without Svelte", () => {
  expect(() =>
    scaffold("a", { template: "react", tailwind: false, ui: false }),
  ).toThrow("isn't a template");
  expect(() =>
    scaffold("b", { template: "preact", tailwind: false, ui: true }),
  ).toThrow("--ui needs");
});

it("writes a React Router app with its routes in app/", () => {
  const app = scaffold("routes", {
    template: "react-router",
    tailwind: true,
    ui: false,
  });
  expect(readFileSync(path.join(app, "vite.config.ts"), "utf8")).toBe(
    `import { nativium } from "@nativium/vite";
import { reactRouter } from "@react-router/dev/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    tailwindcss(),
    reactRouter(),
    nativium({
      app: {
        name: "routes",
        id: "com.example.routes",
        origin: "https://example.com",
      },
    }),
  ],
});
`,
  );
  for (const file of [
    "react-router.config.ts",
    "app/routes.ts",
    "app/routes/home.tsx",
    "app/app.css",
  ])
    expect(readFileSync(path.join(app, file), "utf8")).not.toBe("");
  expect(readFileSync(path.join(app, "app/root.tsx"), "utf8")).toContain(
    'import "./app.css";',
  );
  const manifest = JSON.parse(
    readFileSync(path.join(app, "package.json"), "utf8"),
  ) as { devDependencies: Record<string, string> };
  expect(manifest.devDependencies["@nativium/react-router"]).toBeDefined();
});

it("writes a TanStack Start app with its routes in src/routes", () => {
  const app = scaffold("start", {
    template: "tanstack-start",
    tailwind: true,
    ui: false,
  });
  expect(readFileSync(path.join(app, "vite.config.ts"), "utf8")).toContain(
    "    tanstackStart(),\n    react(),\n    nativium({",
  );
  for (const file of [
    "src/router.tsx",
    "src/routeTree.gen.ts",
    "src/routes/index.tsx",
    "src/app.css",
  ])
    expect(readFileSync(path.join(app, file), "utf8")).not.toBe("");
  expect(
    readFileSync(path.join(app, "src/routes/__root.tsx"), "utf8"),
  ).toContain('} from "@tanstack/react-router";\nimport "../app.css";\n');
});

it("writes a Nuxt app with the module in nuxt.config.ts and no Vite config", () => {
  const app = scaffold("nuxt-app", {
    template: "nuxt",
    tailwind: true,
    ui: false,
  });
  expect(readFileSync(path.join(app, "nuxt.config.ts"), "utf8")).toBe(
    `import tailwindcss from "@tailwindcss/vite";

export default defineNuxtConfig({
  modules: ["@nativium/nuxt"],
  css: ["~/app.css"],
  vite: { plugins: [tailwindcss()] },
  app: {
    head: {
      htmlAttrs: { lang: "en" },
      viewport:
        "width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content",
      meta: [
        { name: "color-scheme", content: "light dark" },
        { name: "text-scale", content: "scale" },
        { name: "format-detection", content: "telephone=no" },
      ],
    },
  },
  nativium: {
    app: {
      name: "nuxt-app",
      id: "com.example.nuxtapp",
      origin: "https://example.com",
    },
  },
  compatibilityDate: "2026-12-01",
});
`,
  );
  expect(readdirSync(app)).not.toContain("vite.config.ts");
  for (const file of [
    "app/app.vue",
    "app/pages/index.vue",
    "app/app.css",
    "server/api/greeting.ts",
  ])
    expect(readFileSync(path.join(app, file), "utf8")).not.toBe("");
  const manifest = JSON.parse(
    readFileSync(path.join(app, "package.json"), "utf8"),
  ) as {
    scripts: Record<string, string>;
    devDependencies: Record<string, string>;
  };
  expect(manifest.scripts.build).toBe("nuxt build");
  expect(manifest.devDependencies["@nativium/nuxt"]).toBeDefined();
  expect(manifest.devDependencies.vite).toBeUndefined();
});

it("writes a Next.js app on vinext with its routes in app/", () => {
  const app = scaffold("next-app", {
    template: "next",
    tailwind: true,
    ui: false,
  });
  expect(readFileSync(path.join(app, "vite.config.ts"), "utf8")).toContain(
    "    vinext(),\n    nativium({",
  );
  for (const file of ["app/page.tsx", "app/counter.tsx", "app/app.css"])
    expect(readFileSync(path.join(app, file), "utf8")).not.toBe("");
  expect(readFileSync(path.join(app, "app/layout.tsx"), "utf8")).toContain(
    'import type { ReactNode } from "react";\nimport "./app.css";\n',
  );
  const manifest = JSON.parse(
    readFileSync(path.join(app, "package.json"), "utf8"),
  ) as { devDependencies: Record<string, string> };
  expect(manifest.devDependencies["@nativium/next"]).toBeDefined();
});

it("writes an Astro app with the integration in astro.config.mjs and no Vite config", () => {
  const app = scaffold("astro-app", {
    template: "astro",
    tailwind: true,
    ui: false,
  });
  expect(readFileSync(path.join(app, "astro.config.mjs"), "utf8")).toBe(
    `import node from "@astrojs/node";
import react from "@astrojs/react";
import nativium from "@nativium/astro";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";

export default defineConfig({
  output: "server",
  adapter: node({ mode: "standalone" }),
  integrations: [
    react(),
    nativium({
      app: {
        name: "astro-app",
        id: "com.example.astroapp",
        origin: "https://example.com",
      },
    }),
  ],
  vite: { plugins: [tailwindcss()] },
});
`,
  );
  expect(readdirSync(app)).not.toContain("vite.config.ts");
  expect(
    readFileSync(path.join(app, "src/pages/index.astro"), "utf8"),
  ).toContain('---\nimport "../app.css";\n');
  for (const file of ["src/components/counter.tsx", "src/app.css"])
    expect(readFileSync(path.join(app, file), "utf8")).not.toBe("");
  const manifest = JSON.parse(
    readFileSync(path.join(app, "package.json"), "utf8"),
  ) as {
    scripts: Record<string, string>;
    devDependencies: Record<string, string>;
  };
  expect(manifest.scripts.build).toBe("astro build");
  expect(manifest.devDependencies["@nativium/astro"]).toBeDefined();
  expect(manifest.devDependencies.vite).toBeUndefined();
});
