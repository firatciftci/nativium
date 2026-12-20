import type { ServerResponse } from "node:http";
import type { Logger, Plugin, ViteDevServer } from "vite";
import {
  cached,
  CLIENT_PATH,
  SOURCE_MAP_PATH,
  TARGET,
} from "@nativium/core/internal/build";
import path from "node:path";
import { build, DevEnvironment, normalizePath } from "vite";
import { Hub } from "./hub.ts";
import { mirrorLoopback } from "./loopback.ts";
import { DRIVER, GLOBALS, httpServerOf, NATIVE } from "./plugins.ts";
import { mapStack } from "./stack.ts";

const DEV_CLIENT = normalizePath(
  path.join(
    path.dirname(import.meta.filename),
    `dev-client${path.extname(import.meta.filename)}`,
  ),
);

class NativeDevEnvironment extends DevEnvironment {
  override async fetchModule(
    ...[id, ...rest]: Parameters<DevEnvironment["fetchModule"]>
  ): ReturnType<DevEnvironment["fetchModule"]> {
    const { base } = this.config;
    const url =
      base !== "/" && id.startsWith(base) ? `/${id.slice(base.length)}` : id;
    return super.fetchModule(url, ...rest);
  }
}

async function buildDevClient(): Promise<string> {
  const output = await build({
    configFile: false,
    logLevel: "silent",
    build: {
      write: false,
      target: TARGET,
      minify: false,
      rolldownOptions: {
        input: DEV_CLIENT,
        output: { format: "iife", codeSplitting: false },
      },
    },
  });
  const result = Array.isArray(output) ? output[0] : output;
  if (result == null || !("output" in result))
    throw new Error("the dev client did not build");
  return `"use strict";\n${result.output[0].code}`;
}

const devClient = cached(buildDevClient);

async function serveSourceMap(
  server: ViteDevServer,
  address: string | undefined,
  response: ServerResponse,
  next: () => void,
): Promise<void> {
  const url = new URL(address ?? "", "http://localhost").searchParams.get(
    "url",
  );
  const node =
    url == null
      ? undefined
      : await server.environments[NATIVE]?.moduleGraph.getModuleByUrl(url);
  const map = node?.transformResult?.map;
  if (map == null) {
    next();
    return;
  }
  response.setHeader("Content-Type", "application/json");
  response.setHeader("Access-Control-Allow-Origin", "*");
  response.end(JSON.stringify(map));
}

async function serveDevClient(
  response: ServerResponse,
  next: (error: unknown) => void,
): Promise<void> {
  try {
    const code = await devClient();
    response.setHeader("content-type", "text/javascript");
    response.end(code);
  } catch (error) {
    next(error);
  }
}

export function devServer(
  source: { entry: string },
  detected: () => ReadonlySet<string>,
): Plugin {
  let logger: Logger | null = null;
  let devServer: ViteDevServer | null = null;
  const project = { root: "", cacheDir: "" };
  const hub = new Hub(
    () => ({
      channel: "start",
      entry: source.entry,
      root: project.root,
      driver: path.posix.join("/@fs", DRIVER),
      globals: path.posix.join("/@fs", GLOBALS),
    }),
    () => {
      if (logger == null) throw new Error("the dev server has not started");
      return logger;
    },
    detected,
    () => project,
    async (text) => {
      const environment = devServer?.environments[NATIVE];
      return environment == null ? { text } : mapStack(environment, text);
    },
  );
  return {
    name: "nativium:dev-server",
    config(_, env) {
      if (env.mode === "test") return null;
      return {
        environments: {
          [NATIVE]: {
            dev: {
              createEnvironment: (name, config) =>
                new NativeDevEnvironment(name, config, {
                  hot: true,
                  transport: hub.channel,
                  remoteRunner: { inlineSourceMap: false },
                }),
            },
          },
        },
      };
    },
    configureServer(server) {
      logger = server.config.logger;
      devServer = server;
      project.root = normalizePath(server.config.root);
      project.cacheDir = normalizePath(server.config.cacheDir);
      const http = httpServerOf(server);
      if (http != null) hub.attach(http);
      const origin = (): string =>
        server.resolvedUrls?.local[0] ??
        `http://localhost:${server.config.server.port}/`;
      http?.once("listening", () => {
        hub.inspectors.listen(origin);
      });
      server.middlewares.use((request, response, next) => {
        if (
          !hub.bounceSignIn(request, response) &&
          !hub.inspectors.serve(request, response, origin())
        )
          next();
      });
      mirrorLoopback(server);
      server.middlewares.use(SOURCE_MAP_PATH, (request, response, next) => {
        void serveSourceMap(server, request.url, response, next);
      });
      server.middlewares.use(CLIENT_PATH, (_, response, next) => {
        void serveDevClient(response, next);
      });
    },
  };
}
