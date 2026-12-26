import type {
  Build,
  DevServer,
  Integration,
  NativeApi,
  Origin,
} from "@nativium/vite/integration";
import type { Buffer } from "node:buffer";
import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import type * as NuxtKit from "nuxt/kit";
import type { Nuxt } from "nuxt/schema";
import type { Plugin, PluginOption, UserConfig } from "vite";
import { HUB_PATH } from "@nativium/core/internal/dev";
import { NATIVE, nativeApi, nativeAsClient } from "@nativium/vite/integration";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer, request as forward } from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import process, { env } from "node:process";
import { pathToFileURL } from "node:url";

type Kit = typeof NuxtKit;
type Applies = ReturnType<NonNullable<Plugin["applyToEnvironment"]>>;
type Listener = { url: string; close: () => Promise<void> };
type NuxtServer = {
  listen: (
    port: number,
    options: { hostname: string; showURL: boolean },
  ) => Promise<Listener>;
  upgrade: (request: IncomingMessage, socket: Duplex, head: Buffer) => void;
};
type Captured = { root: string; outDir: string; api: NativeApi };

const CLIENT = "client";
const WEB_ONLY = new Set([
  "nuxt:analyze",
  "nuxt:analyze-minify",
  "nuxt:client-chunks",
  "nuxt:client-manifest",
  "nuxt:compile-hints",
  "nuxt:dev-server",
  "nuxt:optimize-deps-hint",
  "nuxt:sourcemap-export",
  "ssr-styles",
  "nuxt:stable-entry",
]);

function flatten(option: PluginOption): Array<Plugin> {
  if (Array.isArray(option)) return option.flatMap((item) => flatten(item));
  return option == null || option === false || option instanceof Promise
    ? []
    : [option];
}

function share(plugin: Plugin): void {
  if (plugin.name.startsWith("nativium:")) return;
  const applies = plugin.applyToEnvironment;
  if (WEB_ONLY.has(plugin.name))
    plugin.applyToEnvironment = (environment): Applies =>
      environment.name !== NATIVE &&
      (applies?.call(plugin, environment) ?? true);
  else nativeAsClient(plugin);
}

function sharing(): Plugin {
  return {
    name: "nativium:nuxt",
    enforce: "pre",
    config: {
      order: "post",
      handler(config: UserConfig) {
        if (config.environments?.[NATIVE] == null) return null;
        for (const plugin of flatten(config.plugins)) share(plugin);
        const client = config.environments[CLIENT];
        const { "process.env.NODE_ENV": _mode, ...define } =
          client?.define ?? {};
        return {
          environments: {
            [NATIVE]: {
              define,
              optimizeDeps: { exclude: client?.optimizeDeps?.exclude ?? [] },
            },
          },
        };
      },
    },
  };
}

async function loadKit(root: string): Promise<Kit> {
  const require = createRequire(path.join(root, "package.json"));
  return (await import(pathToFileURL(require.resolve("nuxt/kit")).href)) as Kit;
}

function capture(captured: { value: Captured | null }): Plugin {
  return {
    name: "nativium:nuxt-capture",
    configResolved(config) {
      const api = nativeApi(config.plugins);
      const native = config.environments[NATIVE];
      if (api == null || native == null) return;
      captured.value = {
        root: config.root,
        outDir: path.resolve(config.root, native.build.outDir),
        api,
      };
    },
  };
}

function captured(value: Captured | null): Captured {
  if (value == null)
    throw new Error(
      "@nativium/nuxt isn't in the modules of nuxt.config.ts, so Nuxt started Vite without Nativium; add it there",
    );
  return value;
}

async function listen(
  server: Server,
  port: number,
  host: string,
): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = server.address();
  return typeof address === "object" && address != null ? address.port : port;
}

