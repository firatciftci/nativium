import { render } from "@nativium/svelte/headless";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import Counter from "./fixtures/Counter.svelte";

const { context: PHONE, meta: PHONE_META } = inject("phone");

const ORIGIN = "https://app.test/";
const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage(PHONE);
await page.route(`${ORIGIN}**`, async (route) =>
  route.fulfill({
    body: `<!doctype html><html><head>${PHONE_META}</head><body></body></html>`,
    contentType: "text/html",
  }),
);
await page.goto(ORIGIN);

afterAll(async () => {
  await browser.close();
});

function scoped(): Record<string, unknown> {
  type Options = Record<string, unknown>;
  type Scoped = CustomElementRegistry & { initialize: (root: Node) => void };
  const out: Record<string, unknown> = {};
  const log = (key: string, body: () => unknown): void => {
    try {
      out[key] = body();
    } catch (error) {
      out[key] = `${(error as Error).name}: ${(error as Error).message}`;
    }
  };
  const Registry = Reflect.get(
    globalThis,
    "CustomElementRegistry",
  ) as new () => Scoped;
  const call = (
    target: object,
    method: string,
    args: Array<unknown>,
  ): unknown =>
    Reflect.apply(
      Reflect.get(target, method) as (...rest: Array<unknown>) => unknown,
      target,
      args,
    );
  const registryOf = (node: unknown): unknown =>
    Reflect.get(node as object, "customElementRegistry");
  const made = (node: unknown): unknown =>
    Reflect.get(node as object, "made") ?? null;
  const create = (name: string, options: Options, owner = document): Element =>
    call(owner, "createElement", [name, options]) as Element;
  const attach = (host: Element, options: Options): ShadowRoot =>
    host.attachShadow({ mode: "open", ...options });
  const maker = (tag: string): CustomElementConstructor =>
    class extends HTMLElement {
      constructor() {
        super();
        Reflect.set(this, "made", tag);
      }
    };
  const reg = new Registry();
  const A = maker("A");
  const B = maker("B");
  const name = (value: unknown): unknown => {
    if (value === reg) return "reg";
    if (value === customElements) return "global";
    return value === null ? null : String(value);
  };
  log("define", () => {
    reg.define("s-a", A);
    return [reg.get("s-a") === A, customElements.get("s-a") ?? null];
  });
  customElements.define("s-a", B);
  log("createScoped", () => {
    const element = create("s-a", { customElementRegistry: reg });
    return [made(element), name(registryOf(element)), element instanceof A];
  });
  log("createGlobal", () => {
    const element = create("s-a", {});
    return [made(element), name(registryOf(element))];
  });
  log("createNull", () => {
    const element = create("s-a", { customElementRegistry: null });
    return [made(element), name(registryOf(element))];
  });
  log("createBad", () => create("s-a", { customElementRegistry: 5 }));
  log("createNS", () => {
    const element = call(document, "createElementNS", [
      "http://www.w3.org/1999/xhtml",
      "s-a",
      { customElementRegistry: reg },
    ]) as Element;
    return [made(element), name(registryOf(element))];
  });
  log("document", () => name(registryOf(document)));
  log("attachBad", () =>
    attach(create("div", {}), { customElementRegistry: 5 }),
  );
  log("attachDefault", () => [
    name(registryOf(attach(create("div", { customElementRegistry: reg }), {}))),
    name(
      registryOf(
        attach(create("div", {}), { customElementRegistry: undefined }),
      ),
    ),
  ]);
  const host = create("div", {});
  document.body.append(host);
  const root = attach(host, { customElementRegistry: reg });
  log("shadowInner", () => {
    root.innerHTML = "<div><s-a></s-a></div>";
    const outer = root.firstChild as Element;
    outer.innerHTML = "<s-a></s-a><span></span>";
    outer.insertAdjacentHTML("beforeend", "<s-a></s-a>");
    return [
      name(registryOf(root)),
      name(registryOf(outer)),
      made(outer.firstChild),
      name(registryOf(outer.children[1])),
      made(outer.lastChild),
    ];
  });
  log("appendGlobal", () => {
    const element = create("s-a", {});
    root.append(element);
    return [made(element), name(registryOf(element))];
  });
  log("defineLater", () => {
    root.innerHTML = "<s-c></s-c><s-d></s-d>";
    const first = root.firstElementChild!;
    const wasDefined = first.matches(":defined");
    reg.define("s-c", maker("C"));
    customElements.define("s-d", maker("D"));
    return [
      wasDefined,
      made(first),
      first.matches(":defined"),
      made(root.lastElementChild),
    ];
  });
  log("template", () => {
    root.innerHTML = "<template><s-a></s-a></template>";
    const inner = (root.firstChild as HTMLTemplateElement).content.firstChild;
    return [made(inner), name(registryOf(inner))];
  });
  log("constructor", () => {
    let seen: unknown = null;
    const local = new Registry();
    local.define(
      "s-v",
      class extends HTMLElement {
        constructor() {
          super();
          seen = registryOf(this) === local;
        }
      },
    );
    const shadow = attach(create("div", {}), { customElementRegistry: local });
    shadow.innerHTML = "<s-v></s-v>";
    return seen;
  });
  log("illegal", () => {
    const local = new Registry();
    const Q = maker("Q");
    local.define("s-q", Q);
    return String(new Q());
  });
  log("sharedConstructor", () => {
    const local = new Registry();
    const Z = maker("Z");
    local.define("s-z", Z);
    customElements.define("s-z2", Z);
    return [new Z().localName, local.getName(Z), customElements.getName(Z)];
  });
  log("whenDefined", () => {
    const local = new Registry();
    const promise = local.whenDefined("s-w");
    return [
      promise === local.whenDefined("s-w"),
      promise === customElements.whenDefined("s-w"),
    ];
  });
  const nullHost = create("div", {});
  document.body.append(nullHost);
  const nullRoot = attach(nullHost, { customElementRegistry: null });
  log("nullRoot", () => {
    nullRoot.innerHTML = "<s-a></s-a><p><s-a></s-a></p>";
    const first = nullRoot.firstChild as Element;
    return [
      name(registryOf(nullRoot)),
      made(first),
      name(registryOf(first)),
      first.matches(":defined"),
      name(registryOf(nullRoot.lastChild?.firstChild)),
    ];
  });
  log("importFallback", () => {
    const copy = call(document, "importNode", [
      nullRoot.firstChild,
      { customElementRegistry: reg },
    ]);
    return [made(copy), name(registryOf(copy))];
  });
  log("importGlobal", () => {
    const source = create("div", {});
    source.innerHTML = "<s-a></s-a>";
    const copy = call(document, "importNode", [
      source,
      { customElementRegistry: reg },
    ]) as Element;
    const self = call(document, "importNode", [
      source,
      { selfOnly: true },
    ]) as Element;
    return [
      made(copy.firstChild),
      name(registryOf(copy.firstChild)),
      self.childNodes.length,
    ];
  });
  log("clone", () => {
    const scopedCopy = create("s-a", {
      customElementRegistry: reg,
    }).cloneNode();
    const nullCopy = (nullRoot.firstChild as Element).cloneNode();
    return [
      made(scopedCopy),
      name(registryOf(scopedCopy)),
      made(nullCopy),
      name(registryOf(nullCopy)),
    ];
  });
  log("cloneShadow", () => {
    const source = create("div", {});
    attach(source, { customElementRegistry: reg, clonable: true }).innerHTML =
      "<s-a></s-a>";
    const copy = source.cloneNode(true) as Element;
    return [
      name(registryOf(copy.shadowRoot)),
      made(copy.shadowRoot?.firstChild),
    ];
  });
  log("otherDocument", () => {
    const other = document.implementation.createHTMLDocument("");
    const adopted = create("s-a", { customElementRegistry: reg });
    other.body.append(adopted);
    const created = create("s-a", { customElementRegistry: reg }, other);
    return [
      name(registryOf(adopted)),
      name(registryOf(other.createElement("div"))),
      name(registryOf(other)),
      made(created),
      name(registryOf(created)),
    ];
  });
  log("declarative", () => {
    const outer = create("div", {});
    outer.setHTMLUnsafe(
      '<div><template shadowrootmode="open" shadowrootcustomelementregistry><s-a></s-a></template></div><div><template shadowrootmode="open"><s-a></s-a></template></div>',
    );
    const first = outer.firstElementChild!;
    const second = outer.lastElementChild!;
    const template = create("template", {}) as HTMLTemplateElement;
    return [
      name(registryOf(first.shadowRoot)),
      name(registryOf(first.shadowRoot?.firstChild)),
      name(registryOf(second.shadowRoot)),
      made(second.shadowRoot?.firstChild),
      Reflect.get(template, "shadowRootCustomElementRegistry"),
    ];
  });
  log("initialize", () => {
    const local = new Registry();
    local.define("s-a", maker("I"));
    local.initialize(nullRoot);
    const first = nullRoot.firstChild as Element;
    return [
      registryOf(nullRoot) === local,
      registryOf(first) === local,
      made(first),
      made(nullRoot.lastChild?.firstChild),
    ];
  });
  log("initializeElsewhere", () => {
    const shadow = attach(create("div", {}), { customElementRegistry: null });
    shadow.innerHTML = "<s-a></s-a>";
    reg.initialize(shadow);
    const element = create("s-a", { customElementRegistry: null });
    reg.initialize(element);
    const kept = attach(create("div", {}), { customElementRegistry: reg });
    new Registry().initialize(kept);
    return [
      name(registryOf(shadow)),
      made(shadow.firstChild),
      name(registryOf(element)),
      made(element),
      name(registryOf(kept)),
    ];
  });
  log("initializeGlobal", () => {
    const outer = create("div", {});
    document.body.append(outer);
    const shadow = attach(outer, { customElementRegistry: null });
    shadow.innerHTML = "<s-a></s-a><p><s-a></s-a></p>";
    (customElements as Scoped).initialize(shadow);
    const result = [
      name(registryOf(shadow)),
      made(shadow.firstChild),
      name(registryOf(shadow.lastChild?.firstChild)),
      made(shadow.lastChild?.firstChild),
    ];
    outer.remove();
    return result;
  });
  log("upgrade", () => {
    const local = new Registry();
    local.define("s-u", maker("U"));
    const element = create("s-u", { customElementRegistry: null });
    local.upgrade(element);
    const other = create("s-u", {});
    local.upgrade(other);
    return [made(element), made(other)];
  });
  log("shape", () => [
    String(reg),
    Registry.length,
    Object.getOwnPropertyNames(Registry.prototype).toSorted((a, b) =>
      a.localeCompare(b),
    ),
  ]);
  host.remove();
  nullHost.remove();
  return out;
}

it("scopes custom element registries as Chromium does", async () => {
  const expected = await page.evaluate(`(${scoped.toString()})()`);
  const app = render(Counter);
  app.settle();
  expect(scoped()).toEqual(expected);
  await app.destroy();
});
