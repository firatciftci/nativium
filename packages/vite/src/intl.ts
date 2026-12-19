import type { ServerResponse } from "node:http";
import type { Plugin } from "vite";
import {
  INTL_APIS,
  INTL_SCRIPT,
  modulePath,
} from "@nativium/core/internal/build";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { runInNewContext } from "node:vm";
import { build, normalizePath } from "vite";
import type { GapPlatform } from "./intl-gaps.ts";
import { GAP_PLATFORMS, gapPack, numberingSystems } from "./intl-gaps.ts";

export type IntlOptions = false | { locales?: Array<string> };

export const INTL_MODULE = "virtual:nativium/intl";
const RESOLVED = `\0${INTL_MODULE}`;
const RUNTIME = modulePath("intl");
const HOSTED = new Set([
  "NumberFormat",
  "RelativeTimeFormat",
  "ListFormat",
  "DisplayNames",
]);

function appLocales(root: string): Array<string> {
  const settings = path.join(root, "project.inlang", "settings.json");
  if (!existsSync(settings)) return ["en"];
  const { locales } = JSON.parse(readFileSync(settings, "utf8")) as {
    locales?: Array<string>;
  };
  return locales != null && locales.length > 0 ? locales : ["en"];
}

function dataFile(directory: string, locale: string): string | null {
  for (const candidate of [locale, locale.split("-", 1)[0] ?? locale]) {
    const file = path.join(directory, "locale-data", `${candidate}.js`);
    if (existsSync(file)) return file;
  }
  return null;
}

async function standalone(file: string): Promise<string> {
  const output = await build({
    configFile: false,
    logLevel: "silent",
    build: {
      write: false,
      minify: false,
      lib: { entry: file, formats: ["iife"], name: "__nativium_intl" },
      rolldownOptions: { output: { strict: true } },
    },
  });
  const results = Array.isArray(output) ? output : [output];
  for (const result of results)
    if ("output" in result)
      for (const chunk of result.output)
        if (chunk.type === "chunk") return chunk.code;
  throw new Error(`could not bundle ${file}`);
}

function localeFiles(directory: string): Array<[string, string]> {
  const folder = path.join(directory, "locale-data");
  return readdirSync(folder)
    .filter((file) => file.endsWith(".js"))
    .map((file) => [
      file.slice(0, -3),
      readFileSync(path.join(folder, file), "utf8"),
    ]);
}

function grouped(values: Array<[string, string]>): {
  entries: Array<string>;
  locales: Record<string, number>;
} {
  const index = new Map<string, number>();
  const locales: Record<string, number> = {};
  for (const [locale, value] of values) {
    let at = index.get(value);
    if (at == null) {
      at = index.size;
      index.set(value, at);
    }
    locales[locale] = at;
  }
  return { entries: [...index.keys()], locales };
}

type PluralEntry = { compactExponents: unknown; pluralRanges: unknown };

type PluralRules = Record<string, Record<string, string>>;

type PluralCompiler = {
  load: (...data: Array<unknown>) => void;
  rules: { cardinal: PluralRules; ordinal: PluralRules };
  new (
    locale: string,
    options: { cardinals: boolean; ordinals: boolean },
  ): { compile: () => () => string };
};

function categoriesOf(rules: PluralRules, locale: string): Array<string> {
  return Object.keys(rules[locale] ?? { "pluralRule-count-other": "" }).map(
    (key) => key.replace("pluralRule-count-", ""),
  );
}

function pluralTable(directory: string): string {
  const data = new Map<string, PluralEntry>();
  for (const [locale, script] of localeFiles(directory)) {
    runInNewContext(script, {
      Intl: {
        PluralRules: {
          __addLocaleData: (entry: { data: PluralEntry }) => {
            data.set(locale, entry.data);
          },
        },
      },
      globalThis: {},
    });
  }
  const load = createRequire(import.meta.url);
  const { Compiler } = load("make-plural-compiler") as {
    Compiler: PluralCompiler;
  };
  Compiler.load(
    load("cldr-core/supplemental/plurals.json"),
    load("cldr-core/supplemental/ordinals.json"),
  );
  const values: Array<[string, string]> = [];
  for (const locale of Object.keys(Compiler.rules.cardinal)) {
    const fn = new Compiler(locale, {
      cardinals: true,
      ordinals: true,
    }).compile();
    const own = data.get(locale);
    const parent = data.get(
      locale.slice(0, Math.max(0, locale.lastIndexOf("-"))),
    );
    const categories = {
      cardinal: categoriesOf(Compiler.rules.cardinal, locale),
      ordinal: categoriesOf(Compiler.rules.ordinal, locale),
    };
    values.push([
      locale,
      `{ categories: ${JSON.stringify(categories)}, compactExponents: ${JSON.stringify(own?.compactExponents ?? parent?.compactExponents)}, pluralRanges: ${JSON.stringify(own?.pluralRanges ?? parent?.pluralRanges)}, fn: ${fn.toString()} }`,
    ]);
  }
  const { entries, locales } = grouped(values);
  return `{ entries: [${entries.join(",\n")}], locales: ${JSON.stringify(locales)} }`;
}

