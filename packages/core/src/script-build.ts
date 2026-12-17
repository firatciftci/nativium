import type { Plugin } from "rolldown";
import { build } from "rolldown";
import { modulePath } from "./modules.ts";
import { transformSpec } from "./native/generate-js.ts";
import { specModule, specOutput } from "./native/spec.ts";

export const TARGET = "es2026";
export const CSS_TARGET = "es2024";

const RELAY = modulePath("web/relay");

export function cached<T>(load: () => Promise<T>): () => Promise<T> {
  let value: Promise<T> | null = null;
  return async () => {
    value ??= load();
    try {
      return await value;
    } catch (error) {
      value = null;
      throw error;
    }
  };
}

const workerSpecs = (isDev: boolean): Plugin => ({
  name: "nativium:worker-specs",
  async transform(code, id) {
    const module = specModule(id, code);
    if (module == null) return null;
    const { spec } = module;
    return {
      code: await specOutput(
        module,
        spec.workers
          ? transformSpec(module.code, spec, "native", isDev)
          : `import { relayModule } from ${JSON.stringify(RELAY)};\nexport default relayModule(${JSON.stringify(spec.name)});\n`,
      ),
      map: null,
    };
  },
});

export async function buildScript(
  input: string,
  release: Array<Plugin> | null = null,
): Promise<{ code: string; map: string | null }> {
  const isRelease = release != null;
  const { output } = await build({
    input,
    write: false,
    platform: "browser",
    logLevel: "silent",
    plugins: [workerSpecs(!isRelease), ...(release ?? [])],
    transform: {
      target: TARGET,
      define: { "process.env.NODE_ENV": '"production"' },
    },
    output: {
      format: "iife",
      strict: true,
      codeSplitting: false,
      keepNames: true,
      minify: isRelease,
      sourcemap: isRelease,
    },
  });
  const chunk = output[0];
  return { code: chunk.code, map: chunk.map?.toString() ?? null };
}

export const workerRuntime = cached(async () => {
  const runtime = await buildScript(modulePath("web/worker-runtime"));
  return runtime.code;
});

export const realmRuntime = cached(async () => {
  const script = await buildScript(modulePath("web/realm-runtime"));
  return script.code;
});
