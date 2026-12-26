import type {
  Build,
  DevServer,
  Integration,
  NativeApi,
  Origin,
} from "@nativium/vite/integration";
import type * as AstroApi from "astro";
import type { Plugin, PluginOption, UserConfig } from "vite";
import {
  NATIVE,
  nativeApi,
  nativeAsClient,
  scoped,
} from "@nativium/vite/integration";
import MagicString from "magic-string";
import { once } from "node:events";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

type Captured = { root: string; outDir: string; api: NativeApi };

const ENTRY = "virtual:nativium/astro-entry";
const DIRECTIVES = ["load", "idle", "visible", "media", "only"];
const ISLANDS = fileURLToPath(
  new URL(`islands${path.extname(import.meta.filename)}`, import.meta.url),
);
const CLIENT_GUARDS = [
  "astro:vite-plugin-env",
  "astro-env-plugin",
  "astro-manifest-plugin",
  "astro-content-virtual-mod-plugin",
  "astro:actions",
];
const chunks = new Map<string, string>();

function astroRequire(root: string): NodeJS.Require {
  const app = createRequire(path.join(root, "package.json"));
  return createRequire(app.resolve("astro/package.json"));
}

async function loadAstro(root: string): Promise<typeof AstroApi> {
  return (await import(
    pathToFileURL(astroRequire(root).resolve("astro")).href
  )) as typeof AstroApi;
}

function flatten(option: PluginOption): Array<Plugin> {
  if (Array.isArray(option)) return option.flatMap((item) => flatten(item));
  return option == null || option === false || option instanceof Promise
    ? []
    : [option];
}

function guardNative({ plugins }: UserConfig): void {
  const found = flatten(plugins);
  for (const name of CLIENT_GUARDS) {
    const guard = found.find((plugin) => plugin.name === name);
    if (guard == null)
      throw new Error(
        `the installed Astro has no plugin named ${name}, which keeps private variables and server code out of the app; install a version of Astro that @nativium/astro supports`,
      );
    nativeAsClient(guard);
  }
}

function settings(): Plugin {
  return {
    name: "nativium:astro",
    enforce: "pre",
    config(config, { mode }) {
      guardNative(config);
      if (mode === "test") return null;
      return {
        environments: {
          [NATIVE]: {
            build: { rolldownOptions: { input: ENTRY } },
            optimizeDeps: { exclude: ["@nativium/astro"] },
          },
        },
      };
    },
  };
}

function clientChunks(): Plugin {
  let base = "/";
  return {
    name: "nativium:astro-chunks",
    applyToEnvironment: (environment) => environment.name === "client",
    configResolved(config) {
      base = config.base;
    },
    buildStart() {
      chunks.clear();
    },
    generateBundle(_, bundle) {
      for (const chunk of Object.values(bundle))
        if (
          chunk.type === "chunk" &&
          chunk.isEntry &&
          chunk.facadeModuleId != null &&
          !chunk.facadeModuleId.startsWith("\0")
        )
          chunks.set(`${base}${chunk.fileName}`, chunk.facadeModuleId);
    },
  };
}