function dayPeriodTable(directory: string): string {
  const values: Array<[string, string]> = [];
  for (const [locale, script] of localeFiles(directory)) {
    const found = /\\"dayPeriodRules\\":(\[[^\]]*\])/.exec(script)?.[1];
    if (found != null)
      values.push([locale, JSON.parse(`"${found}"`) as string]);
  }
  const { entries, locales } = grouped(values);
  return `{ entries: [${entries.join(",")}], locales: ${JSON.stringify(locales)} }`;
}

const packs = new Map<GapPlatform, ReturnType<typeof gapPack>>();

function packOf(platform: GapPlatform): ReturnType<typeof gapPack> {
  let found = packs.get(platform);
  if (found == null) {
    found = gapPack(platform);
    packs.set(platform, found);
  }
  return found;
}

function gapLocales(): Array<string> {
  const locales = new Set<string>();
  for (const platform of GAP_PLATFORMS)
    for (const locale of packOf(platform).locales) locales.add(locale);
  return [...locales];
}

type Sources = { imports: Array<string>; payload: string };

const cache = new Map<string, Promise<Sources>>();

async function sources(
  requested: Array<string>,
  isHosted: boolean,
): Promise<Sources> {
  const key = JSON.stringify([requested, isHosted]);
  let found = cache.get(key);
  if (found == null) {
    found = collect(requested, isHosted);
    cache.set(key, found);
  }
  return found;
}

const LINKS = "var links_default = ";

function zoneIds(directory: string): Record<string, string> {
  const source = readFileSync(
    path.join(directory, "polyfill-force.js"),
    "utf8",
  );
  const start = source.indexOf(LINKS);
  const end = source.indexOf("};", start);
  const links =
    start === -1 || end === -1
      ? {}
      : (runInNewContext(
          `(${source.slice(start + LINKS.length, end + 1)})`,
        ) as Record<string, string>);
  const ids: Record<string, string> = {};
  const names = new Set([
    ...Object.keys(links),
    ...Object.values(links),
    ...zoneNames(directory),
  ]);
  for (const name of names)
    try {
      const { timeZone } = new Intl.DateTimeFormat("en", {
        timeZone: name,
      }).resolvedOptions();
      if (timeZone !== name) ids[name] = timeZone;
    } catch {}
  return ids;
}

function zoneNames(directory: string): Array<string> {
  const zones: Array<string> = [];
  runInNewContext(readFileSync(path.join(directory, "add-all-tz.js"), "utf8"), {
    Intl: {
      DateTimeFormat: {
        __addTZData: (data: { zones: Array<string> }) => {
          zones.push(...data.zones);
        },
      },
    },
  });
  return zones.map((zone) => zone.split("|", 1)[0] ?? zone);
}

function dataLocalesOf(
  name: string,
  locales: Array<string>,
  isHosted: boolean,
): Array<string> {
  const isDates = name === "DateTimeFormat";
  if (isHosted && (isDates || HOSTED.has(name))) return [];
  return isDates ? ["en"] : locales;
}

async function collect(
  requested: Array<string>,
  isHosted: boolean,
): Promise<Sources> {
  const locales = requested.includes("en") ? requested : [...requested, "en"];
  const require = createRequire(import.meta.url);
  const imports: Array<string> = [
    `import { getCanonicalLocales as canonicalize } from ${JSON.stringify(normalizePath(createRequire(require.resolve("@formatjs/intl-locale/polyfill-force.js")).resolve("@formatjs/intl-getcanonicallocales")))};`,
  ];
  const checks: Array<string> = [];
  for (const [index, spec] of INTL_APIS.entries()) {
    if (spec.scope === "function") {
      checks.push(`${JSON.stringify(spec.name)}: () => true`);
      continue;
    }
    imports.push(
      `import { shouldPolyfill as check${index} } from ${JSON.stringify(normalizePath(require.resolve(`@formatjs/${spec.pkg}/should-polyfill.js`)))};`,
    );
    checks.push(`${JSON.stringify(spec.name)}: () => needs(check${index})`);
  }
  const runs = await Promise.all(
    INTL_APIS.map(async (spec) => {
      const polyfill = require.resolve(
        `@formatjs/${spec.pkg}/polyfill-force.js`,
      );
      const directory = path.dirname(polyfill);
      const scripts = [
        isHosted
          ? `require(${JSON.stringify(normalizePath(polyfill))});`
          : await standalone(polyfill),
      ];
      const isDates = spec.name === "DateTimeFormat";
      const dataLocales = dataLocalesOf(spec.name, locales, isHosted);
      if (spec.hasData)
        for (const locale of dataLocales) {
          const file = dataFile(directory, locale);
          if (file != null) scripts.push(readFileSync(file, "utf8"));
        }
      if (isDates && !isHosted)
        scripts.push(
          readFileSync(path.join(directory, "add-all-tz.js"), "utf8"),
        );
      return `${JSON.stringify(spec.name)}: [${scripts.map((script) => `() => {\n${script}\n}`).join(",\n")}]`;
    }),
  );
  const directoryOf = (pkg: string): string =>
    path.dirname(require.resolve(`@formatjs/${pkg}/polyfill-force.js`));
  const languages = new Set(locales.map((locale) => locale.split("-", 1)[0]));
  const regional = readdirSync(
    path.join(directoryOf("intl-datetimeformat"), "locale-data"),
  )
    .filter((file) => file.endsWith(".js"))
    .map((file) => file.slice(0, -3))
    .filter(
      (locale) =>
        !locales.includes(locale) && languages.has(locale.split("-", 1)[0]),
    );
  const needs = `const locales = ${JSON.stringify(locales)};\nconst needs = (check) => { const isNeeded = (value) => value !== undefined && value !== false; const device = globalThis.__nativium?.languages ?? []; return isNeeded(check()) || [...locales, ...device].some((locale) => { try { return isNeeded(check(locale)); } catch { return true; } }); };`;
  return {
    imports,
    payload: `${needs}\nconst payload = { canonicalize, checks: { ${checks.join(", ")} }, runs: {\n${runs.join(",\n")}\n}, tables: { regional: ${JSON.stringify(regional)}, gaps: ${JSON.stringify(gapLocales())}, numberingSystems: ${JSON.stringify(numberingSystems())}, zones: ${JSON.stringify(zoneNames(directoryOf("intl-datetimeformat")))}, zoneIds: ${JSON.stringify(zoneIds(directoryOf("intl-datetimeformat")))}, zoneList: ${JSON.stringify(Intl.supportedValuesOf("timeZone"))}, plurals: () => (${pluralTable(directoryOf("intl-pluralrules"))}), dayPeriods: () => (${dayPeriodTable(directoryOf("intl-datetimeformat"))}) } };`,
  };
}

