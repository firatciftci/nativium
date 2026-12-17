import type { Plugin } from "vite";
import { build } from "vite";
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

export async function buildScript(
  input: string,
  release: Array<Plugin> | null = null,
): Promise<{ code: string; map: string | null }> {
  const output = await build({
    configFile: false,
    logLevel: "silent",
    plugins: [
      {
        name: "nativium:worker-specs",
        enforce: "pre",
        async transform(code, id) {
          const module = specModule(id, code);
          if (module == null) return null;
          const { spec } = module;
          return {
            code: await specOutput(
              module,
              spec.workers
                ? transformSpec(module.code, spec, "native", release == null)
                : `import { relayModule } from ${JSON.stringify(RELAY)};\nexport default relayModule(${JSON.stringify(spec.name)});\n`,
            ),
            map: null,
          };
        },
      },
      ...(release ?? []),
    ],
    build: {
      write: false,
      target: TARGET,
      minify: release != null,
      sourcemap: release != null,
      rolldownOptions: {
        input,
        output: {
          format: "iife",
          strict: true,
          codeSplitting: false,
          keepNames: true,
        },
      },
    },
  });
  const result = Array.isArray(output) ? output[0] : output;
  const chunk = result != null && "output" in result ? result.output[0] : null;
  if (chunk == null) throw new Error(`${input} did not build`);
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
