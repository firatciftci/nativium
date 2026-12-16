import type { Plugin, UserConfig } from "vite";
import { nativium } from "@nativium/vite";
import { sveltekit } from "@sveltejs/kit/vite";
import { fileURLToPath } from "node:url";
import { createBuilder, createServer } from "vite";
import { expect, it } from "vitest";
import { templateOf } from "#template";

async function paired(isOneArray = false): Promise<Array<Plugin>> {
  const kit = (await sveltekit()) as Array<Plugin>;
  const own = await nativium();
  const plugins = [...kit, ...own];
  const hook = plugins.find(
    (plugin) => plugin.name === "nativium:integrations",
  )?.config;
  if (hook == null || typeof hook === "function")
    throw new TypeError("no pairing hook");
  await Reflect.apply(hook.handler, {}, [
    { plugins: isOneArray ? [plugins] : [kit, own] },
    { command: "build", mode: "production" },
  ]);
  return plugins;
}

it("keeps the Kit entry rewrites out of the web client environment", async () => {
  const cwd = process.cwd();
  process.chdir(fileURLToPath(new URL("../../../apps/kit", import.meta.url)));
  try {
    const plugins = await paired();
    const entry = plugins.find(
      (plugin) => plugin.name === "nativium:kit-entry",
    );
    const applies = async (name: string): Promise<unknown> =>
      entry?.applyToEnvironment?.({
        name,
        config: { mode: "development" },
      } as Parameters<NonNullable<Plugin["applyToEnvironment"]>>[0]);
    expect(await applies("client")).toBe(false);
    expect(await applies("native")).toBe(true);
  } finally {
    process.chdir(cwd);
  }
}, 30_000);

it("keeps the Kit entry in the native environment when sveltekit() and nativium() share one array", async () => {
  const cwd = process.cwd();
  process.chdir(fileURLToPath(new URL("../../../apps/kit", import.meta.url)));
  try {
    const plugins = await paired(true);
    const entry = plugins.find(
      (plugin) => plugin.name === "nativium:kit-entry",
    );
    expect(
      await entry?.applyToEnvironment?.({
        name: "native",
        config: { mode: "development" },
      } as Parameters<NonNullable<Plugin["applyToEnvironment"]>>[0]),
    ).toBe(true);
  } finally {
    process.chdir(cwd);
  }
}, 30_000);

it("stubs Node built-ins in a Kit app's native build, as the web client build does", async () => {
  const cwd = process.cwd();
  const root = fileURLToPath(new URL("../../../apps/kit", import.meta.url));
  process.chdir(root);
  try {
    const plugins = await paired();
    const native = plugins.find((plugin) => plugin.name === "nativium:native");
    const kit = plugins.find((plugin) => plugin.name === "nativium:kit");
    const apply = async (plugin: Plugin | undefined, config: UserConfig) => {
      const hook = plugin?.config;
      if (typeof hook !== "function") throw new TypeError("no config hook");
      return (await Reflect.apply(hook, {}, [
        config,
        { command: "build", mode: "production" },
      ])) as UserConfig | null;
    };
    const config = await apply(native, {
      root,
      ...(await apply(kit, { root })),
    });
    const environment = config?.environments?.native;
    const entry = "\0builtin-entry";
    const builder = await createBuilder({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: [
        {
          name: "builtin-entry",
          resolveId: (id) => (id === "builtin-entry" ? entry : null),
          load: (id) =>
            id === entry
              ? 'import { lookup } from "node:dns/promises";\nexport const kind = typeof lookup;'
              : null,
        },
      ],
      environments: {
        native: {
          ...(environment?.consumer != null && {
            consumer: environment.consumer,
          }),
          ...(environment?.resolve != null && { resolve: environment.resolve }),
          build: { write: false, rolldownOptions: { input: "builtin-entry" } },
        },
      },
    });
    const target = builder.environments.native;
    if (target == null) throw new Error("no native environment");
    const output = JSON.stringify(await builder.build(target));
    expect(output).toContain('"__vite-browser-external:node:dns/promises"');
  } finally {
    process.chdir(cwd);
  }
}, 60_000);

it("reads the document attributes and the mount target from the app template", () => {
  expect(
    templateOf(`<!doctype html>
<html lang="en" class='dark'>
  <head>
    <meta charset="utf-8" />
    <link rel="icon" href="%sveltekit.assets%/favicon.png" />
    %sveltekit.head%
  </head>
  <body data-sveltekit-preload-data="hover" hidden>
    <div class="banner"></div>
    <div id="app" style="display: contents">%sveltekit.body%</div>
  </body>
</html>`),
  ).toEqual({
    html: { lang: "en", class: "dark" },
    body: { "data-sveltekit-preload-data": "hover", hidden: "" },
    target: {
      tag: "div",
      attributes: { id: "app", style: "display: contents" },
    },
  });
  expect(
    templateOf(
      '<html><body nonce="%sveltekit.nonce%">%sveltekit.body%</body></html>',
    ),
  ).toEqual({ html: {}, body: {}, target: null });
});

it("scans the routes for the native environment's dependencies, as SvelteKit does for the web client", async () => {
  const cwd = process.cwd();
  const root = fileURLToPath(new URL("../../../apps/kit", import.meta.url));
  process.chdir(root);
  try {
    const server = await createServer({
      root,
      configFile: false,
      logLevel: "silent",
      server: { port: 0, ws: false },
      plugins: [...(await sveltekit()), ...(await nativium())],
    });
    const { entries } = server.environments.native?.config.optimizeDeps ?? {};
    await server.close();
    expect(entries).toEqual(
      expect.arrayContaining([
        "src/routes/**/+*.{svelte,js,ts}",
        "!src/routes/**/+*server.*",
      ]),
    );
  } finally {
    process.chdir(cwd);
  }
});
