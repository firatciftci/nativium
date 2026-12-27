export const RUNTIME_PATH = "/__nativium/worker-runtime.js";
export const REALM_PATH = "/__nativium/realm-runtime.js";
export const CALLERS_PATH = "/__nativium/callers.js";
export const CODE_IDS = "nativium.code";
export const REALM_HANDOFF = Symbol.for("nativium.realm");
export const IMPORT_FUNCTION = "$snimp";

export function withImports(
  source: string,
  imports: Array<number>,
  url: string,
): string {
  const load = `${IMPORT_FUNCTION}(${JSON.stringify(url)})`;
  let code = source;
  for (const index of imports)
    code = `${code.slice(0, index)}${load}${code.slice(index + 6)}`;
  return code;
}
