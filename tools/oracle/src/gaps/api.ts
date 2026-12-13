import type { Definition, Member } from "webidl2";
import { HeadlessHost } from "@nativium/core/internal/dev";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import process from "node:process";
import { createBuilder } from "vite";
import { parse } from "webidl2";
import type { ChromiumSide, Item } from "./shared.ts";
import { load, oracle } from "./shared.ts";

type Kind = "interface" | "namespace" | "global" | "alias";
type Target = [string, Kind, Array<[string, boolean]>, string?];
export type ApiPlan = {
  probe: string;
  window: Array<Target>;
  worker: Array<Target>;
};
type ApiResult = {
  window: Array<Array<boolean>>;
  worker: Array<Array<boolean>>;
};
type ExtAttrs = Definition["extAttrs"];
type Scope = "window" | "worker";
type Gathered = {
  kind: Kind;
  attrs: ExtAttrs;
  members: Array<{
    names: Array<string>;
    isStatic: boolean;
    attrs: ExtAttrs;
    owner: ExtAttrs;
  }>;
};
type Probe = (targets: Array<Target>) => Array<Array<boolean>>;

const SCOPES: Record<Scope, Set<string>> = {
  window: new Set(["Window", "*"]),
  worker: new Set(["Worker", "DedicatedWorker", "*"]),
};
const GLOBALS: Record<Scope, string> = {
  window: "Window",
  worker: "DedicatedWorkerGlobalScope",
};
const ITERABLE = ["entries", "forEach", "keys", "values"];
const LIKE = new Map<string, [Array<string>, Array<string>]>([
  [
    "maplike",
    [
      [...ITERABLE, "get", "has", "size"],
      ["clear", "delete", "set"],
    ],
  ],
  [
    "setlike",
    [
      [...ITERABLE, "has", "size"],
      ["add", "clear", "delete"],
    ],
  ],
]);
const NAMED = new Set(["operation", "attribute", "const"]);
const INTERFACES = new Set(["interface", "namespace", "callback interface"]);
const ENGINE_ONLY = new Set(["WebAssembly"]);
const APP = {
  "main.ts":
    'import { mount } from "svelte";\nimport App from "./App.svelte";\n\nmount(App, { target: document.body });\n',
  "App.svelte": "<p>gaps</p>\n",
  "vite.config.ts":
    'import { svelte } from "@sveltejs/vite-plugin-svelte";\nimport { nativium } from "@nativium/vite";\n\nexport default { plugins: [svelte(), nativium({ entry: "/main.ts" })] };\n',
};
const cache: { definitions?: Array<Definition> } = {};

function byName(left: string, right: string): number {
  return left < right ? -1 : Number(left > right);
}

function attribute(attrs: ExtAttrs, name: string): Array<string> | null {
  const found = attrs?.find((attr) => attr.name === name);
  if (found == null) return null;
  const { rhs } = found;
  if (rhs == null) return [];
  if (rhs.type === "*") return ["*"];
  const { value } = rhs;
  if (Array.isArray(value))
    return value.map((entry: { value: string }) => entry.value);
  return [String(value)];
}

function exposedIn(attrs: ExtAttrs, scope: Scope): boolean | null {
  const exposed = attribute(attrs, "Exposed");
  if (exposed == null) return null;
  return exposed.some((name) => SCOPES[scope].has(name));
}

function memberNames(member: Member & { readonly?: boolean }): Array<string> {
  if (NAMED.has(member.type))
    return member.name == null || member.name === "" ? [] : [member.name];
  if (member.type === "iterable") return ITERABLE;
  const like = LIKE.get(member.type);
  if (like == null) return [];
  return member.readonly === true ? like[0] : [...like[0], ...like[1]];
}

function definitions(): Array<Definition> {
  const folder = path.join(oracle, "node_modules", "@webref", "idl");
  cache.definitions ??= readdirSync(folder)
    .filter((file) => file.endsWith(".idl"))
    .toSorted(byName)
    .flatMap((file) => parse(readFileSync(path.join(folder, file), "utf8")));
  return cache.definitions;
}

function memberList(definition: Definition): Gathered["members"] {
  return (definition.members ?? []).map((member) => ({
    names: memberNames(member),
    isStatic: member.special === "static",
    attrs: member.extAttrs,
    owner: definition.extAttrs,
  }));
}

function isProbed(definition: Definition): boolean {
  if (
    !INTERFACES.has(definition.type) ||
    attribute(definition.extAttrs, "LegacyNoInterfaceObject") != null
  )
    return false;
  return (
    definition.type !== "callback interface" ||
    (definition.members ?? []).some((member) => member.type === "const")
  );
}

