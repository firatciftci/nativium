import { render } from "@nativium/svelte/headless";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import * as trusted from "#web/trusted-types";
import Counter from "./fixtures/Counter.svelte";

type Scenario = () => unknown;

const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
await page.route("http://localhost/", async (route) =>
  route.fulfill({
    body: "<!doctype html><html><body></body></html>",
    contentType: "text/html",
  }),
);
await page.goto("http://localhost/");
const installed = {
  TrustedHTML: trusted.TrustedHTML,
  TrustedScript: trusted.TrustedScript,
  TrustedScriptURL: trusted.TrustedScriptURL,
  TrustedHTMLParserOptions: trusted.TrustedHTMLParserOptions,
  TrustedTypePolicy: trusted.TrustedTypePolicy,
  TrustedTypePolicyFactory: trusted.TrustedTypePolicyFactory,
  trustedTypes: trusted.trustedTypes,
};
for (const [name, value] of Object.entries(installed))
  Reflect.set(globalThis, name, value);

afterAll(async () => {
  await browser.close();
});

async function compare(scenario: Scenario): Promise<void> {
  const expected = await page.evaluate(scenario);
  const app = render(Counter);
  try {
    expect(scenario()).toEqual(expected);
  } finally {
    await app.destroy();
  }
}

it("creates policies and trusted values like Chromium", async () => {
  await compare(() => {
    const out: Record<string, unknown> = {};
    const attempt = (name: string, run: () => unknown): void => {
      try {
        out[name] = ["ok", run()];
      } catch (error) {
        out[name] = error instanceof Error ? [error.name, error.message] : [];
      }
    };
    const factory = Reflect.get(
      globalThis,
      "trustedTypes",
    ) as trusted.TrustedTypePolicyFactory;
    const call = (target: object, key: string, args: Array<unknown>): unknown =>
      Reflect.apply(
        Reflect.get(target, key) as (...values: Array<unknown>) => unknown,
        target,
        args,
      );
    const HTML = Reflect.get(
      globalThis,
      "TrustedHTML",
    ) as typeof trusted.TrustedHTML;
    const names = [
      "TrustedHTML",
      "TrustedScript",
      "TrustedScriptURL",
      "TrustedHTMLParserOptions",
      "TrustedTypePolicy",
      "TrustedTypePolicyFactory",
    ];
    out.shape = names.map((name) => {
      const type = Reflect.get(globalThis, name) as new () => object;
      const methods = Object.getOwnPropertyNames(type.prototype).toSorted();
      const lengths = methods.map((key) => {
        const descriptor = Object.getOwnPropertyDescriptor(type.prototype, key);
        return typeof descriptor?.value === "function"
          ? (descriptor.value as () => void).length
          : typeof descriptor?.get;
      });
      let constructed = "ok";
      try {
        Reflect.construct(type, []);
      } catch (error) {
        constructed = error instanceof Error ? error.message : "";
      }
      return [name, methods, lengths, constructed];
    });
    out.factory = [
      Object.prototype.toString.call(factory),
      factory.emptyHTML instanceof HTML,
      String(factory.emptyHTML),
      String(factory.emptyScript),
      Object.is(factory.emptyHTML, Reflect.get(factory, "emptyHTML")),
    ];
    attempt("create", () => {
      const policy = factory.createPolicy("p1", {
        createHTML: (input: string, extra: unknown) =>
          `${input}!${String(extra)}`,
        createScript: (input: string) => input.toUpperCase(),
        createScriptURL: (input: string) => `${input}#u`,
      });
      return [
        policy.name,
        Object.prototype.toString.call(policy),
        String(policy.createHTML("x", 1)),
        policy.createHTML("x") instanceof HTML,
        String(policy.createScript("y")),
        String(policy.createScriptURL("z")),
        JSON.stringify(policy.createHTML("j")),
        factory.isHTML(policy.createHTML("a")),
        factory.isHTML("a"),
        factory.isScript(policy.createScript("a")),
        factory.isScriptURL(policy.createScriptURL("a")),
        factory.isHTML(policy.createScript("a")),
      ];
    });
    attempt("duplicate", () => {
      factory.createPolicy("dup", {});
      return factory.createPolicy("dup", {}).name;
    });
    attempt("missing", () => factory.createPolicy("m", {}).createHTML("x"));
    attempt("parserMissing", () =>
      factory.createPolicy("pm", {}).createParserOptions({}),
    );
    attempt("parser", () => {
      const options = factory
        .createPolicy("po", { createParserOptions: (value: object) => value })
        .createParserOptions({ a: 1 });
      return [Object.prototype.toString.call(options), Object.keys(options)];
    });
    attempt("nullResult", () =>
      String(
        factory.createPolicy("n", { createHTML: () => null }).createHTML("x"),
      ),
    );
    attempt("noOptions", () => factory.createPolicy("o").name);
    attempt("noName", () => call(factory, "createPolicy", []));
    attempt("badOption", () => factory.createPolicy("bo", { createHTML: 5 }));
    attempt("noInput", () =>
      call(
        factory.createPolicy("ni", { createHTML: (input: string) => input }),
        "createHTML",
        [],
      ),
    );
    attempt("throwing", () =>
      factory
        .createPolicy("tw", {
          createHTML: () => {
            throw new RangeError("r");
          },
        })
        .createHTML("a"),
    );
    attempt("coerced", () => factory.createPolicy(7, {}).name);
    attempt("illegal", () =>
      call(Object.create(HTML.prototype) as object, "toString", []),
    );
    attempt("isNone", () => call(factory, "isHTML", []));
    attempt("default", () => {
      const policy = factory.createPolicy("default", {});
      return [factory.defaultPolicy === policy, policy.name];
    });
    attempt("defaultAgain", () => factory.createPolicy("default", {}));
    attempt("sink", () => {
      const policy = factory.createPolicy("s", {
        createHTML: (input: string) => input,
        createScriptURL: (input: string) => input,
      });
      const element = document.createElement("div");
      Reflect.set(element, "innerHTML", policy.createHTML("<i>a</i>"));
      const frame = document.createElement("iframe");
      call(frame, "setAttribute", ["srcdoc", policy.createHTML("<p>")]);
      return [element.getHTML(), frame.srcdoc];
    });
    return out;
  });
});

