import { render } from "@nativium/svelte/headless";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { installPolicies } from "#dom/csp";
import { nativeHost } from "#renderer";
import { trustedTypes } from "#web/trusted-types";
import Counter from "./fixtures/Counter.svelte";

type Generate = (
  global: object,
  source: string | undefined,
  original: unknown,
) => string | { error: string } | undefined;

const evaluate = Reflect.get(globalThis, "eval") as (source: string) => unknown;
const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage();
await page.route("http://localhost/", async (route) =>
  route.fulfill({
    body: "<!doctype html><html><body></body></html>",
    contentType: "text/html",
  }),
);
await page.goto("http://localhost/");

afterAll(async () => {
  await browser.close();
});

const SETUP = `(() => {
  globalThis.out = { errors: [], samples: [], policy: [] };
  document.addEventListener("securitypolicyviolation", (event) => out.samples.push(event.sample));
  const meta = document.createElement("meta");
  meta.httpEquiv = "Content-Security-Policy";
  meta.content = "require-trusted-types-for 'script'";
  document.head.append(meta);
})()`;

it("blocks eval and Function under Trusted Types with Chromium's message and samples", async () => {
  const expected: unknown = await page.evaluate(`(async () => {
    ${SETUP};
    for (const run of [() => eval("1 + 1"), () => new Function("a", "b", "return a + b")])
      try {
        run();
      } catch (error) {
        out.errors.push(String(error));
      }
    trustedTypes.createPolicy("default", {
      createScript: (value, type, sink) => {
        out.policy.push([value, sink]);
        return value;
      },
    });
    out.policy.push(new Function("a", "b", "return a + b")(1, 2));
    await new Promise((resolve) => setTimeout(resolve, 20));
    return out;
  })()`);
  const app = render(Counter, { url: "http://localhost/" });
  try {
    const host = nativeHost();
    if (host == null) throw new Error("the headless host is not connected");
    let generate: Generate | null = null;
    Reflect.set(host, "setCodeGenerationCallback", (callback: Generate) => {
      generate = callback;
    });
    installPolicies();
    const run = (source: string, original: unknown): unknown =>
      generate?.(globalThis, source, original);
    evaluate(SETUP);
    const out = Reflect.get(globalThis, "out") as Record<
      string,
      Array<unknown>
    >;
    for (const outcome of [
      run("1 + 1", "1 + 1"),
      run("(function (a,b){return a + b\n})", ["a", "b", "return a + b"]),
    ])
      if (typeof outcome === "object" && outcome != null)
        out.errors?.push(`EvalError: ${String(Reflect.get(outcome, "error"))}`);
    trustedTypes.createPolicy("default", {
      createScript: (value: string, _type: unknown, sink: string) => {
        out.policy?.push([value, sink]);
        return value;
      },
    });
    if (
      run("(function (a,b){return a + b\n})", ["a", "b", "return a + b"]) ===
      undefined
    )
      out.policy?.push(3);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(out).toEqual(expected);
  } finally {
    await app.destroy();
  }
});