function gather(): Map<string, Gathered> {
  const all = definitions();
  const mixins = new Map<string, Array<Definition>>();
  const found = new Map<string, Gathered>();
  for (const definition of all) {
    if (definition.type === "interface mixin")
      mixins.set(definition.name, [
        ...(mixins.get(definition.name) ?? []),
        definition,
      ]);
    if (!isProbed(definition)) continue;
    const entry: Gathered = found.get(definition.name) ?? {
      kind: definition.type === "namespace" ? "namespace" : "interface",
      attrs: undefined,
      members: [],
    };
    if (definition.partial !== true) entry.attrs = definition.extAttrs;
    entry.members.push(...memberList(definition));
    found.set(definition.name, entry);
  }
  for (const definition of all) {
    if (definition.type !== "includes") continue;
    const included = mixins.get(definition.includes ?? "") ?? [];
    for (const mixin of included)
      found.get(definition.target ?? "")?.members.push(...memberList(mixin));
  }
  return found;
}

function targetsIn(scope: Scope, name: string, entry: Gathered): Array<Target> {
  const members = new Map<string, boolean>();
  for (const member of entry.members) {
    const exposed =
      exposedIn(member.attrs, scope) ?? exposedIn(member.owner, scope);
    if (exposed === false) continue;
    for (const memberName of member.names)
      members.set(memberName, member.isStatic || entry.kind === "namespace");
  }
  const namespace = attribute(entry.attrs, "LegacyNamespace")?.[0];
  const target: Target = [
    namespace == null ? name : `${namespace}.${name}`,
    name === GLOBALS[scope] ? "global" : entry.kind,
    [...members].toSorted(([left], [right]) => byName(left, right)),
  ];
  if (scope === "worker") return [target];
  const aliases = [
    ...(attribute(entry.attrs, "LegacyWindowAlias") ?? []),
    ...(attribute(entry.attrs, "LegacyFactoryFunction") ?? []),
  ];
  return [
    target,
    ...aliases.map((alias): Target => [alias, "alias", [], name]),
  ];
}

function readPath(name: string): unknown {
  let value: unknown = globalThis;
  for (const part of name.split(".")) {
    if (value == null || !Reflect.has(new Object(value), part))
      return undefined;
    value = Reflect.get(new Object(value), part);
  }
  return value;
}

function instanceOf(name: string): unknown {
  try {
    if (name === "Document") return document;
    if (name === "Event") return new Event("probe");
    if (name === "Location") return location;
  } catch {}
  return null;
}

function probeTarget([name, kind, members]: Target): Array<boolean> {
  const object = readPath(name);
  const isObject = typeof object === "object" && object != null;
  const isExists =
    kind === "namespace" ? isObject : isObject || typeof object === "function";
  const prototype: unknown =
    typeof object === "function"
      ? (object as { prototype?: unknown }).prototype
      : null;
  const instance = instanceOf(name);
  return [
    isExists,
    ...members.map(([member, isStatic]) => {
      if (kind === "global") return Reflect.has(globalThis, member);
      if (isStatic || kind === "namespace")
        return object != null && Reflect.has(new Object(object), member);
      return [prototype, instance].some(
        (holder) => holder != null && Reflect.has(new Object(holder), member),
      );
    }),
  ];
}

export function apiPlan(): ApiPlan {
  const found = [...gather()].toSorted(([left], [right]) =>
    byName(left, right),
  );
  const probe = `(targets) => {\n${readPath.toString()}\n${instanceOf.toString()}\n${probeTarget.toString()}\nreturn targets.map((target) => { try { return probeTarget(target); } catch { return [false]; } });\n}`;
  const plan: ApiPlan = { probe, window: [], worker: [] };
  for (const scope of ["window", "worker"] as const)
    for (const [name, entry] of found)
      if (exposedIn(entry.attrs, scope) === true)
        plan[scope].push(...targetsIn(scope, name, entry));
  return plan;
}

export async function apiChromium(plan: ApiPlan): Promise<ApiResult> {
  const type = { type: "text/javascript" };
  const module = (await import(
    URL.createObjectURL(new Blob([`export default ${plan.probe};`], type))
  )) as { default: Probe };
  const worker = new Worker(
    URL.createObjectURL(
      new Blob(
        [`self.postMessage((${plan.probe})(${JSON.stringify(plan.worker)}));`],
        type,
      ),
    ),
  );
  const inWorker = await new Promise<Array<Array<boolean>>>(
    (resolve, reject) => {
      worker.addEventListener("message", (event) => {
        resolve(event.data as Array<Array<boolean>>);
      });
      worker.addEventListener("error", (event) => {
        reject(new Error(event.message));
      });
    },
  );
  worker.terminate();
  return { window: module.default(plan.window), worker: inWorker };
}