async function dev(
  root: string,
  {
    port = 3000,
    host = "localhost",
  }: { port: number | undefined; host?: string },
): Promise<DevServer> {
  const { buildNuxt, loadNuxt } = await loadKit(root);
  const http = createServer();
  const listening = await listen(http, port, host);
  const origin = `http://localhost:${listening}/`;
  const nuxt: Nuxt = await loadNuxt({
    cwd: root,
    dev: true,
    ready: false,
    overrides: { devServer: { port: listening, url: origin } },
  });
  const state: { value: Captured | null } = { value: null };
  nuxt.hook("vite:extend", ({ config }) => {
    const server = config.server ?? {};
    const ws = typeof server.ws === "object" ? server.ws : {};
    config.server = { ...server, ws: { ...ws, server: http } };
    config.plugins = [...(config.plugins ?? []), capture(state)];
  });
  await nuxt.ready();
  await nuxt.callHook("listen", http, { url: origin });
  await buildNuxt(nuxt);
  const server = nuxt.server as NuxtServer;
  const listener = await server.listen(0, {
    hostname: "127.0.0.1",
    showURL: false,
  });
  const inner = new URL(listener.url);
  const assets = path.posix.join(
    nuxt.options.app.baseURL,
    nuxt.options.app.buildAssetsDir,
  );
  http.on("request", (incoming, outgoing) => {
    const proxied = forward(
      {
        host: inner.hostname,
        port: inner.port,
        path: incoming.url,
        method: incoming.method,
        headers: incoming.headers,
      },
      (response) => {
        outgoing.writeHead(response.statusCode ?? 502, response.headers);
        response.pipe(outgoing);
      },
    );
    proxied.on("error", () => outgoing.destroy());
    incoming.pipe(proxied);
  });
  http.on(
    "upgrade",
    (incoming: IncomingMessage, socket: Duplex, head: Buffer) => {
      const url = incoming.url ?? "/";
      const pathname = URL.parse(url, origin)?.pathname;
      if (pathname == null) {
        socket.destroy();
        return;
      }
      if (pathname === HUB_PATH || url.startsWith(assets)) return;
      server.upgrade(incoming, socket, head);
    },
  );
  const { api } = captured(state.value);
  return {
    origin,
    api,
    close: async () => {
      await nuxt.close();
      http.closeAllConnections();
      await new Promise((resolve) => http.close(resolve));
    },
  };
}

const output = { dir: "" };

async function build(
  root: string,
  { outDir, mode }: { outDir: string | undefined; mode: string | undefined },
): Promise<Build> {
  const { buildNuxt, loadNuxt } = await loadKit(root);
  const nuxt: Nuxt = await loadNuxt({
    cwd: root,
    dev: false,
    ready: false,
    ...(mode != null && { envName: mode }),
  });
  output.dir = path.resolve(
    nuxt.options.rootDir,
    nuxt.options.nitro.output?.dir ?? ".output",
  );
  const state: { value: Captured | null } = { value: null };
  nuxt.hook("vite:extend", ({ config }) => {
    config.plugins = [
      ...(config.plugins ?? []),
      capture(state),
      ...(outDir == null
        ? []
        : [
            {
              name: "nativium:nuxt-out-dir",
              enforce: "post",
              config: () => ({
                environments: {
                  [NATIVE]: { build: { outDir: path.join(outDir, "native") } },
                },
              }),
            } satisfies Plugin,
          ]),
    ];
  });
  await nuxt.ready();
  try {
    await buildNuxt(nuxt);
  } finally {
    await nuxt.close();
  }
  const { root: base, outDir: out, api } = captured(state.value);
  return { root: base, outDir: out, hooks: api.config.hooks };
}

async function serve({ root }: { root: string }): Promise<Origin> {
  const dir = output.dir === "" ? path.join(root, ".output") : output.dir;
  const child = spawn(process.execPath, [path.join(dir, "server/index.mjs")], {
    env: { ...env, PORT: "0", HOST: "127.0.0.1" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const exited = once(child, "exit");
  const url = await new Promise<string>((resolve, reject) => {
    let text = "";
    child.stdout.on("data", (chunk: Buffer) => {
      text += chunk.toString();
      const found = /Listening on:?\s+(http:\/\/\S+)/.exec(text)?.[1];
      if (found != null) resolve(found);
    });
    void exited.then(() => {
      reject(new Error("Nuxt's production server stopped before it listened"));
    });
  });
  return {
    url,
    close: async () => {
      if (child.exitCode != null) return;
      child.kill();
      await exited;
    },
  };
}

export function integration(): Array<Integration> {
  return [
    {
      name: "@nativium/nuxt",
      framework: "Nuxt",
      plugin: '"@nativium/nuxt" in the modules of nuxt.config.ts',
      pairs: "nuxt:environments",
      plugins: [sharing()],
      pair: () => {},
      runner: { dev, build },
      prerender: serve,
      base: () => "/",
    },
  ];
}
