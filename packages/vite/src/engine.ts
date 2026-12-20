import type { DevEnvironment } from "vite";
import { ENGINE_GLOBAL } from "@nativium/core/internal/build";
import MagicString, { Bundle } from "magic-string";
import { createServer } from "vite";
import { keyed } from "./hub.ts";
import { nativium } from "./index.ts";
import { ENGINE_MODULES, NATIVE } from "./plugins.ts";

const PARAMETERS = [
  "__vite_ssr_exports__",
  "__vite_ssr_import_meta__",
  "__vite_ssr_import__",
  "__vite_ssr_dynamic_import__",
  "__vite_ssr_exportAll__",
  "__vite_ssr_exportName__",
  "__rolldown_runtime__",
].join(", ");
const STATIC_IMPORT = /__vite_ssr_import__\("([^"]+)"/g;
const ANY_IMPORT = /__vite_ssr_(?:dynamic_)?import__\("([^"]+)"/g;

type Module = { key: string; id: string; code: string; imports: Array<string> };

function urlsOf(code: string, pattern: RegExp): Array<string> {
  return Array.from(code.matchAll(pattern), (match) => match[1] ?? "").filter(
    (url) => url.startsWith("/"),
  );
}

async function walk(environment: DevEnvironment): Promise<Array<Module>> {
  const modules: Array<Module> = [];
  const seen = new Set<string>();
  const queue = [...ENGINE_MODULES];
  for (let url = queue.shift(); url != null; url = queue.shift()) {
    if (seen.has(url)) continue;
    seen.add(url);
    const result = await environment.fetchModule(url);
    if (!("code" in result)) continue;
    queue.push(...urlsOf(result.code, ANY_IMPORT));
    if (result.id.startsWith(`${environment.config.cacheDir}/`)) continue;
    const { key, code } = keyed(result.id, result.code, {
      root: environment.config.root,
      cacheDir: environment.config.cacheDir,
    });
    modules.push({
      key,
      id: result.id,
      code,
      imports: urlsOf(code, STATIC_IMPORT),
    });
  }
  return modules;
}

export async function engineTable(
  root: string,
): Promise<{
  code: string;
  map: string;
  maps: Map<string, string>;
  modules: Array<{ key: string; id: string }>;
}> {
  const server = await createServer({
    root,
    configFile: false,
    mode: "development",
    logLevel: "error",
    plugins: [nativium()],
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  });
  try {
    const environment = server.environments[NATIVE];
    if (environment == null) throw new Error("the native environment is gone");
    const modules = await walk(environment);
    const bundle = new Bundle({ separator: "" });
    bundle.prepend(`globalThis.${ENGINE_GLOBAL} = {\n`);
    const maps = new Map<string, string>();
    for (const { key, id, code, imports } of modules) {
      const map =
        environment.moduleGraph.getModuleById(id)?.transformResult?.map;
      if (map != null && "sources" in map) maps.set(id, JSON.stringify(map));
      bundle.addSource({
        filename: id,
        content: new MagicString(code)
          .prepend(
            `${JSON.stringify(key)}: [async function anonymous(${PARAMETERS}) {"use strict";\n`,
          )
          .append(`\n}, ${JSON.stringify(imports)}],\n`),
      });
    }
    bundle.append("};\n");
    return {
      code: bundle.toString(),
      map: bundle.generateMap({ hires: "boundary" }).toString(),
      maps,
      modules: modules.map(({ key, id }) => ({ key, id })),
    };
  } finally {
    await server.close();
  }
}
