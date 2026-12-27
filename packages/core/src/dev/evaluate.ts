import { generatedCode } from "#dom/csp";
import { nativeHost } from "#renderer";

const compile = Reflect.get(globalThis, "eval") as (source: string) => unknown;

export function evaluate(source: string): unknown {
  const native = nativeHost();
  const restore = (): void => {
    native?.setCodeGenerationCallback?.(generatedCode);
  };
  native?.setCodeGenerationCallback?.(() => {
    restore();
  });
  try {
    return compile(source);
  } finally {
    restore();
  }
}