const RUNTIME_IMPORT = `import { installIntl } from ${JSON.stringify(RUNTIME)};`;

export async function intlSource(requested: Array<string>): Promise<string> {
  const { imports, payload } = await sources(requested, false);
  return [
    RUNTIME_IMPORT,
    ...imports,
    payload,
    `installIntl(() => payload);`,
  ].join("\n");
}

const LAZY = "\0nativium:intl-lazy";

async function lazyScript(
  requested: Array<string>,
  target: string,
  isHosted: boolean,
): Promise<string> {
  const { imports, payload } = await sources(requested, isHosted);
  const source = [
    ...imports,
    payload,
    `globalThis.__nativiumIntl = payload;`,
  ].join("\n");
  const output = await build({
    configFile: false,
    logLevel: "silent",
    plugins: [
      {
        name: "nativium:intl-lazy",
        resolveId: (id) => (id === LAZY ? id : null),
        load: (id) => (id === LAZY ? source : null),
      },
    ],
    build: {
      write: false,
      target,
      minify: true,
      rolldownOptions: {
        input: LAZY,
        output: { format: "iife", strict: true, codeSplitting: false },
      },
    },
  });
  const results = Array.isArray(output) ? output : [output];
  for (const result of results)
    if ("output" in result)
      for (const chunk of result.output)
        if (chunk.type === "chunk") return chunk.code;
  throw new Error("the Intl polyfills did not build");
}

const STUB_SOURCE = `import { installIntl, scriptPayload } from ${JSON.stringify(RUNTIME)};\ninstallIntl(scriptPayload(location.href));`;

export function intlPolyfills(
  options: IntlOptions = {},
  target = "es2017",
): Plugin {
  let isBuild = false;
  let isLoaded = false;
  let root = "";
  const locales = (): Array<string> => {
    if (options === false) return [];
    return options.locales ?? appLocales(root);
  };
  return {
    name: "nativium:intl",
    configResolved(config) {
      root = config.root;
      isBuild = config.command === "build";
    },
    buildStart() {
      isLoaded = false;
    },
    configureServer(server) {
      if (options === false) return;
      let script: Promise<string> | null = null;
      const send = async (
        response: ServerResponse,
        next: (error: unknown) => void,
      ): Promise<void> => {
        script ??= lazyScript(locales(), target, false);
        try {
          const code = await script;
          response.setHeader("content-type", "text/javascript");
          response.end(code);
        } catch (error) {
          script = null;
          next(error);
        }
      };
      server.middlewares.use(INTL_SCRIPT, (_, response, next) => {
        void send(response, next);
      });
    },
    resolveId(id) {
      return id === INTL_MODULE ? RESOLVED : null;
    },
    async load(id) {
      if (id !== RESOLVED) return null;
      if (options === false) return "";
      isLoaded = true;
      return isBuild ? STUB_SOURCE : intlSource(locales());
    },
    async generateBundle() {
      if (!isBuild || !isLoaded) return;
      this.emitFile({
        type: "asset",
        fileName: INTL_SCRIPT.slice(1),
        source: await lazyScript(locales(), target, true),
      });
      for (const platform of GAP_PLATFORMS)
        this.emitFile({
          type: "asset",
          fileName: `intl/${platform}.gaps`,
          source: packOf(platform).pack,
        });
    },
  };
}
