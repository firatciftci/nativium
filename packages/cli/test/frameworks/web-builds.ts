import type { ChildProcess } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stop, webServer } from "./harness.ts";
import { releaseBuild } from "./release.ts";

const PREVIEW = ["preview", "--port", "0"];

export const FRAMEWORKS = fileURLToPath(
  new URL("../../../../frameworks", import.meta.url),
);

export const APPS: Record<
  string,
  { title: string; server?: { script?: string; args: Array<string> } }
> = {
  angular: { title: "Angular" },
  astro: {
    title: "Astro",
    server: { script: "dist/server/entry.mjs", args: [] },
  },
  "astro-static": {
    title: "Astro",
    server: {
      script: "node_modules/astro/bin/astro.mjs",
      args: [...PREVIEW, "--host", "127.0.0.1", "--ignore-lock"],
    },
  },
  lit: { title: "Lit" },
  next: {
    title: "Next.js",
    server: {
      script: "node_modules/vinext/dist/cli.js",
      args: ["start", "--port", "0"],
    },
  },
  "next-pages": {
    title: "Next.js",
    server: {
      script: "node_modules/vinext/dist/cli.js",
      args: ["start", "--port", "0"],
    },
  },
  nuxt: {
    title: "Nuxt",
    server: { script: ".output/server/index.mjs", args: [] },
  },
  preact: { title: "Preact" },
  react: { title: "React" },
  "react-router": {
    title: "React Router",
    server: {
      script: "node_modules/@react-router/serve/bin.cjs",
      args: ["build/server/index.js"],
    },
  },
  solid: { title: "Solid" },
  svelte: { title: "Svelte" },
  sveltekit: { title: "SvelteKit", server: { args: PREVIEW } },
  "tanstack-start": { title: "TanStack Start", server: { args: PREVIEW } },
  vue: { title: "Vue" },
};

export function serveBuilt(
  name: string,
  app: string,
): ReturnType<typeof webServer> {
  const server = APPS[name]?.server;
  return webServer(
    app,
    server?.args ?? [...PREVIEW, "--outDir", "."],
    server?.script == null
      ? {}
      : {
          script: path.join(app, server.script),
          variables: { PORT: "0", HOST: "127.0.0.1" },
          isAnnounced: true,
        },
  );
}

export async function serveWebBuild(
  name: string,
): Promise<{
  build: string;
  child: ChildProcess;
  origin: string;
  output: Array<string>;
}> {
  const server = APPS[name]?.server;
  const build = await releaseBuild(path.join(FRAMEWORKS, name));
  const app = path.join(build, server == null ? "web" : "app");
  const { child, output, started } = serveBuilt(name, app);
  try {
    const url = await started;
    const origin = url.replace("0.0.0.0", "127.0.0.1");
    return { build, child, origin, output };
  } catch (error) {
    await stop(child);
    throw error;
  }
}