function entryPlugin(): Plugin {
  const state = { isBuild: false, root: "" };
  const island = (): string =>
    astroRequire(state.root).resolve(
      "@astrojs/runtime/_internal/server/astro-island.js",
    );
  return {
    name: "nativium:astro-entry",
    configResolved(config) {
      state.isBuild = config.command === "build";
      state.root = config.root;
    },
    resolveId: (id) => (id === ENTRY ? `\0${id}` : null),
    load(id) {
      if (id !== `\0${ENTRY}`) return null;
      const runtime = (file: string): string =>
        JSON.stringify(
          astroRequire(state.root).resolve(
            `@astrojs/runtime/_internal/${file}`,
          ),
        );
      const table = [...chunks].map(
        ([url, file]) =>
          `${JSON.stringify(url)}: () => import(${JSON.stringify(file)})`,
      );
      return [
        `import ${JSON.stringify(island())};`,
        `import island from ${runtime(`server/astro-island.prebuilt${state.isBuild ? "" : "-dev"}.js`)};`,
        ...DIRECTIVES.flatMap((name) => [
          `import ${name} from ${runtime(`client/${name}.js`)};`,
          `import ${name}Script from ${runtime(`client/${name}.prebuilt.js`)};`,
        ]),
        'import { start } from "@nativium/astro/start";',
        `start({ ${table.join(", ")} }, { ${DIRECTIVES.join(", ")} }, [island, ${DIRECTIVES.map((name) => `${name}Script`).join(", ")}], ${state.isBuild ? "null" : "(url) => import(/* @vite-ignore */ url)"});`,
      ].join("\n");
    },
    transform(code, id) {
      if (id.split("?", 1)[0] !== island()) return null;
      const out = new MagicString(code).prepend(
        `import { loadIsland as __nativiumLoad } from ${JSON.stringify(ISLANDS)};\n`,
      );
      for (const { index } of code.matchAll(/\bimport\(/g))
        out.overwrite(index, index + 6, "__nativiumLoad");
      return { code: out.toString(), map: out.generateMap({ hires: true }) };
    },
  };
}

function capture(state: { value: Captured | null }): Plugin {
  return {
    name: "nativium:astro-capture",
    configResolved(config) {
      const api = nativeApi(config.plugins);
      const native = config.environments[NATIVE];
      if (api == null || native == null) return;
      state.value = {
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
      "nativium() from @nativium/astro isn't in the integrations of astro.config.mjs, so Astro started Vite without Nativium; add it there",
    );
  return value;
}

async function dev(
  root: string,
  { port = 4321, host }: { port: number | undefined; host?: string },
): Promise<DevServer> {
  const astro = await loadAstro(root);
  const state: { value: Captured | null } = { value: null };
  const server = await astro.dev({
    root,
    logLevel: "warn",
    devToolbar: { enabled: false },
    server: { port, ...(host != null && { host }) },
    vite: { plugins: [capture(state)] },
  });
  const { api } = captured(state.value);
  return {
    origin: `http://localhost:${server.address.port}/`,
    api,
    close: async () => server.stop(),
  };
}

async function build(
  root: string,
  { outDir, mode }: { outDir: string | undefined; mode: string | undefined },
): Promise<Build> {
  const astro = await loadAstro(root);
  const state: { value: Captured | null } = { value: null };
  await astro.build({
    root,
    ...(mode != null && { mode }),
    logLevel: "warn",
    vite: {
      plugins: [
        capture(state),
        ...(outDir == null
          ? []
          : [
              {
                name: "nativium:astro-out-dir",
                enforce: "post",
                config: () => ({
                  environments: {
                    [NATIVE]: {
                      build: { outDir: path.join(outDir, "native") },
                    },
                  },
                }),
              } satisfies Plugin,
            ]),
      ],
    },
  });
  const { root: base, outDir: out, api } = captured(state.value);
  return { root: base, outDir: out, hooks: api.config.hooks };
}

async function freePort(): Promise<number> {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const address = probe.address();
  probe.close();
  await once(probe, "close");
  if (address == null || typeof address === "string")
    throw new Error("no free port for Astro's preview server");
  return address.port;
}

async function serve({ root }: { root: string }): Promise<Origin> {
  const astro = await loadAstro(root);
  const port = await freePort();
  const server = await astro.preview({
    root,
    logLevel: "error",
    server: { port, host: "127.0.0.1" },
  });
  return { url: `http://127.0.0.1:${port}`, close: async () => server.stop() };
}

export function integration(): Array<Integration> {
  return [
    {
      name: "@nativium/astro",
      framework: "Astro",
      plugin:
        'nativium() from "@nativium/astro" in the integrations of astro.config.mjs',
      pairs: "astro:scripts",
      plugins: [settings(), clientChunks(), ...scoped([entryPlugin()], NATIVE)],
      pair: () => {},
      runner: { dev, build },
      prerender: serve,
      base: ({ define }) =>
        JSON.parse(
          String(define?.["import.meta.env.BASE_URL"] ?? '"/"'),
        ) as string,
    },
  ];
}