function bcdPath(
  scope: Scope,
  [name, kind, , original]: Target,
  member: string | null,
  isStatic: boolean,
): string | undefined {
  const { api } = load<{
    api: Record<string, Record<string, unknown> | undefined>;
  }>("@mdn/browser-compat-data");
  if (kind === "alias")
    return api[original ?? ""]?.[name] == null
      ? undefined
      : `api.${original}.${name}`;
  const base = name.split(".").at(-1) ?? name;
  const entry = api[base];
  if (member == null && scope === "worker")
    return entry?.worker_support == null
      ? undefined
      : `api.${base}.worker_support`;
  if (member == null) return entry == null ? undefined : `api.${base}`;
  const key = isStatic ? `${member}_static` : member;
  if (entry?.[key] != null) return `api.${base}.${key}`;
  if (entry?.[member] != null) return `api.${base}.${member}`;
  if (kind === "global" && api[member] != null) return `api.${member}`;
  return undefined;
}

function itemsOf(scope: Scope, target: Target): Array<Item> {
  const [name, kind, members, original] = target;
  const prefix = scope === "window" ? "" : "worker-";
  const parent = `${prefix}interface:${name}`;
  const bcd = bcdPath(scope, target, null, false);
  return [
    {
      id: parent,
      ...(kind === "alias" && { parent: `${prefix}interface:${original}` }),
      ...(bcd != null && { bcd }),
      group: scope,
    },
    ...members.map(([member, isStatic]): Item => {
      const memberBcd = bcdPath(scope, target, member, isStatic);
      return {
        id: `${prefix}${isStatic ? "static" : "member"}:${name}.${member}`,
        ...(kind !== "global" && { parent }),
        ...(memberBcd != null && { bcd: memberBcd }),
        group: scope,
      };
    }),
  ];
}

export function apiSide(plan: ApiPlan, result: ApiResult): ChromiumSide {
  const side: ChromiumSide = { items: [], chromium: [] };
  for (const scope of ["window", "worker"] as const) {
    const targets = plan[scope];
    for (const [index, target] of targets.entries()) {
      const shipped = result[scope][index] ?? [];
      const items = itemsOf(scope, target);
      for (const [position, item] of items.entries()) {
        side.items.push(item);
        side.chromium.push(shipped[position] ?? false);
      }
    }
  }
  return side;
}

async function settled<T>(read: () => T | null | undefined): Promise<T> {
  for (const deadline = Date.now() + 20_000; Date.now() < deadline;) {
    const value = read();
    if (value != null) return value;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("the headless app's worker did not answer");
}

async function buildApp(root: string): Promise<void> {
  mkdirSync(root, { recursive: true });
  for (const [file, text] of Object.entries(APP))
    writeFileSync(path.join(root, file), text);
  const builder = await createBuilder({
    root,
    configFile: path.join(root, "vite.config.ts"),
    mode: "production",
    logLevel: "error",
  });
  const { native } = builder.environments;
  if (native == null) throw new Error("the probe app has no native build");
  await builder.build(native);
}

async function headlessResult(plan: ApiPlan): Promise<ApiResult> {
  const root = path.join(oracle, "node_modules", `.web-gaps-${process.pid}`);
  const host = new HeadlessHost("https://app.test/", {
    script: path.join(root, "dist", "native", "main.js"),
  });
  try {
    await buildApp(root);
    await host.start();
    const window = host.evaluate(
      `(${plan.probe})(${JSON.stringify(plan.window)})`,
    ) as Array<Array<boolean>>;
    const source = `self.postMessage((${plan.probe})(${JSON.stringify(plan.worker)}));`;
    host.evaluate(`{
      globalThis.__webGaps = null;
      const worker = new Worker(URL.createObjectURL(new Blob([${JSON.stringify(source)}], { type: "text/javascript" })));
      worker.onmessage = (event) => { globalThis.__webGaps = event.data; worker.terminate(); };
    }`);
    const worker = await settled(
      () =>
        host.evaluate("globalThis.__webGaps") as Array<Array<boolean>> | null,
    );
    return { window, worker };
  } finally {
    host.close();
    rmSync(root, { recursive: true, force: true });
  }
}

export async function apiCore(
  items: Array<Item>,
): Promise<Record<string, boolean | null>> {
  const plan = apiPlan();
  const side = apiSide(plan, await headlessResult(plan));
  const wanted = new Set(items.map((item) => item.id));
  const out: Record<string, boolean | null> = {};
  for (const [index, item] of side.items.entries()) {
    if (!wanted.has(item.id)) continue;
    const root = item.id.replace(/^[\w-]+:/, "").split(".", 1)[0] ?? "";
    out[item.id] = ENGINE_ONLY.has(root)
      ? null
      : (side.chromium[index] ?? false);
  }
  return out;
}
