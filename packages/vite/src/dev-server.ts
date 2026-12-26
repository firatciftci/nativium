import type { IncomingMessage, ServerResponse } from "node:http";
import type { Logger, Plugin, UserConfig, ViteDevServer } from "vite";
import {
  cached,
  CLIENT_PATH,
  SOURCE_MAP_PATH,
  TARGET,
} from "@nativium/core/internal/build";
import path from "node:path";
import { build, DevEnvironment, normalizePath } from "vite";
import { addressOf, DEVTOOLS_ORIGIN } from "./guard.ts";
import { Hub } from "./hub.ts";
import { mirrorLoopback, whenListening } from "./loopback.ts";
import {
  DRIVER,
  GLOBALS,
  httpServerOf,
  NATIVE,
  serverOrigin,
} from "./plugins.ts";
import { doesNamePrivateFile, judgeOpenedFiles } from "./served-files.ts";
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

const VITE_DENIES = [
  ".env",
  ".env.*",
  "*.{crt,pem,key,p12,pfx,cer,der}",
  ".npmrc",
  ".yarnrc.yml",
  "**/.git/**",
];
const PRIVATE_FILES = "**/.nativium/**";

function originOf(server: ViteDevServer): string {
  return (
    serverOrigin(server) ?? `http://localhost:${server.config.server.port}/`
  );
}

function withoutPrivateFiles({ server }: UserConfig): UserConfig {
  const denied = server?.fs?.deny == null ? VITE_DENIES : [];
  return { server: { fs: { deny: [...denied, PRIVATE_FILES] } } };
}

async function serveSourceMap(
  server: ViteDevServer,
  request: IncomingMessage,
  response: ServerResponse,
  next: () => void,
): Promise<void> {
  const url = addressOf(request)?.searchParams.get("url");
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
  response.setHeader("Access-Control-Allow-Origin", DEVTOOLS_ORIGIN);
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
    () => devServer?.config.server.allowedHosts ?? [],
  );
  const discover = (): void => {
    const server = devServer;
    const http = server == null ? null : httpServerOf(server);
    if (server == null || http == null) return;
    whenListening(http, () => {
      hub.inspectors.listen(() => originOf(server));
    });
  };
  return {
    name: "nativium:dev-server",
    config(config, env) {
      if (env.mode === "test") return withoutPrivateFiles(config);
      return {
        ...withoutPrivateFiles(config),
        environments: {
          [NATIVE]: {
            dev: {
              createEnvironment: (name, config) =>
                new NativeDevEnvironment(name, config, {
                  hot: true,
                  transport: hub.open(discover),
                  remoteRunner: { inlineSourceMap: false },
                }),
            },
          },
        },
      };
    },
    configResolved(config) {
      if (config.command === "serve") judgeOpenedFiles(config);
    },
    configureServer(server) {
      logger = server.config.logger;
      devServer = server;
      project.root = normalizePath(server.config.root);
      project.cacheDir = normalizePath(server.config.cacheDir);
      const http = httpServerOf(server);
      if (http != null) hub.attach(http);
      const origin = (): string => originOf(server);
      server.middlewares.use((request, response, next) => {
        if (doesNamePrivateFile(server, request)) {
          response.statusCode = 403;
          response.end();
        } else if (
          !hub.bounceSignIn(request, response) &&
          !hub.inspectors.serve(request, response, origin())
        )
          next();
      });
      mirrorLoopback(server);
      server.middlewares.use(SOURCE_MAP_PATH, (request, response, next) => {
        void serveSourceMap(server, request, response, next);
      });
      server.middlewares.use(CLIENT_PATH, (_, response, next) => {
        void serveDevClient(response, next);
      });
    },
  };
}