it("maps elements, attributes, and properties to trusted types like Chromium", async () => {
  await compare(() => {
    const factory = Reflect.get(
      globalThis,
      "trustedTypes",
    ) as trusted.TrustedTypePolicyFactory;
    const call = (key: string, args: Array<unknown>): unknown =>
      Reflect.apply(
        Reflect.get(factory, key) as (...values: Array<unknown>) => unknown,
        factory,
        args,
      );
    const svg = "http://www.w3.org/2000/svg";
    const xlink = "http://www.w3.org/1999/xlink";
    const attributes: Array<Array<string | undefined>> = [
      ["script", "src"],
      ["SCRIPT", "SRC"],
      ["div", "onclick"],
      ["div", "ONCLICK"],
      ["div", "onfoo"],
      ["body", "onload"],
      ["div", "title"],
      ["iframe", "srcdoc"],
      ["iframe", "src"],
      ["embed", "src"],
      ["object", "data"],
      ["object", "codebase"],
      ["a", "href"],
      ["script", "href"],
      ["script", "href", svg],
      ["script", "href", svg, xlink],
      ["script", "src", svg],
      ["div", "onclick", "", "x"],
      ["div", "onclick", svg],
      ["svg", "href", undefined, svg],
    ];
    const properties: Array<Array<string | undefined>> = [
      ["div", "innerHTML"],
      ["div", "outerHTML"],
      ["script", "innerText"],
      ["script", "textContent"],
      ["script", "text"],
      ["SCRIPT", "src"],
      ["script", "SRC"],
      ["script", "innerHTML"],
      ["iframe", "srcdoc"],
      ["object", "codeBase"],
      ["div", "onclick"],
      ["div", "title"],
      ["script", "src", svg],
      ["div", "innerHTML", svg],
    ];
    let arity = "";
    try {
      call("getAttributeType", ["div"]);
    } catch (error) {
      arity = error instanceof Error ? error.message : "";
    }
    return {
      attributes: attributes.map((args) => call("getAttributeType", args)),
      properties: properties.map((args) => call("getPropertyType", args)),
      mapping: factory.getTypeMapping(),
      svgMapping: factory.getTypeMapping(svg),
      arity,
    };
  });
});
