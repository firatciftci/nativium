import { expect, it, vi } from "vitest";
import { installPolicies } from "#dom/csp";
import { document, nativeHost } from "#renderer";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

type Generate = (
  global: object,
  source: string,
  original: string,
) => string | { error: string } | undefined;

it("runs the driver's and the inspector's code beside a policy that refuses the page's own eval, as Chrome's debugger does", async () => {
  const app = launch(Counter);
  const host = nativeHost();
  if (host == null) throw new Error("the headless host is not connected");
  const compile = Reflect.get(globalThis, "eval") as (
    source: string,
  ) => unknown;
  const callback: { current: Generate } = { current: () => {} };
  const checked = (source: string): unknown => {
    const answer = callback.current(globalThis, source, source);
    if (typeof answer === "object") throw new EvalError(answer.error);
    return compile(answer ?? source);
  };
  try {
    Reflect.set(host, "setCodeGenerationCallback", (next: Generate) => {
      callback.current = next;
    });
    vi.stubGlobal("__nativium", host);
    vi.stubGlobal("eval", checked);
    installPolicies();
    const { drive } = await import("#dev/driver");
    const { Objects } = await import("#dev/inspector/objects");
    const { Runtime } = await import("#dev/inspector/runtime");
    const meta = document.createElement("meta");
    meta.setAttribute("http-equiv", "Content-Security-Policy");
    meta.setAttribute("content", "script-src 'self'");
    document.head?.append(meta);

    const refusal = /violates the following Content Security Policy directive/;
    expect(() => checked("1 + 1")).toThrow(refusal);
    expect(
      await drive("eval", ['document.querySelector("h1").textContent']),
    ).toBe("Counter");
    await expect(drive("eval", ['eval("1 + 1")'])).rejects.toThrow(refusal);
    await expect(drive("eval", ["("])).rejects.toThrow(SyntaxError);
    expect(() => checked("1 + 1")).toThrow(refusal);
    vi.stubGlobal("eval", () => "from the page");
    expect(await drive("eval", ["1 + 1"])).toBe(2);

    const runtime = new Runtime(new Objects(), () => {});
    expect(
      await runtime.command("evaluate", { expression: "1 + 1" }),
    ).toMatchObject({ result: { value: 2 } });
    expect(
      await runtime.command("callFunctionOn", {
        functionDeclaration: "function (a) { return a + 1; }",
        arguments: [{ value: 2 }],
      }),
    ).toMatchObject({ result: { value: 3 } });
  } finally {
    vi.unstubAllGlobals();
    await app.destroy();
  }
});
