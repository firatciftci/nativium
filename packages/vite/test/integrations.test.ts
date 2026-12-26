import type { Plugin, UserConfig } from "vite";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import type { Integration } from "#integrations";
import { findIntegrations, firstAddress, pairing } from "#integrations";

function integration(name: string, paired: Array<Array<Plugin>>): Integration {
  return {
    name,
    framework: "Example",
    plugin: 'example() from "example/vite"',
    pairs: "example:setup",
    plugins: [],
    pair: (group) => {
      paired.push(group);
    },
  };
}

async function pair(
  integrations: Array<Integration>,
  plugins: UserConfig["plugins"],
  root?: string,
): Promise<void> {
  const hook = pairing(integrations, process.cwd(), new Set()).config;
  if (hook == null || typeof hook === "function")
    throw new TypeError("no pairing hook");
  await Reflect.apply(hook.handler, {}, [
    { plugins, ...(root != null && { root }) },
    { command: "serve", mode: "development" },
  ]);
}

it("hands an integration the plugins of the entry that holds its framework's plugin", async () => {
  const paired: Array<Array<Plugin>> = [];
  const framework = [{ name: "example:setup" }, { name: "example:compile" }];
  await pair(
    [integration("@nativium/example", paired)],
    [{ name: "other" }, Promise.resolve([framework])],
  );
  expect(paired).toEqual([framework]);
});

it("says what to add when the framework's plugin is missing", async () => {
  await expect(
    pair([integration("@nativium/example", [])], []),
  ).rejects.toThrow(
    '@nativium/example is installed, but the Vite config has no Example plugin; add example() from "example/vite" to plugins, before nativium()',
  );
});

it("leaves an integration alone when an app in another folder doesn't use its framework", async () => {
  const paired: Array<Array<Plugin>> = [];
  await pair([integration("@nativium/example", paired)], [], app("notes"));
  expect(paired).toEqual([]);
});

it("refuses two integrations of the same framework", async () => {
  await expect(
    pair(
      [
        integration("@nativium/example", []),
        integration("@nativium/other", []),
      ],
      [{ name: "example:setup" }],
    ),
  ).rejects.toThrow(
    "@nativium/example and @nativium/other both integrate Example; keep one of them in package.json",
  );
});

function app(name: string): string {
  return fileURLToPath(new URL(`../../../apps/${name}`, import.meta.url));
}

it("finds the integrations an app depends on", async () => {
  const found = await findIntegrations(app("kit"));
  expect(found.map(({ name }) => name)).toEqual([
    "@nativium/svelte",
    "@nativium/sveltekit",
  ]);
  expect(await findIntegrations(app("notes"))).toEqual([]);
});

it.for([
  ["/", "/"],
  ["", "/"],
  ["./", "/"],
  ["/shop", "/shop/"],
  ["/shop/", "/shop/"],
  ["https://cdn.example.com/shop/", "/"],
  ["//cdn.example.com/shop/", "/"],
])("opens an app whose base is %j at %j", ([base = "", address]) => {
  expect(firstAddress(base)).toBe(address);
});
