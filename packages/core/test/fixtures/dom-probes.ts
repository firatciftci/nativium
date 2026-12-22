import { eventProbes } from "./event-probes.ts";
import { interfaceProbes } from "./interface-probes.ts";
import { methodProbes } from "./method-probes.ts";
import { reflectionProbes } from "./reflection-probes.ts";
import { shadowingProbes } from "./shadowing-probes.ts";
import { styleMapProbes } from "./style-map-probes.ts";
import { svgProbes } from "./svg-probes.ts";

export const probes: Record<string, () => unknown> = {
  ...methodProbes,
  ...eventProbes,
  ...interfaceProbes,
  ...shadowingProbes,
  enumeratedReflection() {
    const pairs = [
      ["div", "inputMode"],
      ["a", "referrerPolicy"],
      ["area", "referrerPolicy"],
      ["iframe", "referrerPolicy"],
      ["img", "referrerPolicy"],
      ["link", "referrerPolicy"],
      ["script", "referrerPolicy"],
      ["audio", "crossOrigin"],
      ["video", "crossOrigin"],
      ["img", "crossOrigin"],
      ["link", "crossOrigin"],
      ["script", "crossOrigin"],
      ["audio", "preload"],
      ["video", "preload"],
      ["form", "autocomplete"],
      ["iframe", "loading"],
      ["img", "loading"],
      ["video", "loading"],
      ["input", "autocomplete"],
      ["select", "autocomplete"],
      ["textarea", "autocomplete"],
      ["button", "autocomplete"],
    ];
    const values = [
      null,
      "",
      "zz-invalid",
      "NO-REFERRER",
      "Anonymous",
      "use-credentials",
      "NONE",
      "Auto",
      "metadata",
      "OFF",
      "on",
      "Lazy",
      "eager",
      "Numeric",
      "  email ",
      "EMAIL",
      "Kanonymous",
      "Search",
    ];
    const reads = pairs.map(([tag = "", property = ""]) => [
      tag,
      property,
      Object.hasOwn(
        Reflect.getPrototypeOf(document.createElement(tag)) ?? {},
        property,
      ),
      ...values.map((value) => {
        const element = document.createElement(tag);
        if (value != null) element.setAttribute(property.toLowerCase(), value);
        return Reflect.get(element, property) as unknown;
      }),
      ...[null, undefined, "", "X", 5].map((value) => {
        const element = document.createElement(tag);
        element.setAttribute(property.toLowerCase(), "origin");
        Reflect.set(element, property, value);
        return [
          element.getAttribute(property.toLowerCase()),
          Reflect.get(element, property) as unknown,
        ];
      }),
    ]);
    const tokens = [
      "on",
      "off",
      "ON",
      "email",
      "home email",
      "pager email",
      "home name",
      "section-a shipping home tel",
      "section-a home tel",
      "shipping home tel",
      "billing section-a tel",
      "section- tel",
      "section-A Shipping Tel",
      "a b c d e",
      "section-a shipping home tel webauthn",
      "shipping home tel webauthn",
      "home tel webauthn",
      "name webauthn",
      "on webauthn",
      "webauthn",
      "webauthn webauthn",
      "tel webauthn email",
      "email  \t\n webauthn",
      "impp",
      "home impp",
      "pager tel-extension",
      "fax name",
      "section-a section-b tel",
      "shipping shipping tel",
      "email email",
      "billing email",
      "username",
      "new-password webauthn",
      "home url",
      "tel tel",
      "webauthn email",
      "section-a",
      "shipping",
      "home",
      "bogus email",
      "\u{A0}email",
      "EMAİL",
      "section-K tel",
      "section-a billing work tel-national",
      "section-a billing work tel-national webauthn",
      "x section-a billing work tel-national",
      "given-name family-name",
    ];
    const autofill = ["text", "hidden", "checkbox"].map((type) =>
      tokens.map((value) => {
        const input = document.createElement("input");
        input.type = type;
        input.setAttribute("autocomplete", value);
        return input.autocomplete;
      }),
    );
    const svg = "http://www.w3.org/2000/svg";
    const link = document.createElementNS(svg, "a");
    const referrer = ["zz", "ORIGIN", ""].map((value) => {
      link.setAttribute("referrerpolicy", value);
      return link.referrerPolicy;
    });
    return {
      reads,
      autofill,
      referrer,
      svg: "inputMode" in document.createElementNS(svg, "g"),
    };
  },
  pointHits() {
    const box = document.createElement("div");
    box.style.cssText =
      "position: absolute; left: 0; top: 300px; width: 390px; height: 500px";
    box.innerHTML = `
      <style>
        .hit { position: absolute; width: 100px; height: 100px; }
        #a { left: 0; top: 0; }
        #a1 { position: absolute; left: 20px; top: 20px; width: 60px; height: 60px; z-index: 2; }
        #a2 { position: absolute; left: 40px; top: 40px; width: 60px; height: 60px; z-index: 1; pointer-events: none; }
        #a3 { position: relative; width: 90px; height: 90px; }
        #b { left: 200px; top: 0; overflow: hidden; width: 50px; height: 50px; }
        #b1 { width: 200px; height: 200px; }
        #c { left: 0; top: 200px; z-index: 0; }
        #c1 { position: absolute; z-index: -1; left: 10px; top: 10px; width: 30px; height: 30px; }
        #d { left: 200px; top: 200px; visibility: hidden; }
        #d1 { visibility: visible; width: 40px; height: 40px; }
        #e { left: 0; top: 350px; }
      </style>
      <div class="hit" id="a"><div id="a1"></div><div id="a2"></div><div id="a3"></div></div>
      <div class="hit" id="b"><div id="b1"></div></div>
      <div class="hit" id="c"><div id="c1"></div></div>
      <div class="hit" id="d"><div id="d1"></div></div>
      <svg class="hit" id="e" width="100" height="100"><g id="e1"><rect id="e2" width="50" height="50"/></g><circle id="e3" cx="75" cy="75" r="10"/></svg>
      <div class="hit" id="f" style="left: 200px; top: 350px"><div id="f1" inert style="width: 100px; height: 100px"></div></div>
      <div class="hit" id="host" style="left: 300px; top: 0"></div>`;
    document.body.append(box);
    const host = box.querySelector("#host")!;
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = '<div id="s1" style="width: 30px; height: 30px"></div>';
    const name = (element: Element): string =>
      element.id === "" ? element.localName : `#${element.id}`;
    const attempt = (run: () => unknown): unknown => {
      try {
        return run();
      } catch (error) {
        return (error as Error).message;
      }
    };
    const call = (method: string, args: Array<unknown>): unknown =>
      Reflect.apply(
        Reflect.get(document, method) as (...rest: Array<unknown>) => unknown,
        document,
        args,
      );
    const points = [
      [30, 330],
      [50, 350],
      [85, 385],
      [5, 305],
      [95, 305],
      [210, 310],
      [210, 360],
      [5, 505],
      [15, 515],
      [210, 510],
      [260, 560],
      [5, 655],
      [55, 655],
      [75, 725],
      [210, 660],
      [310, 310],
      [-0.4, 0.4],
      [389.6, 400],
    ];
    const out = {
      document: points.map(([x = 0, y = 0]) => [
        document
          .elementsFromPoint(x, y)
          .map((element) => name(element))
          .join(" "),
        document.elementFromPoint(x, y)?.localName ?? null,
      ]),
      shadow: [
        shadow
          .elementsFromPoint(310, 310)
          .map((element) => name(element))
          .join(" "),
        shadow.elementFromPoint(310, 310)?.id,
      ],
      errors: [
        [NaN, 0],
        [0, Infinity],
        ["a", 0],
        [{}, 1],
        [undefined, 1],
      ].map((args) => [
        attempt(() => call("elementsFromPoint", args)),
        attempt(() => call("elementFromPoint", args)),
      ]),
      missing: attempt(() => call("elementFromPoint", [1])),
    };
    box.remove();
    return out;
  },
  readOnlyCollections() {
    const box = document.createElement("div");
    box.innerHTML =
      '<form><input name="foo"><input id="bar"></form><select><option>a</option></select><a id="named"></a>';
    document.body.append(box);
    const form = box.querySelector("form")!;
    const sheet = new CSSStyleSheet();
    sheet.insertRule(".a {}");
    const targets: Record<string, object> = {
      form,
      elements: form.elements,
      children: box.children,
      childNodes: box.childNodes,
      all: Reflect.get(document, "all"),
      styleSheets: document.styleSheets,
      cssRules: sheet.cssRules,
      select: box.querySelector("select")!,
    };
    const attempt = (run: () => unknown): string => {
      try {
        return String(run());
      } catch (error) {
        return `${(error as Error).name}: ${(error as Error).message}`;
      }
    };
    const write = Reflect.construct(Function, [
      "record",
      "key",
      '"use strict"; record[key] = 1; return typeof record[key];',
    ]) as (record: object, key: string) => unknown;
    const remove = Reflect.construct(Function, [
      "record",
      "key",
      '"use strict"; return delete record[key];',
    ]) as (record: object, key: string) => unknown;
    const out = Object.entries(targets).map(([label, target]) => [
      label,
      ...["0", "99", "named", "foo"].flatMap((key) => [
        attempt(() => write(target, key)),
        attempt(() => remove(target, key)),
      ]),
    ]);
    box.remove();
    return out;
  },
  flattenedInterfaces() {
    const chain = (value: unknown): Array<string> => {
      const names: Array<string> = [];
      for (
        let prototype: unknown = Object.getPrototypeOf(value);
        prototype != null;
        prototype = Object.getPrototypeOf(prototype)
      )
        names.push(
          String(
            (prototype as { constructor?: { name?: string } }).constructor
              ?.name,
          ),
        );
      return names;
    };
    const sheet = new CSSStyleSheet();
    sheet.insertRule(".a {}");
    sheet.insertRule(".b {}");
    const rules = sheet.cssRules;
    const item = Reflect.get(CSSRuleList.prototype, "item") as (
      ...args: Array<unknown>
    ) => unknown;
    const canvas = document.createElement("canvas");
    const attempt = (run: () => unknown): unknown => {
      try {
        return run();
      } catch (error) {
        return (error as Error).message;
      }
    };
    return {
      lengths: [AbstractRange, Range, StaticRange, Path2D].map(
        (type) => type.length,
      ),
      path: [
        chain(new Path2D()),
        Object.getPrototypeOf(Path2D) === Function.prototype,
        Object.getOwnPropertyNames(Path2D.prototype).toSorted(),
      ],
      context: [
        chain(canvas.getContext("2d")),
        chain(new OffscreenCanvas(1, 1).getContext("2d")),
        Object.getPrototypeOf(CanvasRenderingContext2D) === Function.prototype,
        Object.hasOwn(CanvasRenderingContext2D.prototype, "moveTo"),
        Object.hasOwn(OffscreenCanvasRenderingContext2D.prototype, "fillRect"),
      ],
      rules: [
        chain(rules),
        Array.isArray(rules),
        Object.prototype.toString.call(rules),
        String(rules[0]),
        Reflect.ownKeys(rules).map(String),
        Object.getOwnPropertyNames(CSSRuleList.prototype).toSorted(),
        Object.getOwnPropertySymbols(CSSRuleList.prototype).map(String),
        Reflect.get(CSSRuleList.prototype, Symbol.iterator) ===
          Array.prototype.values,
        [...rules].length,
        [1, -1, 4_294_967_297, "1", NaN, 5].map(
          (index) =>
            (rules.item(index as number) as CSSStyleRule | null)
              ?.selectorText ?? null,
        ),
        typeof Reflect.get(rules, "forEach"),
        JSON.stringify(Object.keys(rules)),
        attempt(() => Reflect.apply(item, rules, [])),
        attempt(() => Reflect.construct(CSSRuleList, [])),
        attempt(() => Reflect.apply(item, {}, [0])),
      ],
    };
  },
  shadowedTreeNames() {
    const box = document.createElement("div");
    box.innerHTML =
      '<p>before</p><form><input name="parentNode"><input name="childNodes"><input name="nodeType"><input name="firstChild"><input name="nextSibling"><input name="parentElement"><input name="ownerDocument"><span>text</span></form><p>after</p>';
    document.body.append(box);
    const form = box.querySelector("form")!;
    const span = form.querySelector("span")!;
    const isShadowed =
      Reflect.get(form, "parentNode") instanceof HTMLInputElement;
    const range = document.createRange();
    range.setStart(span, 0);
    range.setEnd(box, 3);
    form.querySelector("input")?.remove();
    span.before(document.createElement("i"));
    const ranged = [
      range.startContainer.nodeName,
      range.startOffset,
      range.endContainer.nodeName,
      range.endOffset,
      range.toString(),
    ];
    range.selectNode(form);
    range.deleteContents();
    box.insertBefore(form, box.lastChild);
    const walker = document.createTreeWalker(box, NodeFilter.SHOW_ELEMENT);
    const walked: Array<string> = [];
    for (let node = walker.nextNode(); node != null; node = walker.nextNode())
      walked.push(node.nodeName);
    const path: Array<string> = [];
    span.addEventListener("ping", (event) => {
      for (const target of event.composedPath())
        path.push(target instanceof Node ? target.nodeName : "window");
    });
    span.dispatchEvent(new Event("ping", { bubbles: true, composed: true }));
    span.insertAdjacentHTML("afterend", "<b>new</b>");
    form.insertAdjacentHTML("afterbegin", "<em>first</em>");
    const inserted = [...form.children].map((element) => element.tagName);
    const hasChildren = form.hasChildNodes();
    const closest = span.closest("div")?.nodeName;
    const rendered = [Reflect.get(span, "innerText"), span.isContentEditable];
    box.remove();
    return {
      shadowed: isShadowed,
      ranged,
      walked,
      path,
      inserted,
      hasChildren,
      closest,
      rendered,
    };
  },
  documentAll() {
    const all: HTMLAllCollection = Reflect.get(document, "all");
    const box = document.createElement("div");
    box.innerHTML =
      '<a id="x" name="n1">a</a><img name="x"><form name="f"></form><span name="s"></span><input id="dup"><b id="dup"></b>';
    document.body.append(box);
    const describe = (value: unknown): string => {
      if (value == null) return String(value);
      const { length, id, tagName } = value as {
        length?: number;
        id?: string;
        tagName?: string;
      };
      const size =
        length === undefined || value instanceof Element ? "" : `:${length}`;
      return `${Object.prototype.toString.call(value)}${size}${id == null || id === "" ? "" : `#${id}`}${tagName == null ? "" : ` ${tagName}`}`;
    };
    const attempt = (run: () => unknown): string => {
      try {
        return describe(run());
      } catch (error) {
        const { name, message } = error as Error;
        return `${name}: ${message}`;
      }
    };
    const call = (...args: Array<unknown>): unknown =>
      Reflect.apply(all as unknown as () => unknown, null, args);
    const read = (key: string): unknown => Reflect.get(all, key);
    const assignment = attempt(
      () =>
        new (class {
          constructor() {
            (all as unknown as Record<number, unknown>)[0] = 1;
          }
        })(),
    );
    const collection = read("dup");
    const before = all.length;
    const extra = document.createElement("i");
    document.body.append(extra);
    const grown = all.length - before;
    extra.remove();
    const out = {
      tag: Object.prototype.toString.call(all),
      same: all === Reflect.get(document, "all"),
      isInstance: all instanceof HTMLAllCollection,
      length: all.length === document.querySelectorAll("*").length,
      first: [0, 1].map((index) => describe(read(String(index)))),
      items: [0, "0", "x", "dup", "nope", null, undefined].map((key) =>
        attempt(() => all.item(key as string)),
      ),
      noItem: attempt(() =>
        Reflect.apply(Reflect.get(all, "item") as () => unknown, all, []),
      ),
      named: ["x", "dup", "s", "f", "nope"].map((key) =>
        attempt(() => all.namedItem(key)),
      ),
      noName: attempt(() =>
        Reflect.apply(Reflect.get(all, "namedItem") as () => unknown, all, []),
      ),
      calls: [[0], ["x"], ["dup"], [], [null], [undefined], ["x", 0]].map(
        (args) => attempt(() => call(...args)),
      ),
      props: ["x", "dup", "n1", "s", "1", "call", "apply"].map((key) =>
        describe(read(key)),
      ),
      keys: Object.keys(all).slice(0, 3),
      hasOwnName: Object.getOwnPropertyNames(all).includes("x"),
      has: ["x", "s", "0", "item"].map((key) => Reflect.has(all, key)),
      prototype: Object.getOwnPropertyNames(HTMLAllCollection.prototype).sort(),
      lengths: [all.item.length, all.namedItem.length],
      name: HTMLAllCollection.name,
      construct: attempt(() => Reflect.construct(HTMLAllCollection, [])),
      iterates:
        [...(all as unknown as Iterable<Element>)].length === all.length,
      set: assignment,
      dup: [
        Object.prototype.toString.call(collection),
        (collection as HTMLCollection).length,
        collection === read("dup"),
      ],
      grown,
      proto: Object.getPrototypeOf(all) === HTMLAllCollection.prototype,
    };
    box.remove();
    return out;
  },
  foreignNamespaces() {
    const SVG = "http://www.w3.org/2000/svg";
    const box = document.createElement("div");
    box.innerHTML =
      '<svg viewBox="0 0 10 10"><a href="#x" id="sa" class="k"><title>T</title><text>hi</text></a><style>.c{}</style><script>void 0</script><linearGradient id="lg"></linearGradient><foreignObject><a href="#y" id="ha">h</a><title>ht</title><svg><a id="inner"></a></svg></foreignObject><div id="breakout"></div></svg><a id="after" href="#z"></a>';
    document.body.append(box);
    const describe = (element: Element): Array<unknown> => [
      element.tagName,
      element.localName,
      element.namespaceURI,
      Object.prototype.toString.call(element),
      element instanceof HTMLElement,
      element instanceof SVGElement,
      element instanceof HTMLAnchorElement,
      element instanceof SVGAElement,
      element instanceof HTMLTitleElement,
      element instanceof HTMLStyleElement,
      element instanceof HTMLScriptElement,
      typeof Reflect.get(element, "href"),
      typeof Reflect.get(element, "className"),
      element.parentElement?.localName,
    ];
    const all = [...box.querySelectorAll("*")].map((element) =>
      describe(element),
    );
    const selectors = [
      "a",
      "svg a",
      "svg > a",
      "foreignObject a",
      "foreignobject a",
      "linearGradient",
      "lineargradient",
      "title",
      "[viewBox]",
      "[viewbox]",
      "A",
    ].map((selector) => [selector, box.querySelectorAll(selector).length]);
    const created = [
      document.createElementNS(SVG, "a"),
      document.createElementNS(SVG, "title"),
      document.createElementNS(SVG, "foreignObject"),
      document.createElement("path"),
      document.createElement("svg"),
      document.createElementNS("http://www.w3.org/1999/xhtml", "a"),
    ].map((element) => describe(element));
    const svgAnchor = box.querySelector("#sa");
    const clone = svgAnchor?.cloneNode(true) as Element;
    const viewBox = box.querySelector("svg")?.getAttribute("viewBox");
    const links = [...document.links].map((link) => link.id);
    const outer = svgAnchor?.outerHTML;
    box.remove();
    return {
      all,
      selectors,
      created,
      clone: describe(clone),
      cloneChild: clone.firstElementChild?.namespaceURI,
      viewBox,
      links,
      outer,
    };
  },
  documentCollections() {
    const names = [
      "images",
      "forms",
      "links",
      "anchors",
      "scripts",
      "embeds",
      "plugins",
      "applets",
    ];
    const read = (name: string): HTMLCollection =>
      Reflect.get(document, name) as HTMLCollection;
    const images = document.images;
    const before = names.map((name) => {
      const first = read(name);
      return [
        Object.prototype.toString.call(first),
        first === read(name),
        first instanceof HTMLCollection,
        first.length,
      ];
    });
    const box = document.createElement("div");
    box.innerHTML =
      '<img id="logo" name="mark"><a name="top">t</a><a href="/x" id="item">x</a><map><area href="/y"></map><a>none</a><form id="f1" name="signup"></form><embed id="e1">';
    document.body.append(box);
    const image = box.querySelector("img");
    const errors: Array<unknown> = [];
    for (const run of [
      () => new (HTMLCollection as unknown as new () => unknown)(),
      () =>
        Reflect.apply(
          Reflect.get(HTMLCollection.prototype, "item") as () => unknown,
          images,
          [],
        ),
      () =>
        Reflect.apply(
          Reflect.get(HTMLCollection.prototype, "namedItem") as () => unknown,
          images,
          [],
        ),
      () =>
        new (class {
          constructor() {
            (images as unknown as Record<number, unknown>)[0] = 1;
          }
        })(),
    ]) {
      try {
        run();
        errors.push(null);
      } catch (error) {
        errors.push([(error as Error).name, (error as Error).message]);
      }
    }
    const links = document.links;
    const after = [
      images.length,
      images[0] === image,
      images.item(0) === image,
      images.item(Number("0")) === image,
      images.namedItem("logo") === image,
      images.namedItem("mark") === image,
      Reflect.get(images, "logo") === image,
      Reflect.get(images, "mark") === image,
      images.namedItem("missing"),
      images.item(7),
      images[7] === undefined,
      "0" in images,
      "logo" in images,
      "7" in images,
      Object.keys(images),
      Object.getOwnPropertyNames(images),
      [...images].length,
      read("anchors").length,
      links.length,
      [...links].map((link) => link.getAttribute("href")),
      typeof Reflect.get(links, "item"),
      document.forms.length,
      Reflect.get(document.forms, "signup") === box.querySelector("form"),
      document.embeds.length,
      document.plugins === document.embeds,
      read("applets").length,
      Object.getOwnPropertyNames(HTMLCollection.prototype).toSorted(),
      errors,
    ];
    box.remove();
    return [before, after, images.length, document.forms.length];
  },
  styleElements() {
    const target = document.createElement("p");
    target.className = "sheet-probe";
    document.body.append(target);
    const color = (): string => getComputedStyle(target).color;
    const wrapper = document.createElement("div");
    wrapper.innerHTML =
      "<style>.sheet-probe { color: rgb(1, 2, 3) }</style><ol><li>a</li><li>b</li></ol>";
    const out = [color()];
    document.body.append(wrapper);
    out.push(color());
    const style = wrapper.querySelector("style");
    style?.append(".sheet-probe { color: rgb(4, 5, 6) }");
    out.push(color());
    style?.lastChild?.remove();
    out.push(color());
    for (const item of wrapper.querySelectorAll("li")) item.remove();
    out.push(color());
    wrapper.remove();
    out.push(color());
    target.remove();
    return out;
  },
  innerText() {
    const host = document.createElement("div");
    host.innerHTML =
      '<p>One  two</p><span style="display:none">hidden</span><span style="visibility:hidden">invisible</span> three <b> bold </b><br>  four<div>  five  <div>six</div></div><pre>  a\n b</pre><table><tr><td>c1</td><td>c2</td></tr><tr><td>c3</td></tr></table><span>seven </span><span>eight</span><i> nine</i>';
    const detached = host.cloneNode(true) as HTMLElement;
    document.body.append(host);
    const hidden = document.createElement("div");
    hidden.style.display = "none";
    hidden.innerHTML = "<p>a</p><p>b</p>";
    document.body.append(hidden);
    const out = [host, detached, hidden].map((element) =>
      Reflect.get(element, "innerText"),
    );
    host.remove();
    hidden.remove();
    return out;
  },
  scroll() {
    const root = document.documentElement;
    const tall = document.createElement("div");
    tall.style.height = "3000px";
    document.body.append(tall);
    const bottom = (): number =>
      tall.getBoundingClientRect().bottom + window.scrollY;
    const out: Array<unknown> = [
      document.scrollingElement === root,
      root.scrollHeight - bottom(),
      root.scrollWidth === innerWidth,
    ];
    window.scrollTo(0, 500);
    out.push(
      window.scrollY,
      root.scrollTop,
      document.scrollingElement?.scrollTop,
    );
    window.scrollTo({ top: 1_000_000 });
    out.push(window.scrollY === root.scrollHeight - innerHeight);
    root.scrollTop = 120;
    out.push(window.scrollY, pageYOffset);
    window.scrollBy(0, 30);
    out.push(window.scrollY);
    window.scrollTo(0, -50);
    out.push(window.scrollY);
    const box = document.createElement("div");
    box.style.cssText = "height: 100px; width: 100px; overflow: auto";
    box.innerHTML = '<div style="height: 400px; width: 250px"></div>';
    document.body.append(box);
    out.push(box.scrollHeight, box.scrollWidth, box.clientHeight);
    box.scrollTop = 50;
    out.push(box.scrollTop);
    box.scrollTo(0, 9999);
    out.push(box.scrollTop);
    box.remove();
    tall.remove();
    window.scrollTo(0, 0);
    return out;
  },
  adoptedStyleSheets() {
    const element = document.createElement("div");
    element.className = "adopted-probe";
    document.body.append(element);
    const color = (): string => getComputedStyle(element).color;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(".adopted-probe { color: rgb(1, 2, 3); }");
    const out: Array<unknown> = ["adoptedStyleSheets" in document, color()];
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    out.push(color(), document.adoptedStyleSheets.length);
    sheet.insertRule(".adopted-probe { color: rgb(4, 5, 6); }", 1);
    out.push(color());
    sheet.deleteRule(1);
    out.push(color());
    document.adoptedStyleSheets.pop();
    out.push(color(), document.adoptedStyleSheets.length);
    const late = new CSSStyleSheet();
    document.adoptedStyleSheets.push(late);
    late.replaceSync(".adopted-probe { color: rgb(7, 8, 9); }");
    out.push(color());
    document.adoptedStyleSheets = [];
    out.push(color());
    try {
      sheet.deleteRule(5);
    } catch (error) {
      out.push((error as Error).name);
    }
    element.remove();
    return out;
  },
  template() {
    const template = document.createElement("template");
    template.innerHTML = '<li class="a">one</li><li>two</li>';
    const host = document.createElement("div");
    host.innerHTML = '<template id="t"><p>in</p></template><span>out</span>';
    const parsed = host.querySelector("template");
    const clone = template.cloneNode(true) as HTMLTemplateElement;
    const shallow = template.cloneNode(false) as HTMLTemplateElement;
    const node = template.content.firstChild?.cloneNode(true) as HTMLElement;
    document.body.append(node);
    const out = {
      childNodes: template.childNodes.length,
      content: template.content.childNodes.length,
      html: template.getHTML(),
      outer: host.getHTML(),
      parsed: [parsed?.childNodes.length, parsed?.content.firstChild?.nodeName],
      clone: clone.content.childNodes.length,
      shallow: shallow.content.childNodes.length,
      node: [
        node.className,
        node.textContent,
        node.parentNode === document.body,
      ],
      div: "content" in host,
    };
    node.remove();
    return out;
  },
  async fonts() {
    const style = document.createElement("style");
    style.textContent = [
      "@font-face { font-family: 'Probe Sans'; src: url(/missing.woff2) format('woff2'); font-weight: 300 700; font-display: swap; unicode-range: U+0000-00FF, U+0131; }",
      "@font-face { font-family: Probe Sans; src: url(/missing-italic.woff2); font-style: italic; font-stretch: condensed; }",
    ].join("\n");
    document.head.append(style);
    const faces = [...document.fonts].filter((face) =>
      face.family.includes("Probe"),
    );
    const described = faces.map((face) => [
      face.family,
      face.weight,
      face.style,
      face.stretch,
      face.unicodeRange,
      face.display,
      face.status,
    ]);
    const before = [
      document.fonts.has(faces[0]!),
      document.fonts.check("16px 'Probe Sans'"),
      document.fonts.check("16px Unknown"),
      document.fonts.status,
    ];
    const events: Array<string> = [];
    for (const type of ["loading", "loadingdone", "loadingerror"])
      document.fonts.addEventListener(type, (event) => {
        events.push(
          `${type} ${(event as FontFaceSetLoadEvent).fontfaces.length}`,
        );
      });
    let failure = "";
    try {
      await document.fonts.load("italic 16px 'Probe Sans'", "a");
    } catch (error) {
      failure = (error as Error).name;
    }
    const during = document.fonts.status;
    await document.fonts.ready;
    let invalid = "";
    try {
      document.fonts.check("Probe Sans");
    } catch (error) {
      invalid = (error as Error).name;
    }
    const after = [
      faces.map((face) => face.status),
      document.fonts.check("16px 'Probe Sans'"),
      document.fonts.status,
    ];
    style.remove();
    return { described, before, failure, during, after, events, invalid };
  },
  computedStyle() {
    const element = document.createElement("div");
    element.setAttribute(
      "style",
      [
        "position: absolute",
        "width: 40px",
        "height: 10px",
        "top: 5px",
        "margin: 1px 2px 3px",
        "font-family: Helvetica Neue, 'Inter', serif",
        "font-feature-settings: 'tnum', 'liga' 0",
        "overflow: hidden auto",
        "aspect-ratio: 16 / 9",
        "flex: 1",
        "letter-spacing: 0",
        "text-decoration: underline dotted",
        "transition: opacity 1s",
        "--space: 4px 2px",
      ].join("; "),
    );
    document.body.append(element);
    const style = getComputedStyle(element);
    const out = [
      style.fontFamily,
      style.getPropertyValue("font-feature-settings"),
      style.font,
      style.overflow,
      style.overflowY,
      style.aspectRatio,
      style.flex,
      style.flexBasis,
      style.letterSpacing,
      style.getPropertyValue("--space"),
      style.margin,
      style.inlineSize,
      style.textDecoration,
      style.transition,
      style.minWidth,
      style.top,
      style.left,
      style.whiteSpace,
      style.webkitLineClamp,
      style.alignSelf,
      style[0],
      [...style][1],
      style.item(2),
      style[style.length] === undefined,
      style.length > 100,
    ];
    element.remove();
    return out;
  },
  shadowedCurrentTarget() {
    const log: Array<string> = [];
    const outer = document.createElement("div");
    const inner = document.createElement("span");
    outer.append(inner);
    document.body.append(outer);
    inner.addEventListener("poke", (event) => {
      Object.defineProperty(event, "currentTarget", {
        configurable: true,
        get: () => outer,
      });
    });
    outer.addEventListener("poke", (event) => {
      log.push(event.currentTarget === outer ? "outer" : "other");
    });
    const event = new Event("poke", { bubbles: true });
    inner.dispatchEvent(event);
    Reflect.deleteProperty(event, "currentTarget");
    log.push(String(event.currentTarget));
    outer.remove();
    return log;
  },
  events() {
    const log: Array<string> = [];
    const outer = document.createElement("div");
    const inner = document.createElement("span");
    outer.append(inner);
    document.body.append(outer);
    const name = (target: EventTarget | null): string =>
      target === globalThis
        ? "window"
        : target === document
          ? "document"
          : target instanceof Element
            ? target.localName
            : String(target);
    for (const [target, label] of [
      [globalThis, "window"],
      [document, "document"],
      [outer, "div"],
      [inner, "span"],
    ] as const) {
      target.addEventListener(
        "ping",
        (event) => {
          log.push(`${label}:capture:${event.eventPhase}`);
        },
        { capture: true },
      );
      target.addEventListener("ping", (event) => {
        log.push(
          `${label}:bubble:${event.eventPhase}:${name(event.currentTarget)}`,
        );
      });
    }
    const once = (): void => {
      log.push("once");
    };
    inner.addEventListener("ping", once, { once: true });
    inner.addEventListener("ping", once, { once: true });
    inner.addEventListener("ping", {
      handleEvent(event: Event) {
        log.push(`handle:${name(event.target)}`);
      },
    });
    const ping = new Event("ping", { bubbles: true, cancelable: true });
    const isNotCanceled = inner.dispatchEvent(ping);
    log.push(
      `result:${isNotCanceled}:${ping.eventPhase}:${String(ping.currentTarget)}`,
    );
    log.push(`path:${ping.composedPath().length}`);
    inner.dispatchEvent(new Event("ping", { bubbles: true }));
    const stopper = (event: Event): void => {
      event.stopPropagation();
      log.push("stopped");
    };
    outer.addEventListener("halt", stopper);
    document.addEventListener("halt", () => log.push("leaked"));
    inner.dispatchEvent(new Event("halt", { bubbles: true }));
    const passive = new Event("tap", { cancelable: true });
    inner.addEventListener(
      "tap",
      (event) => {
        event.preventDefault();
      },
      { passive: true },
    );
    log.push(
      `passive:${inner.dispatchEvent(passive)}:${passive.defaultPrevented}`,
    );
    const canceled = new Event("tap2", { cancelable: true });
    inner.addEventListener("tap2", (event) => {
      event.preventDefault();
    });
    log.push(`canceled:${inner.dispatchEvent(canceled)}`);
    let count = 0;
    const controller = new AbortController();
    inner.addEventListener("tick", () => count++, {
      signal: controller.signal,
    });
    inner.dispatchEvent(new Event("tick"));
    controller.abort();
    inner.dispatchEvent(new Event("tick"));
    log.push(`signal:${count}`);
    const later = (): void => {
      log.push("later");
    };
    inner.addEventListener("swap", () => {
      inner.removeEventListener("swap", later);
      log.push("first");
    });
    inner.addEventListener("swap", later);
    inner.dispatchEvent(new Event("swap"));
    const custom = new CustomEvent("custom", { detail: { value: 1 } });
    inner.addEventListener("custom", (event) => {
      log.push(`detail:${JSON.stringify((event as CustomEvent).detail)}`);
    });
    inner.dispatchEvent(custom);
    log.push(`trusted:${custom.isTrusted}`);
    outer.remove();
    return log;
  },

  tree() {
    const out: Array<unknown> = [];
    const list = document.createElement("ul");
    const [a, b, c] = ["a", "b", "c"].map((text) => {
      const item = document.createElement("li");
      item.textContent = text;
      return item;
    }) as [HTMLLIElement, HTMLLIElement, HTMLLIElement];
    list.append(a, c);
    c.before(b);
    document.body.append(list);
    const texts = (): string =>
      [...list.childNodes].map((node) => node.textContent).join("");
    out.push(
      texts(),
      list.childElementCount,
      list.firstChild === a,
      list.lastElementChild === c,
    );
    list.append(a);
    out.push(
      texts(),
      b.previousSibling,
      a.nextSibling,
      c.nextElementSibling === a,
    );
    const d = document.createElement("li");
    d.textContent = "d";
    b.replaceWith(d);
    out.push(texts(), b.parentNode);
    c.before("x", document.createElement("hr"));
    a.after("y");
    out.push(texts(), list.childNodes.length, list.children.length);
    d.replaceWith(b);
    out.push(texts());
    list.prepend(d);
    out.push(
      texts(),
      list.contains(d),
      list.contains(list),
      document.contains(list),
    );
    out.push(
      a.compareDocumentPosition(b),
      b.compareDocumentPosition(a),
      list.compareDocumentPosition(a),
      a.compareDocumentPosition(list),
    );
    out.push(list.textContent);
    list.textContent = "plain";
    out.push(
      list.childNodes.length,
      list.firstChild?.nodeType,
      list.firstChild?.nodeName,
    );
    out.push(
      document.documentElement.parentNode === document,
      document.documentElement.parentElement,
      document.body.parentElement === document.documentElement,
      list.nodeName,
      list.tagName,
      list.nodeType,
      list.isConnected,
      list.ownerDocument === document,
    );
    const fragment = document.createDocumentFragment();
    fragment.append(document.createElement("i"), document.createElement("b"));
    list.append(fragment);
    out.push(list.childNodes.length, fragment.childNodes.length);
    list.replaceChildren();
    out.push(list.childNodes.length);
    list.remove();
    out.push(list.isConnected, list.parentNode);
    let error = "";
    try {
      list.append(list);
    } catch (error_) {
      error = (error_ as DOMException).name;
    }
    out.push(error);
    return out;
  },

  attributes() {
    const out: Array<unknown> = [];
    const element = document.createElement("div");
    document.body.append(element);
    element.dataset.value = "1";
    out.push(
      element.getAttribute("data-value"),
      Object.hasOwn(element.dataset, "value"),
    );
    out.push(element.toggleAttribute("hidden"), element.hasAttribute("hidden"));
    out.push(
      element.toggleAttribute("hidden", true),
      element.toggleAttribute("hidden"),
    );
    element.className = "a b";
    element.classList.add("c", "a");
    element.classList.remove("b");
    out.push(
      element.className,
      element.classList.contains("c"),
      element.classList.length,
    );
    out.push(
      element.classList.toggle("d"),
      element.classList.toggle("d"),
      element.classList.replace("c", "e"),
    );
    out.push(element.getAttribute("class"), [...element.classList].join(","));
    element.dataset.fooBar = "baz";
    out.push(
      element.getAttribute("data-foo-bar"),
      element.dataset.value,
      Object.keys(element.dataset).sort().join(","),
    );
    element.id = "probe";
    out.push(
      element.getAttribute("id"),
      document.querySelector("#probe") === element,
    );
    element.style.setProperty("margin-top", "4px");
    element.style.color = "red";
    out.push(
      element.style.getPropertyValue("margin-top"),
      element.style.marginTop,
      element.getAttribute("style"),
    );
    element.style.removeProperty("color");
    out.push(element.style.cssText);
    delete element.dataset.value;
    out.push(element.getAttributeNames().join(","));
    const child = document.createElement("p");
    child.className = "x";
    element.append(child);
    out.push(
      child.closest("div") === element,
      child.closest(".nothing"),
      child.matches("div > p.x"),
      element.querySelector(".x") === child,
      element.querySelectorAll("p").length,
      element.querySelectorAll(":scope P").length,
      document.querySelector("#probe .x") === child,
    );
    element.remove();
    return out;
  },

  async navigation() {
    const out: Array<unknown> = [];
    const fired = async (type: string): Promise<void> =>
      new Promise((resolve) => {
        globalThis.addEventListener(type, () => resolve(), { once: true });
      });
    history.replaceState({ step: 0 }, "", "/start");
    const length = history.length;
    out.push(location.pathname, history.state);
    history.pushState({ step: 1 }, "", "next?q=1");
    out.push(
      location.pathname,
      location.search,
      location.href.endsWith("/next?q=1"),
      history.length - length,
      history.state,
    );
    const events: Array<string> = [];
    globalThis.addEventListener("popstate", (event) => {
      events.push(
        `popstate:${JSON.stringify(event.state)}:${location.pathname}`,
      );
    });
    globalThis.addEventListener("hashchange", (event) => {
      events.push(`hashchange:${new URL(event.newURL).hash}`);
    });
    let settled = fired("hashchange");
    location.hash = "part";
    out.push(location.hash, events.length);
    await settled;
    out.push(history.length - length, events.join(" "));
    settled = fired("hashchange");
    history.back();
    out.push(location.hash);
    await settled;
    out.push(location.hash, events.join(" "));
    settled = fired("popstate");
    history.back();
    await settled;
    out.push(location.pathname, events.join(" "));
    settled = fired("popstate");
    history.forward();
    await settled;
    out.push(location.pathname, location.search);
    events.length = 0;
    globalThis.addEventListener("popstate", () => {
      queueMicrotask(() => events.push("microtask"));
    });
    settled = fired("hashchange");
    history.forward();
    await settled;
    out.push(events.join(" "));
    let error = "";
    try {
      history.pushState(null, "", "https://elsewhere.test/");
    } catch (error_) {
      error = (error_ as DOMException).name;
    }
    out.push(error);
    return out;
  },

  forms() {
    const form = document.createElement("form");
    const add = (
      tag: string,
      attributes: Record<string, string>,
    ): HTMLElement => {
      const element = document.createElement(tag);
      for (const [name, value] of Object.entries(attributes))
        element.setAttribute(name, value);
      form.append(element);
      return element;
    };
    add("input", { name: "title", value: "milk" });
    add("input", { name: "done", type: "checkbox", checked: "" });
    add("input", { name: "skip", type: "checkbox" });
    add("input", { name: "size", type: "radio", value: "s" });
    add("input", { name: "size", type: "radio", value: "m", checked: "" });
    add("input", { name: "off", value: "x", disabled: "" });
    add("input", { value: "nameless" });
    const select = add("select", { name: "tags", multiple: "" });
    for (const [value, isSelected] of [
      ["a", true],
      ["b", false],
      ["c", true],
    ] as const) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = value.toUpperCase();
      if (isSelected) option.setAttribute("selected", "");
      select.append(option);
    }
    const area = add("textarea", { name: "notes" }) as HTMLTextAreaElement;
    area.value = "one\r\ntwo";
    const submit = add("button", {
      name: "go",
      value: "1",
    }) as HTMLButtonElement;
    add("button", { name: "other", value: "2" });
    document.body.append(form);
    const plain = new URLSearchParams(
      new FormData(form) as unknown as Record<string, string>,
    ).toString();
    const withSubmitter = [...new FormData(form, submit).keys()].join(",");
    const out = [
      plain,
      withSubmitter,
      form.elements.length,
      (select as HTMLSelectElement).selectedOptions.length,
      (select as HTMLSelectElement).value,
    ];
    form.remove();
    return out;
  },

  constraintValidation() {
    const flags = [
      "valueMissing",
      "typeMismatch",
      "patternMismatch",
      "tooLong",
      "tooShort",
      "rangeUnderflow",
      "rangeOverflow",
      "stepMismatch",
      "badInput",
      "customError",
    ] as const;
    const selectors = [
      ":valid",
      ":invalid",
      ":required",
      ":optional",
      ":in-range",
      ":out-of-range",
      ":user-valid",
      ":user-invalid",
    ];
    const cases = [
      "<input required>",
      "<input type=checkbox required>",
      "<input type=radio name=r required>",
      "<input type=radio required>",
      '<select required><option value="">Pick</option><option>A</option></select>',
      '<select required><option value="x">Pick</option></select>',
      '<select required><option>A</option><option value="" selected>B</option></select>',
      "<input type=file required>",
      "<textarea required></textarea>",
      "<textarea required readonly></textarea>",
      '<input type=email value="abc">',
      '<input type=email value="abc@">',
      '<input type=email value="@abc">',
      '<input type=email value="a b@c">',
      '<input type=email value="a@b c">',
      '<input type=email value="a@b..c">',
      '<input type=email value="a@.b">',
      '<input type=email value="a@b.">',
      '<input type=email value="a@-b.c">',
      '<input type=email value="  a@b.c ">',
      '<input type=email multiple value="a@b.c, x">',
      '<input type=email multiple value=" a@b.c , d@e.f ">',
      '<input type=email value="&#9;&#12; a@b.c&#12;&#9; ">',
      '<input type=email value=" a@b&#10;.c&#13; ">',
      '<input type=email value="&nbsp;a@b.c">',
      '<input type=email value="a@b.c&#11;">',
      '<input type=email value=" &#9;&#12; ">',
      '<input type=email value="a  @b.c">',
      '<input type=email multiple value="&#9;a@b.c&#12;,&#10; d@e.f&#9;">',
      '<input type=email multiple value=" , a@b.c , ">',
      '<input type=email multiple value="a@b.c&nbsp;,d@e.f">',
      '<input type=url value="example.com">',
      '<input type=url value=" https://x.y ">',
      '<input type=number value="abc">',
      "<input type=number min=5 value=3>",
      "<input type=number max=5 value=7.5>",
      "<input type=number step=2 value=3>",
      "<input type=number min=1 step=2 value=4 max=10>",
      "<input type=number min=0 max=10 step=3 value=10>",
      "<input type=number min=0 step=0.1 value=0.25>",
      "<input type=number min=0 step=0.01 value=1.005>",
      "<input type=number step=any value=3.3333>",
      "<input type=number max=1 min=5 value=3>",
      "<input type=number min=abc value=-3>",
      '<input type=number value="1e3" max=10>',
      "<input type=number min=1 disabled value=0>",
      "<input type=number max=4 value=9 readonly>",
      "<input type=range>",
      '<input type=date min="2020-01-01">',
      '<input pattern="[a-z]+" value="ABC">',
      '<input pattern="[a-z]+" title="Lowercase" value="abc">',
      '<input pattern="[a-z]+" value="">',
      '<input pattern="[" value="x">',
      '<input maxlength=2 value="abcd">',
      '<input minlength=5 value="ab">',
      "<input required disabled>",
      "<input required readonly>",
      "<input type=checkbox required readonly>",
      "<input type=checkbox required disabled>",
      "<select required disabled><option></option></select>",
      "<input type=range min=0 max=10 value=50>",
      "<input type=range min=1 max=10 step=4 value=8>",
      "<input type=range min=5 max=1>",
      "<input type=range min=0 max=10 value=x>",
      "<input type=hidden required>",
      "<input type=range required>",
      "<input type=submit>",
      "<input type=button required>",
      "<input type=image>",
      "<input type=reset>",
      "<button>Go</button>",
      "<button type=button>Go</button>",
      "<output></output>",
      "<fieldset><input required></fieldset>",
      "<fieldset disabled><legend><input required></legend><input required></fieldset>",
      "<datalist><input required></datalist>",
      "<form><input required></form>",
      "<form><select><option>A</option></select></form>",
    ];
    const controls = new Set([
      "INPUT",
      "SELECT",
      "TEXTAREA",
      "BUTTON",
      "OUTPUT",
      "FIELDSET",
    ]);
    const host = document.createElement("div");
    document.body.append(host);
    const out: Array<unknown> = cases.map((markup) => {
      host.innerHTML = markup;
      return [...host.querySelectorAll("*")].map((element) => {
        const control = element as HTMLInputElement;
        const isControl = controls.has(control.tagName);
        const { validity } = control;
        return [
          control.tagName,
          isControl && control.tagName !== "FIELDSET" ? control.value : null,
          isControl
            ? [validity.valid, ...flags.filter((flag) => validity[flag])]
            : null,
          isControl ? control.validationMessage : null,
          isControl ? control.willValidate : null,
          selectors.filter((selector) => control.matches(selector)),
        ];
      });
    });
    const input = document.createElement("input");
    input.required = true;
    host.replaceChildren(input);
    const state = input.validity;
    input.setCustomValidity("Nope");
    out.push([
      state.valid,
      state.customError,
      state.valueMissing,
      input.validationMessage,
      input.matches(":invalid"),
    ]);
    input.value = "x";
    input.setCustomValidity("");
    out.push([state.valid, input.validationMessage, input.matches(":valid")]);
    input.disabled = true;
    input.setCustomValidity("Off");
    out.push([state.valid, state.customError, input.validationMessage]);
    host.remove();
    return out;
  },

  validationEvents() {
    const host = document.createElement("div");
    document.body.append(host);
    host.innerHTML =
      "<form><input name=a required><input name=b type=email value=x><input type=radio name=r required><input type=radio name=r><button>Go</button></form>";
    const form = host.querySelector("form")!;
    const [a, b, first, second, button] = [
      ...form.querySelectorAll("input, button"),
    ] as [
      HTMLInputElement,
      HTMLInputElement,
      HTMLInputElement,
      HTMLInputElement,
      HTMLButtonElement,
    ];
    const log: Array<unknown> = [];
    for (const target of [form, a, b, first, second])
      target.addEventListener("invalid", (event) => {
        log.push([
          (event.target as HTMLInputElement).name,
          event.bubbles,
          event.cancelable,
          event.isTrusted,
        ]);
      });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      log.push("submit");
    });
    const states = (): Array<Array<string>> =>
      [form, a, b, first, second].map((element) =>
        [":valid", ":invalid", ":user-valid", ":user-invalid"].filter(
          (selector) => element.matches(selector),
        ),
      );
    const out: Array<unknown> = [
      form.checkValidity(),
      a.checkValidity(),
      second.validity.valueMissing,
      log.splice(0),
      states(),
    ];
    form.requestSubmit();
    out.push(log.splice(0), states(), document.activeElement === a);
    a.blur();
    button.click();
    out.push(log.splice(0), document.activeElement === a);
    form.noValidate = true;
    form.requestSubmit();
    out.push(log.splice(0));
    form.noValidate = false;
    button.formNoValidate = true;
    button.click();
    out.push(log.splice(0));
    button.formNoValidate = false;
    a.addEventListener("invalid", (event) => event.preventDefault(), {
      once: true,
    });
    a.blur();
    out.push(
      form.reportValidity(),
      document.activeElement === b,
      log.splice(0),
    );
    a.value = "x";
    b.value = "b@c.d";
    second.checked = true;
    out.push(form.reportValidity(), states(), log.splice(0));
    form.requestSubmit();
    out.push(log.splice(0), states());
    form.reset();
    out.push(states());
    b.blur();
    host.remove();
    return out;
  },

  validityStyles() {
    const style = document.createElement("style");
    style.textContent =
      ".vs:valid { color: rgb(0, 128, 0); } .vs:invalid { color: rgb(255, 0, 0); } .vs:user-invalid { outline-width: 3px; } .vs:out-of-range { opacity: 0.5; } form:invalid .vs-button { color: rgb(1, 2, 3); } .vs:required + span { color: rgb(4, 5, 6); }";
    document.head.append(style);
    const form = document.createElement("form");
    form.innerHTML =
      '<input class="vs" required><span></span><input class="vs" type="number" min="1" value="0"><button class="vs-button">Go</button>';
    document.body.append(form);
    const [text, label, number, button] = [...form.children] as [
      HTMLInputElement,
      HTMLElement,
      HTMLInputElement,
      HTMLElement,
    ];
    form.addEventListener("submit", (event) => event.preventDefault());
    const read = (): Array<unknown> =>
      [text, label, number, button].map((element) => {
        const computed = getComputedStyle(element);
        return [computed.color, computed.outlineWidth, computed.opacity];
      });
    const out = [read()];
    text.value = "filled";
    number.value = "2";
    out.push(read());
    text.value = "";
    form.requestSubmit();
    out.push(read());
    text.required = false;
    number.min = "5";
    out.push(read());
    form.remove();
    style.remove();
    return out;
  },

  cloneNode() {
    const form = document.createElement("form");
    form.setAttribute("method", "POST");
    form.setAttribute("action", "/save?/add");
    form.setAttribute("class", "editor");
    const input = document.createElement("input");
    input.setAttribute("name", "title");
    input.setAttribute("value", "milk");
    form.append(input, document.createTextNode("note"));
    document.body.append(form);
    const shallow = HTMLFormElement.prototype.cloneNode.call(form) as Element;
    const deep = form.cloneNode(true) as HTMLFormElement;
    deep.setAttribute("class", "copy");
    const out = [
      shallow instanceof HTMLFormElement,
      shallow.childNodes.length,
      shallow.isConnected,
      shallow.parentNode,
      (shallow as HTMLFormElement).method,
      new URL((shallow as HTMLFormElement).action).pathname,
      (shallow as HTMLFormElement).enctype,
      deep.outerHTML,
      form.className,
      deep.firstChild === input,
      document.createTextNode("text").cloneNode().textContent,
      document.createDocumentFragment().cloneNode().nodeType,
    ];
    form.remove();
    return out;
  },

  async mutationObserver() {
    const name = (node: Node | null): string | null => {
      if (node == null) return null;
      if (node instanceof Element)
        return node.id === "" ? node.tagName : `#${node.id}`;
      return `${node.nodeName}:${node.textContent ?? ""}`;
    };
    const describe = (records: Array<MutationRecord>): Array<unknown> =>
      records.map((record) => [
        record.type,
        name(record.target),
        record.addedNodes.length === 0
          ? null
          : [...record.addedNodes].map((node) => name(node)),
        record.removedNodes.length === 0
          ? null
          : [...record.removedNodes].map((node) => name(node)),
        name(record.previousSibling),
        name(record.nextSibling),
        record.attributeName,
        record.attributeNamespace,
        record.oldValue,
      ]);
    const tick = async (): Promise<void> => {
      await Promise.resolve();
    };
    const out: Array<unknown> = [];
    const log: Array<unknown> = [];
    const root = document.createElement("div");
    root.id = "root";
    root.innerHTML = '<p id="a">one</p><p id="b" class="x">two</p>';
    document.body.append(root);
    const first = new MutationObserver((records, observer) => {
      log.push(["first", observer === first, describe(records)]);
    });
    const second = new MutationObserver((records) => {
      log.push(["second", describe(records)]);
    });
    second.observe(root, { attributes: true, attributeOldValue: true });
    first.observe(root, {
      childList: true,
      subtree: true,
      characterData: true,
      characterDataOldValue: true,
    });
    const a = root.querySelector("#a")!;
    const b = root.querySelector("#b")!;
    const c = document.createElement("span");
    c.id = "c";
    root.append(c, "text", document.createElement("i"));
    a.firstChild!.textContent = "uno";
    (a.firstChild as Text).data = "uno";
    root.setAttribute("title", "t");
    root.setAttribute("title", "t");
    root.removeAttribute("missing");
    root.className = "y";
    b.className = "z";
    a.remove();
    a.append("detached");
    out.push(log.length);
    await tick();
    out.push(log.splice(0));
    root.replaceChildren(b, "end");
    b.replaceWith(c);
    c.before("x", "y");
    root.textContent = "";
    root.innerHTML = "<b id=d></b><b id=e></b>";
    out.push(describe(first.takeRecords()));
    await tick();
    out.push(log.splice(0));
    const filtered = new MutationObserver((records) => {
      log.push(["filtered", describe(records)]);
    });
    filtered.observe(root, {
      attributeFilter: ["data-x"],
      attributeOldValue: true,
      subtree: true,
    });
    root.dataset.x = "1";
    root.dataset.y = "2";
    root.querySelector("#d")!.setAttribute("data-x", "3");
    root.querySelector("#d")!.toggleAttribute("data-x");
    const input = document.createElement("input");
    root.append(input);
    input.value = "typed";
    input.checked = true;
    input.setAttribute("value", "attr");
    input.style.color = "red";
    root.querySelector("#e")!.classList.add("k");
    await tick();
    out.push(log.splice(0));
    first.observe(root, { attributes: true });
    root.title = "again";
    root.append("ignored");
    await tick();
    out.push(log.splice(0));
    first.disconnect();
    second.disconnect();
    filtered.disconnect();
    root.title = "after";
    await tick();
    out.push(log.splice(0));
    const errors: Array<string> = [];
    for (const options of [
      {},
      { childList: false },
      { attributes: false, attributeOldValue: true },
      { attributes: false, attributeFilter: ["a"] },
      { characterData: false, characterDataOldValue: true },
    ]) {
      try {
        new MutationObserver(() => {}).observe(root, options);
        errors.push("ok");
      } catch (error) {
        errors.push(`${(error as Error).name}: ${(error as Error).message}`);
      }
    }
    try {
      new MutationObserver(() => {}).observe({} as Node, { childList: true });
    } catch (error) {
      errors.push((error as Error).message);
    }
    out.push(errors);
    const order: Array<string> = [];
    const early = new MutationObserver(() => order.push("early"));
    const late = new MutationObserver(() => order.push("late"));
    late.observe(root, { attributes: true });
    early.observe(root, { childList: true });
    root.title = "order";
    root.append("order");
    await tick();
    early.disconnect();
    late.disconnect();
    out.push(order);
    root.remove();
    return out;
  },

  dateValidation() {
    const cases: Array<[string, string, Record<string, string>]> = [
      ["date", "2020-01-05", { min: "2020-01-10" }],
      ["date", "2020-01-15", { max: "2020-01-10" }],
      ["date", "2020-01-04", { min: "2020-01-01", step: "2" }],
      ["date", "2020-01-04", { step: "7" }],
      ["date", "2020-01-04", { min: "2020-01-05", max: "2020-01-01" }],
      ["date", "2020-02-30", {}],
      ["date", "20-01-01", {}],
      ["date", "275760-09-13", {}],
      ["date", "2020-01-04", { step: "any", min: "x" }],
      ["month", "2020-03", { min: "2020-05" }],
      ["month", "2020-07", { max: "2020-05" }],
      ["month", "2020-04", { min: "2020-01", step: "2" }],
      ["month", "2020-13", {}],
      ["week", "2020-W05", { min: "2020-W10" }],
      ["week", "2020-W15", { max: "2020-W10" }],
      ["week", "2020-W04", { step: "2" }],
      ["week", "2020-W53", {}],
      ["week", "2021-W53", {}],
      ["time", "09:00", { min: "10:00" }],
      ["time", "11:00", { max: "10:00" }],
      ["time", "10:00:30", {}],
      ["time", "10:00:30", { step: "any" }],
      ["time", "10:20", { step: "900" }],
      ["time", "10:00:00.5", { step: "0.25" }],
      ["time", "10:00:00.000", {}],
      ["time", "23:00", { min: "22:00", max: "02:00" }],
      ["time", "12:00", { min: "22:00", max: "02:00" }],
      ["time", "25:00", {}],
      ["datetime-local", "2020-01-01T09:00", { min: "2020-01-01T10:00" }],
      ["datetime-local", "2020-01-01T11:00", { max: "2020-01-01T10:00" }],
      ["datetime-local", "2020-01-01T10:00:30", {}],
      ["datetime-local", "2020-01-01 10:00", {}],
      ["datetime-local", "2020-01-01T10:00:00.000", {}],
      ["datetime-local", "2020-01-01T10:00:05", { step: "10" }],
      ["month", "2020-04", { min: "2020-05", max: "2020-01" }],
      ["week", "2020-W04", { min: "2020-W05", max: "2020-W01" }],
      [
        "datetime-local",
        "2020-01-04T00:00",
        { min: "2020-01-05T00:00", max: "2020-01-01T00:00" },
      ],
      ["time", "09:00", { min: "10:00:00" }],
      ["time", "09:00", { min: "10:00:00.250" }],
      ["time", "10:00:00.1", { step: "0.25" }],
      ["time", "10:00:00.25", { step: "0.5", min: "09:59:59.75" }],
      ["date", "", { min: "2020-01-01", required: "" }],
      ["date", "2020-01-04", { step: "0" }],
      ["date", "2020-01-04", { step: "-1", min: "2020-01-01T00:00" }],
      ["date", "2020-01-04", { step: "1.5" }],
      ["month", "2020-04", { step: "1.5" }],
      ["time", "1:00", {}],
      ["time", "01:00:60", {}],
      ["week", "2020-w05", {}],
      ["datetime-local", "2020-01-01T10:00:00", {}],
      ["datetime-local", "2020-01-01T10:00:00.120", {}],
    ];
    const host = document.createElement("form");
    document.body.append(host);
    const out = cases.map(([type, value, attributes]) => {
      const input = document.createElement("input");
      input.type = type;
      for (const [name, text] of Object.entries(attributes))
        input.setAttribute(name, text);
      input.value = value;
      host.append(input);
      const { validity } = input;
      const result = [
        type,
        value,
        input.value,
        validity.rangeUnderflow,
        validity.rangeOverflow,
        validity.stepMismatch,
        validity.valid,
        input.matches(":in-range"),
        input.matches(":out-of-range"),
        input.valueAsNumber,
      ];
      input.remove();
      return result;
    });
    host.remove();
    return out;
  },

  relativeURLs() {
    history.replaceState(null, "", "/lists/one?page=2");
    const form = document.createElement("form");
    form.setAttribute("action", "?/clear");
    const image = document.createElement("img");
    image.setAttribute("src", "photo.png");
    const button = document.createElement("button");
    const before = [button.formAction === location.href, button.formMethod];
    button.setAttribute("formaction", "../all");
    button.setAttribute("formmethod", "POST");
    button.setAttribute("formenctype", "Multipart/Form-Data");
    button.setAttribute("formtarget", "_self");
    const path = (url: string): string => {
      const parsed = new URL(url);
      return parsed.pathname + parsed.search;
    };
    return [
      ...before,
      path(form.action),
      path(image.src),
      path(button.formAction),
      button.formMethod,
      button.formEnctype,
      button.formTarget,
    ];
  },
  networkErrors() {
    const attempt = (run: () => unknown): unknown => {
      try {
        return run();
      } catch (error) {
        const { name, message } = error as Error;
        return [name, message];
      }
    };
    const xhr = new XMLHttpRequest();
    const socket = new WebSocket("ws://app.test/socket", ["a", "b"]);
    socket.onerror = () => {};
    const out: Array<unknown> = [
      attempt(() => new WebSocket("ftp://app.test/")),
      attempt(() => new WebSocket("ws://app.test/#frag")),
      attempt(() => new WebSocket("not a url").url),
      attempt(() => new WebSocket("ws://app.test/", ["a", "a"])),
      attempt(() => new WebSocket("ws://app.test/", ["a b"])),
      attempt(() => new WebSocket("/relative").url),
      attempt(() => new WebSocket("https://app.test/x?y").url),
      [socket.url, socket.readyState, socket.binaryType, socket.protocol],
      attempt(() => socket.send("x")),
      attempt(() => socket.close(1001)),
      attempt(() => socket.close(1000, "x".repeat(124))),
      attempt(() => {
        socket.binaryType = "nope" as BinaryType;
        return socket.binaryType;
      }),
      [
        WebSocket.CONNECTING,
        WebSocket.OPEN,
        WebSocket.CLOSING,
        WebSocket.CLOSED,
      ],
      attempt(() => {
        socket.close();
        return socket.readyState;
      }),
      [xhr.readyState, xhr.status, xhr.responseText, xhr.responseType],
      attempt(() => xhr.setRequestHeader("a", "b")),
      attempt(() => xhr.send()),
      attempt(() => xhr.open("bad method", "/x")),
      attempt(() => xhr.open("CONNECT", "/x")),
      attempt(() => xhr.open("GET", "http://[bad")),
      attempt(() => {
        xhr.open("get", "/x");
        return [
          xhr.readyState,
          xhr.getAllResponseHeaders(),
          xhr.getResponseHeader("a"),
        ];
      }),
      attempt(() => xhr.setRequestHeader("bad name", "b")),
      attempt(() => {
        xhr.responseType = "nope" as XMLHttpRequestResponseType;
        return xhr.responseType;
      }),
      attempt(() => {
        xhr.responseType = "json";
        return xhr.responseText;
      }),
      attempt(() => {
        xhr.abort();
        return xhr.readyState;
      }),
      [
        NaN,
        Infinity,
        -Infinity,
        1.5,
        -1.5,
        2 ** 31,
        2 ** 32 + 5,
        1e300,
        "7",
        null,
        undefined,
        "x",
      ].map((value) => {
        xhr.timeout = value as number;
        return xhr.timeout;
      }),
      [1n, Symbol("timeout")].map(
        (value) =>
          (attempt(() => Reflect.set(xhr, "timeout", value)) as [string])[0],
      ),
      [68_536, 2 ** 64 + 4096, Infinity, NaN, -1, 2999.6].map((code) =>
        attempt(() => new WebSocket("ws://app.test/").close(code)),
      ),
    ];
    return out;
  },
  async textSelection() {
    const out: Array<unknown> = [];
    const log: Array<string> = [];
    const wait = async (): Promise<void> =>
      new Promise((resolve) => {
        requestAnimationFrame(() => setTimeout(resolve, 20));
      });
    const attempt = (run: () => unknown): unknown => {
      try {
        return run();
      } catch (error) {
        const { name, message } = error as Error;
        return [name, message];
      }
    };
    const input = document.createElement("input");
    input.setAttribute("value", "hello");
    document.body.append(input);
    const onDocument = (event: Event): void => {
      log.push(`document ${(event.target as Node).nodeName}`);
    };
    document.addEventListener("selectionchange", onDocument);
    input.addEventListener("selectionchange", (event) => {
      log.push(`input selectionchange ${event.bubbles}`);
    });
    input.addEventListener("select", (event) => {
      log.push(`select ${event.bubbles} ${event.cancelable}`);
    });
    out.push([input.selectionStart, input.selectionEnd]);
    input.value = "world!";
    out.push([input.selectionStart, input.selectionEnd]);
    input.setSelectionRange(1, 3);
    out.push([input.selectionStart, input.selectionEnd, [...log]]);
    await wait();
    out.push(log.splice(0).sort());
    input.setSelectionRange(1, 3);
    await wait();
    out.push(log.splice(0).sort());
    input.setSelectionRange(5, 2, "backward");
    out.push([
      input.selectionStart,
      input.selectionEnd,
      input.selectionDirection,
    ]);
    input.setSelectionRange(0, 100, "sideways" as "none");
    out.push([input.selectionStart, input.selectionEnd]);
    input.selectionStart = 2;
    out.push([input.selectionStart, input.selectionEnd]);
    input.selectionEnd = 1;
    out.push([input.selectionStart, input.selectionEnd]);
    input.setRangeText("XY", 0, 2, "select");
    out.push([input.value, input.selectionStart, input.selectionEnd]);
    input.setRangeText("Z");
    out.push([input.value, input.selectionStart, input.selectionEnd]);
    input.setRangeText("Q", 1, 1, "end");
    out.push([input.value, input.selectionStart, input.selectionEnd]);
    out.push(attempt(() => input.setRangeText("Q", 5, 1)));
    await wait();
    out.push(log.splice(0).sort());
    input.select();
    out.push([
      input.selectionStart,
      input.selectionEnd,
      document.activeElement === input,
      [...log],
    ]);
    await wait();
    out.push(log.splice(0).sort());
    const selection = getSelection();
    if (selection == null) return out;
    out.push([
      selection.type,
      selection.rangeCount,
      selection.anchorNode?.nodeName,
      selection.anchorOffset === [...document.body.childNodes].indexOf(input),
      selection.focusNode === selection.anchorNode,
      selection.focusOffset === selection.anchorOffset,
      selection.isCollapsed,
      selection.toString(),
    ]);
    const number = document.createElement("input");
    number.type = "number";
    document.body.append(number);
    out.push([
      number.selectionStart,
      number.selectionEnd,
      number.selectionDirection,
    ]);
    out.push(attempt(() => number.setSelectionRange(0, 1)));
    out.push(
      attempt(() => {
        number.selectionStart = 1;
      }),
    );
    const email = document.createElement("input");
    email.type = "email";
    out.push(email.selectionStart);
    const area = document.createElement("textarea");
    area.textContent = "line1\nline2";
    document.body.append(area);
    out.push([area.selectionStart, area.selectionEnd]);
    input.blur();
    const paragraph = document.createElement("p");
    paragraph.textContent = "some text here";
    document.body.append(paragraph);
    const text = paragraph.firstChild as Text;
    selection.removeAllRanges();
    out.push([selection.type, selection.rangeCount, selection.anchorNode]);
    selection.selectAllChildren(paragraph);
    out.push([
      selection.type,
      selection.anchorNode?.nodeName,
      selection.anchorOffset,
      selection.focusOffset,
      selection.toString(),
    ]);
    selection.collapse(text, 4);
    out.push([
      selection.type,
      selection.anchorNode?.nodeName,
      selection.anchorOffset,
      selection.isCollapsed,
    ]);
    selection.extend(text, 9);
    out.push([selection.type, selection.toString(), selection.direction]);
    selection.extend(text, 0);
    out.push([
      selection.toString(),
      selection.anchorOffset,
      selection.focusOffset,
      selection.direction,
    ]);
    const range = document.createRange();
    range.setStart(text, 5);
    range.setEnd(text, 9);
    selection.removeAllRanges();
    selection.addRange(range);
    out.push([
      selection.toString(),
      selection.getRangeAt(0) === range,
      selection.containsNode(paragraph, true),
      selection.containsNode(paragraph, false),
    ]);
    out.push(attempt(() => selection.getRangeAt(3)));
    await wait();
    out.push(log.splice(0).sort());
    document.removeEventListener("selectionchange", onDocument);
    selection.removeAllRanges();
    for (const node of [input, number, area, paragraph]) node.remove();
    return out;
  },
  ranges() {
    const attempt = (run: () => unknown): unknown => {
      try {
        return run();
      } catch (error) {
        const { name, message } = error as Error;
        return [name, message];
      }
    };
    const host = document.createElement("div");
    host.innerHTML = "<p>alpha <b>bold</b> omega</p><p>second</p>";
    document.body.append(host);
    const first = host.children[0] as HTMLElement;
    const second = host.children[1] as HTMLElement;
    const alpha = first.firstChild as Text;
    const bold = first.children[0] as HTMLElement;
    const omega = first.lastChild as Text;
    const describe = (range: Range): unknown => [
      range.startContainer.nodeName,
      range.startOffset,
      range.endContainer.nodeName,
      range.endOffset,
      range.collapsed,
      range.commonAncestorContainer.nodeName,
      range.toString(),
    ];
    const out: Array<unknown> = [];
    const range = document.createRange();
    out.push(describe(range));
    range.setStart(alpha, 2);
    range.setEnd(omega, 3);
    out.push(describe(range));
    out.push([
      range.comparePoint(bold, 0),
      range.comparePoint(alpha, 1),
      range.comparePoint(second, 0),
    ]);
    out.push([
      range.isPointInRange(alpha, 3),
      range.intersectsNode(bold),
      range.intersectsNode(second),
    ]);
    out.push(attempt(() => range.setStart(alpha, 99)));
    const clone = range.cloneRange();
    clone.collapse(true);
    out.push(describe(clone));
    out.push([
      range.compareBoundaryPoints(Range.START_TO_START, clone),
      range.compareBoundaryPoints(Range.END_TO_END, clone),
    ]);
    const contents = range.cloneContents();
    out.push([contents.childNodes.length, contents.textContent]);
    const sub = document.createRange();
    sub.selectNodeContents(second);
    out.push(describe(sub));
    sub.selectNode(second);
    out.push(describe(sub));
    sub.setEnd(first, 0);
    out.push(describe(sub));
    const live = document.createRange();
    live.setStart(first, 1);
    live.setEnd(first, 3);
    bold.remove();
    out.push(describe(live));
    first.insertBefore(document.createElement("i"), first.firstChild);
    out.push(describe(live));
    omega.data = "o";
    const tail = document.createRange();
    tail.setStart(omega, 1);
    tail.setEnd(omega, 1);
    omega.data = "";
    out.push(describe(tail));
    const extract = document.createRange();
    extract.setStart(alpha, 1);
    extract.setEnd(second.firstChild as Text, 3);
    const fragment = extract.extractContents();
    out.push([fragment.textContent, host.getHTML(), describe(extract)]);
    const insert = document.createRange();
    insert.setStart(first.lastChild as Text, 1);
    const span = document.createElement("span");
    span.textContent = "X";
    insert.insertNode(span);
    out.push([host.getHTML(), describe(insert)]);
    const wrap = document.createRange();
    wrap.selectNodeContents(span);
    wrap.surroundContents(document.createElement("em"));
    out.push([host.getHTML(), describe(wrap)]);
    const removal = document.createRange();
    removal.selectNodeContents(host);
    removal.deleteContents();
    out.push([host.getHTML(), describe(removal)]);
    host.remove();
    return out;
  },
  userActivation() {
    const activation = navigator.userActivation;
    return [
      typeof UserActivation,
      activation instanceof UserActivation,
      Object.getOwnPropertyNames(UserActivation.prototype).toSorted(),
      typeof activation.hasBeenActive,
      typeof activation.isActive,
    ];
  },
  fileInputs() {
    const attempt = (run: () => unknown): unknown => {
      try {
        return run();
      } catch (error) {
        const { name, message } = error as Error;
        return [name, message];
      }
    };
    const form = document.createElement("form");
    const input = document.createElement("input");
    input.type = "file";
    input.name = "upload";
    input.required = true;
    const text = document.createElement("input");
    text.type = "text";
    form.append(input);
    document.body.append(form);
    const entries = [...new FormData(form)].map(([name, value]) =>
      typeof value === "string"
        ? [name, value]
        : [name, value.name, value.type, value.size, String(value)],
    );
    const result = [
      [
        input.files?.length,
        input.files?.item(0),
        String(input.files),
        input.value,
      ],
      [text.files],
      attempt(() => {
        input.value = "x";
      }),
      attempt(() => {
        input.value = "";
        return input.value;
      }),
      [input.validity.valueMissing, input.validationMessage],
      entries,
      [input.selectionStart, input.type],
      (() => {
        input.accept = "image/*,.pdf";
        input.multiple = true;
        return [input.getAttribute("accept"), input.hasAttribute("multiple")];
      })(),
    ];
    form.remove();
    return result;
  },
  offsets() {
    const root = document.createElement("section");
    root.innerHTML = `<div id=p style="position:relative;padding:5px;border:3px solid;margin:4px"><div id=s style="height:100px;overflow:auto;margin-top:7px"><div style="height:50px"></div><div id=t style="transform:translateX(20px) scale(2);width:30px;height:10px"></div><div style="height:500px"></div></div></div><div id=tr style="transform:translate(1px,1px);height:40px"><div id=u style="position:fixed;width:6px;height:6px"></div><div id=v style="position:absolute;top:4px;width:6px;height:6px"></div></div><table style="border-spacing:2px"><tr><td id=td style="padding:1px"><div id=bb style="width:7px;height:9px"></div></td></tr></table><div id=fx style="position:fixed;top:3px;left:2px;width:5px;height:5px"></div><div style="display:none"><p id=hid></p></div><div id=c style="contain:paint;margin-left:9px"><div id=in style="margin:2px;width:4px;height:4px"></div></div>`;
    const others = [...document.body.childNodes];
    document.body.replaceChildren(root);
    const read = (element: HTMLElement): Array<unknown> => [
      element.offsetParent instanceof Element
        ? element.offsetParent.id || element.offsetParent.nodeName
        : null,
      element.offsetLeft,
      element.offsetTop,
      element.offsetWidth,
      element.offsetHeight,
    ];
    const result: Record<string, Array<unknown>> = {};
    for (const element of root.querySelectorAll<HTMLElement>("[id]"))
      result[element.id] = read(element);
    const scroller = root.querySelector<HTMLElement>("#s");
    if (scroller != null) scroller.scrollTop = 30;
    const target = root.querySelector<HTMLElement>("#t");
    if (target != null) result.scrolled = read(target);
    result.body = read(document.body);
    result.html = read(document.documentElement);
    const detached = document.createElement("div");
    result.detached = read(detached);
    document.body.replaceChildren(...others);
    return result;
  },
  traversalRemoval() {
    const build = (): HTMLElement => {
      const root = document.createElement("section");
      root.innerHTML =
        "<p id=a><b id=b><u id=u>x</u></b><i id=i></i></p><div id=c><em id=d></em></div><s id=e></s>";
      document.body.append(root);
      return root;
    };
    const label = (node: Node | null): string =>
      node instanceof Element ? node.id : String(node?.nodeName ?? null);
    const state = (iterator: NodeIterator): string =>
      `${label(iterator.referenceNode)}${iterator.pointerBeforeReferenceNode ? "<" : ">"}`;
    const results: Record<string, Array<string>> = {};
    const steps: Array<[string, Array<string>, (root: HTMLElement) => void]> = [
      [
        "remove reference after next",
        ["a", "b"],
        (root) => root.querySelector("#b")?.remove(),
      ],
      [
        "remove ancestor of reference",
        ["a", "b", "u"],
        (root) => root.querySelector("#a")?.remove(),
      ],
      [
        "remove reference, nothing follows",
        ["a", "b", "u", "i", "c", "d", "e"],
        (root) => root.querySelector("#e")?.remove(),
      ],
      [
        "remove reference after previous",
        ["a", "b", "u", "i", "c", "d", "e", "<d", "<c"],
        (root) => root.querySelector("#c")?.remove(),
      ],
      [
        "move reference elsewhere",
        ["a", "b"],
        (root) => root.append(root.querySelector("#b") ?? ""),
      ],
      [
        "unwrap reference",
        ["a"],
        (root) => {
          const node = root.querySelector("#a");
          if (node == null) return;
          for (const child of node.childNodes) node.before(child);
          node.remove();
        },
      ],
      ["remove the root", ["a"], (root) => root.remove()],
    ];
    for (const [name, walk, change] of steps) {
      const root = build();
      const iterator = document.createNodeIterator(
        root,
        NodeFilter.SHOW_ELEMENT,
      );
      for (const step of walk)
        if (step.startsWith("<")) iterator.previousNode();
        else iterator.nextNode();
      const seen = [state(iterator)];
      change(root);
      seen.push(state(iterator));
      for (
        let node = iterator.nextNode();
        node != null;
        node = iterator.nextNode()
      )
        seen.push(label(node));
      seen.push(`back ${label(iterator.previousNode())}`);
      results[name] = seen;
      root.remove();
    }
    return results;
  },
  traversal() {
    const root = document.createElement("section");
    root.innerHTML =
      "<p id=a>one<b id=b>two</b></p><!--note--><div id=c><i id=d>three</i><span id=e></span></div>tail";
    document.body.append(root);
    const label = (node: Node | null): string =>
      node == null
        ? "null"
        : node instanceof Element
          ? node.id
          : `${node.nodeName}:${node.nodeValue ?? ""}`;
    const iterator = document.createNodeIterator(
      root,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    );
    const forward: Array<string> = [];
    for (
      let node = iterator.nextNode();
      node != null;
      node = iterator.nextNode()
    )
      forward.push(label(node));
    const backward = [
      label(iterator.previousNode()),
      label(iterator.previousNode()),
    ];
    const skipping = document.createTreeWalker(
      root,
      NodeFilter.SHOW_ELEMENT,
      (node) =>
        (node as Element).id === "c"
          ? NodeFilter.FILTER_SKIP
          : NodeFilter.FILTER_ACCEPT,
    );
    const walked: Array<string> = [];
    for (
      let node = skipping.nextNode();
      node != null;
      node = skipping.nextNode()
    )
      walked.push(label(node));
    const rejecting = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, {
      acceptNode: (node) =>
        (node as Element).id === "c"
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_ACCEPT,
    });
    const steps = [
      label(rejecting.firstChild()),
      label(rejecting.firstChild()),
      label(rejecting.parentNode()),
      label(rejecting.nextSibling()),
      label(rejecting.lastChild()),
      label(rejecting.previousNode()),
      label(rejecting.currentNode),
    ];
    const reverse = document.createTreeWalker(root, NodeFilter.SHOW_ALL);
    reverse.currentNode = root.lastChild ?? root;
    const back: Array<string> = [];
    for (
      let node = reverse.previousNode();
      node != null;
      node = reverse.previousNode()
    )
      back.push(label(node));
    root.remove();
    return [forward, backward, walked, steps, back, NodeFilter.SHOW_COMMENT];
  },
  namedNodeMap() {
    const element = document.createElement("div");
    element.setAttribute("id", "x");
    element.setAttribute("data-b", "2");
    element.setAttribute("class", "c");
    const { attributes } = element;
    const first = attributes[0];
    const names = [...attributes].map((attribute) => [
      attribute.name,
      attribute.value,
    ]);
    const indexed = Array.from(
      { length: attributes.length },
      (_, index) => attributes[index]?.name,
    );
    const item = attributes.item(1);
    const named = attributes.getNamedItem("CLASS");
    if (first != null) first.value = "y";
    element.removeAttribute("data-b");
    const removed = attributes.removeNamedItem("class");
    return [
      names,
      indexed,
      [item?.name, item?.ownerElement === element, named?.value],
      [
        element.id,
        attributes.length,
        attributes[1] ?? null,
        attributes.item(5),
      ],
      [
        removed.name,
        removed.value,
        removed.ownerElement,
        element.hasAttribute("class"),
      ],
      [
        first === attributes[0],
        first instanceof Attr,
        attributes instanceof NamedNodeMap,
      ],
      [first?.nodeType, first?.localName, first?.namespaceURI, first?.prefix],
    ];
  },
  scripts() {
    const script = document.createElement("script");
    script.type = "text/x-inert";
    document.head.append(script);
    const result = [
      [...document.scripts].includes(script),
      document.scripts.length > 0,
      document.scripts[document.scripts.length - 1] === script,
    ];
    script.remove();
    return [...result, [...document.scripts].includes(script)];
  },
  cssomRules() {
    const style = document.createElement("style");
    style.textContent =
      '.a{color:red} @media (min-width: 100px){.b{color:blue}} @keyframes spin{from{opacity:0}50%{opacity:0.5}to{opacity:1}} @font-face{font-family:Foo;src:url("a.woff2")} @supports (display: grid){.c{display:grid}} @layer base, components; @layer base{.d{color:green}} @container card (min-width: 400px){.e{color:red}} @property --x {syntax:"<length>";inherits:false;initial-value:0px} @starting-style{.f{opacity:0}}';
    document.head.append(style);
    const describe = (rules: CSSRuleList): Array<unknown> =>
      Array.from(rules, (rule) => [
        rule.constructor.name,
        rule.cssText,
        rule.parentStyleSheet === style.sheet,
        "cssRules" in rule
          ? describe((rule as CSSGroupingRule).cssRules)
          : null,
      ]);
    const sheet = style.sheet;
    const rules = sheet?.cssRules;
    const out = [
      describe(rules ?? new CSSStyleSheet().cssRules),
      rules === sheet?.cssRules,
      sheet?.cssRules[0] === sheet?.cssRules.item(0),
      (sheet?.cssRules[1] as CSSMediaRule).cssRules[0]?.parentRule ===
        sheet?.cssRules[1],
      sheet?.cssRules instanceof CSSRuleList,
      sheet?.cssRules[0] instanceof CSSStyleRule,
      sheet?.cssRules[1] instanceof CSSGroupingRule,
      sheet?.cssRules[1] instanceof CSSConditionRule,
      sheet?.cssRules[0] instanceof CSSRule,
    ];
    style.remove();
    return out;
  },
  fontFaceDescriptors() {
    const style = document.createElement("style");
    style.textContent = "@font-face { font-family: X; }";
    document.head.append(style);
    const face = style.sheet?.cssRules[0] as CSSFontFaceRule;
    const cases: Array<[string, string]> = [
      ["src", "url(/a.woff2)"],
      ["src", "url(a.woff2) format('woff2'), local(Foo Bar)"],
      ["src", "URL(a.woff2) FORMAT(woff2)"],
      ["font-family", "'Probe Sans'"],
      ["font-family", "Probe   Sans"],
      ["font-weight", "300 700"],
      ["font-weight", "BOLD"],
      ["font-style", "oblique 10deg 20deg"],
      ["unicode-range", "U+0000-00FF, u+0131"],
      ["unicode-range", "U+4??"],
      ["font-display", "SWAP"],
      ["font-stretch", "condensed"],
      ["ascent-override", "90%"],
      ["src", "bogus"],
      ["font-weight", "1001"],
    ];
    const out: Array<unknown> = [];
    for (const [name, value] of cases) {
      face.style.setProperty(name, value);
      out.push([name, face.style.getPropertyValue(name)]);
    }
    out.push(face.cssText);
    style.remove();
    return out;
  },
  fontFaceRuleText() {
    const style = document.createElement("style");
    style.textContent =
      "@font-face { font-family: X; font-width: 75%; font-size: 1px; font-language-override: normal; subscript-size-override: 10%; size-adjust: 90%; }";
    document.head.append(style);
    const text = style.sheet?.cssRules[0]?.cssText;
    style.remove();
    return text;
  },
  hiddenValues() {
    const div = document.createElement("div");
    document.body.append(div);
    const seen: Array<unknown> = [];
    for (const value of [
      "until-found",
      "UNTIL-FOUND",
      "",
      "x",
      0,
      1,
      NaN,
      true,
      false,
    ]) {
      div.hidden = value as boolean;
      seen.push(
        div.getAttribute("hidden"),
        div.hidden,
        getComputedStyle(div).display,
      );
    }
    div.setAttribute("hidden", "Until-Found");
    seen.push(div.hidden, getComputedStyle(div).contentVisibility);
    div.remove();
    return seen;
  },
  legacyPresentationHints() {
    const host = document.createElement("div");
    host.innerHTML =
      '<table align="center" width="100"></table><table align="right"><tr><td align="middle" valign="top">a</td><th align="absmiddle">b</th><td align="left">c</td></tr></table><textarea wrap="off"></textarea><textarea wrap="hard"></textarea>';
    document.body.append(host);
    document.body.setAttribute("leftmargin", "3");
    document.body.setAttribute("marginheight", "4");
    const read = (
      selector: string,
      names: Array<string>,
    ): Array<string> | null => {
      const target = host.querySelector(selector);
      if (target == null) return null;
      const computed = getComputedStyle(target);
      return names.map((name) => computed.getPropertyValue(name));
    };
    const body = getComputedStyle(document.body);
    const seen = [
      read("table:nth-of-type(2)", ["float"]),
      read("td", ["text-align", "vertical-align"]),
      read("th", ["text-align"]),
      read("td:last-child", ["text-align"]),
      read("table", ["margin-left", "margin-right", "float"]),
      read("textarea", [
        "white-space-collapse",
        "text-wrap-mode",
        "overflow-wrap",
      ]),
      read("textarea:last-of-type", [
        "white-space-collapse",
        "text-wrap-mode",
        "overflow-wrap",
      ]),
      [body.marginLeft, body.marginRight, body.marginTop, body.marginBottom],
    ];
    document.body.removeAttribute("leftmargin");
    document.body.removeAttribute("marginheight");
    host.remove();
    return seen;
  },
  propertyRuleLastDescriptor() {
    const style = document.createElement("style");
    style.textContent =
      '@property --a { syntax: "*"; inherits: false; initial-value: 0px; syntax: "<length>"; inherits: true; }';
    document.head.append(style);
    const text = style.sheet?.cssRules[0]?.cssText;
    style.remove();
    return text;
  },
  fontFaceWithoutSource() {
    const style = document.createElement("style");
    style.textContent =
      "@font-face { font-family: Missing; } @font-face { font-family: Empty; src: ; font-weight: 300; } .uses { font-family: Missing, Empty; }";
    document.head.append(style);
    const target = document.createElement("p");
    target.className = "uses";
    target.textContent = "Text";
    document.body.append(target);
    const rules = Array.from(
      style.sheet?.cssRules ?? [],
      (rule) => rule.cssText,
    );
    const face = style.sheet?.cssRules[0] as CSSFontFaceRule;
    face.style.setProperty("src", "url(/missing.woff2)");
    const afterSet = face.cssText;
    face.style.removeProperty("src");
    const out = [
      rules,
      afterSet,
      face.cssText,
      getComputedStyle(target).fontFamily,
      target.getBoundingClientRect().height > 0,
    ];
    target.remove();
    style.remove();
    return out;
  },
  cssomStyleRule() {
    const target = document.createElement("p");
    target.className = "rule-probe";
    document.body.append(target);
    const color = (): Array<string> => {
      const computed = getComputedStyle(target);
      return [computed.color, computed.marginLeft];
    };
    const style = document.createElement("style");
    style.textContent =
      ".rule-probe { color: rgb(1, 2, 3); margin-left: 4px !important; }";
    document.head.append(style);
    const rule = style.sheet?.cssRules[0] as CSSStyleRule;
    const out: Array<unknown> = [
      color(),
      rule.selectorText,
      rule.style.color,
      rule.style.getPropertyValue("margin-left"),
      rule.style.getPropertyPriority("margin-left"),
      rule.style.length,
      rule.style.cssText,
      rule.style.parentRule === rule,
    ];
    rule.style.color = "rgb(4, 5, 6)";
    out.push(color(), rule.cssText);
    rule.style.setProperty("margin-left", "7px");
    rule.style.setProperty("padding-top", "1px", "important");
    out.push(color(), rule.cssText);
    rule.style.removeProperty("color");
    out.push(color(), rule.style.length);
    rule.style.cssText = "color: rgb(8, 9, 10)";
    out.push(color(), rule.cssText, style.textContent);
    rule.selectorText = ".other-probe";
    out.push(color(), rule.selectorText);
    rule.selectorText = "p.rule-probe";
    out.push(color(), rule.cssText);
    style.remove();
    target.remove();
    return out;
  },
  cssomInsertDelete() {
    const target = document.createElement("p");
    target.className = "insert-probe";
    document.body.append(target);
    const color = (): string => getComputedStyle(target).color;
    const style = document.createElement("style");
    style.textContent = ".insert-probe { color: rgb(1, 1, 1); }";
    document.head.append(style);
    const sheet = style.sheet!;
    const attempt = (run: () => unknown): unknown => {
      try {
        return run();
      } catch (error) {
        return (error as Error).name;
      }
    };
    const out: Array<unknown> = [
      color(),
      sheet.insertRule(".insert-probe { color: rgb(2, 2, 2); }", 1),
      color(),
      sheet.insertRule(".insert-probe { color: rgb(3, 3, 3); }"),
      color(),
      sheet.cssRules.length,
      attempt(() => sheet.insertRule(".x { color: red; }", 9)),
      attempt(() => sheet.insertRule("not a rule", 0)),
      attempt(() => sheet.insertRule(".a {} .b {}", 0)),
      attempt(() => sheet.insertRule("@import url(x.css);", 1)),
      attempt(() => sheet.deleteRule(9)),
      attempt(() => sheet.deleteRule(-1)),
    ];
    sheet.deleteRule(2);
    out.push(color(), sheet.cssRules.length);
    const index = sheet.insertRule(
      "@media (min-width: 1px) { .insert-probe { color: rgb(4, 4, 4); } }",
      sheet.cssRules.length,
    );
    out.push(index, color());
    const media = sheet.cssRules[index] as CSSMediaRule;
    out.push(
      media.insertRule(".insert-probe { color: rgb(5, 5, 5); }", 1),
      color(),
      media.cssRules.length,
      attempt(() => media.insertRule(".x { color: red; }", 7)),
      attempt(() => media.deleteRule(7)),
    );
    media.deleteRule(1);
    out.push(color(), media.cssText);
    sheet.deleteRule(index);
    out.push(color(), sheet.cssRules.length);
    style.remove();
    target.remove();
    return out;
  },
  cssomMediaKeyframes() {
    const target = document.createElement("p");
    target.className = "media-probe";
    document.body.append(target);
    const color = (): string => getComputedStyle(target).color;
    const style = document.createElement("style");
    style.textContent =
      "@media (max-width: 1px) { .media-probe { color: rgb(1, 2, 3); } } @keyframes probe-spin { 0% { opacity: 0; } 100% { opacity: 1; } }";
    document.head.append(style);
    const sheet = style.sheet!;
    const media = sheet.cssRules[0] as CSSMediaRule;
    const keyframes = sheet.cssRules[1] as CSSKeyframesRule;
    const out: Array<unknown> = [
      color(),
      media.media.mediaText,
      media.conditionText,
      media.media.length,
      media.media instanceof MediaList,
    ];
    media.media.mediaText = "(min-width: 1px)";
    out.push(color(), media.cssText);
    media.media.appendMedium("print");
    out.push(media.media.mediaText, color());
    media.media.deleteMedium("(min-width: 1px)");
    out.push(media.media.mediaText, color());
    out.push(
      keyframes.name,
      keyframes.cssRules.length,
      keyframes.findRule("100%")?.cssText,
      (keyframes.cssRules[0] as CSSKeyframeRule).keyText,
      (keyframes.cssRules[0] as CSSKeyframeRule).style.opacity,
    );
    keyframes.appendRule("50% { opacity: 0.5; }");
    out.push(keyframes.cssRules.length, keyframes.cssText);
    keyframes.deleteRule("0%");
    out.push(keyframes.cssRules.length);
    keyframes.name = "probe-turn";
    out.push(keyframes.cssText);
    style.remove();
    target.remove();
    return out;
  },
  cssomDisabled() {
    const target = document.createElement("p");
    target.className = "disabled-probe";
    document.body.append(target);
    const color = (): string => getComputedStyle(target).color;
    const style = document.createElement("style");
    style.textContent = ".disabled-probe { color: rgb(1, 2, 3); }";
    document.head.append(style);
    const sheet = style.sheet!;
    const out: Array<unknown> = [color(), sheet.disabled];
    sheet.disabled = true;
    out.push(color(), sheet.disabled, document.styleSheets.length > 0);
    sheet.disabled = false;
    out.push(color());
    const adopted = new CSSStyleSheet({ disabled: true });
    adopted.replaceSync(".disabled-probe { color: rgb(4, 5, 6); }");
    document.adoptedStyleSheets = [adopted];
    out.push(color(), adopted.disabled);
    adopted.disabled = false;
    out.push(color());
    document.adoptedStyleSheets = [];
    style.remove();
    target.remove();
    return out;
  },
  async cssomReplace() {
    const target = document.createElement("p");
    target.className = "replace-probe";
    document.body.append(target);
    const color = (): string => getComputedStyle(target).color;
    const sheet = new CSSStyleSheet({ media: "screen, print" });
    const out: Array<unknown> = [
      sheet.cssRules.length,
      sheet.ownerNode,
      sheet.href,
      sheet.title,
      sheet.ownerRule,
      sheet.parentStyleSheet,
      sheet.type,
      sheet.media.mediaText,
      sheet.disabled,
      "replace" in CSSStyleSheet.prototype,
      "adoptedStyleSheets" in Document.prototype,
    ];
    sheet.replaceSync(
      '@import url("x.css"); .replace-probe { color: rgb(1, 2, 3); } .other { color: red; }',
    );
    out.push(sheet.cssRules.length, sheet.cssRules[0]?.cssText);
    document.adoptedStyleSheets = [sheet];
    out.push(color());
    const promise = sheet.replace(".replace-probe { color: rgb(4, 5, 6); }");
    out.push(sheet.cssRules.length, color());
    out.push((await promise) === sheet, color());
    const style = document.createElement("style");
    style.textContent = ".x { color: red; }";
    document.head.append(style);
    const owned = style.sheet!;
    try {
      owned.replaceSync(".x { color: blue; }");
    } catch (error) {
      out.push((error as Error).name);
    }
    try {
      await owned.replace(".x { color: blue; }");
      out.push("resolved");
    } catch (error) {
      out.push((error as Error).name);
    }
    try {
      sheet.insertRule("@import url(y.css);", 0);
    } catch (error) {
      out.push((error as Error).name);
    }
    document.adoptedStyleSheets = [];
    out.push(color());
    style.remove();
    target.remove();
    return out;
  },
  cssomStyleSheets() {
    const target = document.createElement("p");
    target.className = "list-probe";
    document.body.append(target);
    const color = (): string => getComputedStyle(target).color;
    const before = document.styleSheets.length;
    const first = document.createElement("style");
    first.textContent = ".list-probe { color: rgb(1, 1, 1); }";
    first.title = "first";
    first.media = "screen";
    document.body.append(first);
    const second = document.createElement("style");
    second.textContent = ".list-probe { color: rgb(2, 2, 2); }";
    document.head.append(second);
    const list = document.styleSheets;
    const firstSheet = first.sheet;
    const out: Array<unknown> = [
      list.length - before,
      list === document.styleSheets,
      list instanceof StyleSheetList,
      list[before] === second.sheet,
      list.item(before + 1) === first.sheet,
      [...list].includes(first.sheet!),
      color(),
      firstSheet === first.sheet,
      first.sheet?.ownerNode === first,
      first.sheet?.title,
      second.sheet?.title,
      first.sheet?.media.mediaText,
      first.sheet?.href,
      first.sheet?.type,
      first.sheet instanceof CSSStyleSheet,
      first.sheet instanceof StyleSheet,
      Reflect.get(document.createElement("div"), "sheet"),
    ];
    const old = first.sheet;
    first.textContent = ".list-probe { color: rgb(3, 3, 3); }";
    out.push(old === first.sheet, old?.ownerNode, color());
    first.media = "print";
    out.push(first.sheet?.media.mediaText, color());
    first.removeAttribute("media");
    document.head.prepend(first);
    out.push(document.styleSheets[before] === first.sheet, color());
    const kept = second.sheet;
    second.remove();
    out.push(
      second.sheet,
      kept?.ownerNode,
      document.styleSheets.length - before,
      color(),
    );
    const typed = document.createElement("style");
    typed.setAttribute("type", "text/plain");
    typed.textContent = ".list-probe { color: rgb(9, 9, 9); }";
    document.head.append(typed);
    out.push(typed.sheet, color(), document.styleSheets.length - before);
    typed.remove();
    first.remove();
    target.remove();
    return out;
  },
  cssomAdoptedOrder() {
    const target = document.createElement("p");
    target.className = "order-probe";
    document.body.append(target);
    const color = (): string => getComputedStyle(target).color;
    const adopted = new CSSStyleSheet();
    adopted.replaceSync(".order-probe { color: rgb(1, 1, 1); }");
    const other = new CSSStyleSheet();
    other.replaceSync(".order-probe { color: rgb(2, 2, 2); }");
    const array = document.adoptedStyleSheets;
    document.adoptedStyleSheets = [adopted];
    const style = document.createElement("style");
    style.textContent = ".order-probe { color: rgb(3, 3, 3); }";
    document.head.append(style);
    const out: Array<unknown> = [
      color(),
      array === document.adoptedStyleSheets,
      Array.isArray(document.adoptedStyleSheets),
    ];
    document.adoptedStyleSheets.push(other);
    out.push(color());
    document.adoptedStyleSheets = [other, adopted];
    out.push(color());
    adopted.insertRule(".order-probe { color: rgb(4, 4, 4); }", 1);
    out.push(color());
    other.cssRules[0] &&
      ((other.cssRules[0] as CSSStyleRule).style.color = "rgb(5, 5, 5)");
    document.adoptedStyleSheets = [adopted, other];
    out.push(color());
    try {
      document.adoptedStyleSheets = [style.sheet!];
    } catch (error) {
      out.push((error as Error).name);
    }
    try {
      document.adoptedStyleSheets.push({} as CSSStyleSheet);
    } catch (error) {
      out.push((error as Error).name);
    }
    out.push(document.adoptedStyleSheets.length);
    document.adoptedStyleSheets.splice(1, 1);
    out.push(document.adoptedStyleSheets.length, color());
    document.adoptedStyleSheets = [];
    out.push(color());
    style.remove();
    out.push(color());
    target.remove();
    return out;
  },
  async cssomLink() {
    const target = document.createElement("p");
    target.className = "link-probe";
    document.body.append(target);
    const color = (): string => getComputedStyle(target).color;
    const before = document.styleSheets.length;
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = `data:text/css,${encodeURIComponent(".link-probe { color: rgb(1, 2, 3); }")}`;
    const loaded = new Promise<string>((resolve) => {
      link.addEventListener("load", () => {
        resolve("load");
      });
      link.addEventListener("error", () => {
        resolve("error");
      });
    });
    document.head.append(link);
    const out: Array<unknown> = [link.sheet != null, color(), await loaded];
    const sheet = link.sheet!;
    out.push(
      color(),
      sheet.href === link.href,
      sheet.ownerNode === link,
      sheet.cssRules[0]?.cssText,
      document.styleSheets.length - before,
    );
    (sheet.cssRules[0] as CSSStyleRule).style.color = "rgb(4, 5, 6)";
    out.push(color());
    link.remove();
    out.push(link.sheet, document.styleSheets.length - before, color());
    target.remove();
    return out;
  },
  cssomSelectors() {
    const sheet = new CSSStyleSheet();
    const selectors = [
      ".a>.b",
      ".a  ~ .b+c",
      "a[href='x']",
      "a[ data-x = y i ]",
      ".a,.b",
      "li:nth-child(2n+1)",
      ".a \n .b",
      "*",
      ":is(.a, .b) > p",
      'input[type="text"]::placeholder',
    ];
    return selectors.map((selector) => {
      sheet.insertRule(`${selector} { color: red; }`, 0);
      const rule = sheet.cssRules[0] as CSSStyleRule;
      return [rule.selectorText, rule.cssText];
    });
  },
  cssomInJs() {
    const target = document.createElement("p");
    target.className = "in-js-probe";
    document.body.append(target);
    const color = (): string => getComputedStyle(target).color;
    const tag = document.createElement("style");
    tag.setAttribute("data-styled", "active");
    document.head.append(tag);
    tag.append(document.createTextNode(""));
    const sheet =
      tag.sheet ??
      [...document.styleSheets].find(
        (candidate) => candidate.ownerNode === tag,
      );
    if (sheet == null) return "no sheet";
    sheet.insertRule(".in-js-probe { color: rgb(1, 2, 3); }", 0);
    sheet.insertRule(".in-js-probe:hover { color: red; }", 1);
    const out: Array<unknown> = [
      color(),
      sheet.cssRules[0]?.cssText,
      sheet.cssRules.length,
      tag.textContent,
    ];
    sheet.insertRule(".in-js-probe { color: rgb(4, 5, 6); }", 2);
    out.push(color());
    sheet.deleteRule(2);
    sheet.deleteRule(0);
    out.push(color(), sheet.cssRules.length);
    tag.remove();
    target.remove();
    return out;
  },
  selectorMatching() {
    const detached = document.createElement("section");
    detached.innerHTML = '<p class="a"><b>x</b></p>';
    const bold = detached.querySelector("b");
    const error = (run: () => unknown): string => {
      try {
        run();
        return "no error";
      } catch (error_) {
        return error_ instanceof DOMException
          ? `${error_.name}: ${error_.message}`
          : String(error_);
      }
    };
    return [
      document.documentElement.matches("html"),
      document.documentElement.matches(":root"),
      document.body.closest("html") === document.documentElement,
      document.querySelector("html") === document.documentElement,
      document.querySelectorAll("html, body").length,
      detached.matches("section"),
      bold?.matches("section .a > b"),
      bold?.closest("section") === detached,
      error(() => document.body.matches("##")),
      error(() => document.body.closest("##")),
      error(() => document.querySelector("##")),
      error(() => document.body.querySelectorAll("##")),
      error(() => document.createDocumentFragment().querySelector("##")),
    ];
  },
  hierarchyErrors() {
    const text = document.createTextNode("a");
    const out: Array<string> = [];
    for (const run of [
      () => text.appendChild(document.createElement("b")),
      () => text.insertBefore(document.createElement("b"), null),
      () => text.removeChild(document.createElement("b")),
      () =>
        text.replaceChild(
          document.createElement("b"),
          document.createElement("i"),
        ),
    ])
      try {
        run();
        out.push("no error");
      } catch (error) {
        out.push(
          error instanceof DOMException
            ? `${error.name}: ${error.message}`
            : String(error),
        );
      }
    return out;
  },
  internalsReferences() {
    const out: Record<string, unknown> = {};
    class Referring extends HTMLElement {
      internals = this.attachInternals();
    }
    customElements.define("x-referring", Referring);
    const element = document.createElement("x-referring") as Referring;
    const label = document.createElement("span");
    document.body.append(label, element);
    const { internals } = element;
    out.initial = [
      internals.ariaLabelledByElements,
      internals.ariaActiveDescendantElement,
    ];
    internals.ariaLabelledByElements = [label];
    const first = internals.ariaLabelledByElements;
    out.set = [
      first.length,
      first === internals.ariaLabelledByElements,
      Object.isFrozen(first),
      element.getAttribute("aria-labelledby"),
      element.ariaLabelledByElements,
    ];
    label.remove();
    out.removed = internals.ariaLabelledByElements.length;
    internals.ariaActiveDescendantElement = label;
    out.active = internals.ariaActiveDescendantElement === label;
    const errors: Array<string> = [];
    for (const value of [5, {}, [5]])
      try {
        Reflect.set(internals, "ariaDescribedByElements", value);
      } catch (error) {
        errors.push(String(error));
      }
    try {
      Reflect.set(internals, "ariaActiveDescendantElement", 5);
    } catch (error) {
      errors.push(String(error));
    }
    out.errors = errors;
    internals.ariaLabelledByElements = null;
    out.cleared = internals.ariaLabelledByElements;
    const descriptor = Object.getOwnPropertyDescriptor(
      ElementInternals.prototype,
      "ariaControlsElements",
    );
    out.descriptor = [
      typeof descriptor?.get,
      typeof descriptor?.set,
      descriptor?.enumerable,
      descriptor?.configurable,
    ];
    element.remove();
    return out;
  },

  registryInitialize() {
    const initialize: unknown = Reflect.get(
      CustomElementRegistry.prototype,
      "initialize",
    );
    if (typeof initialize !== "function") return "missing";
    const out: Array<unknown> = [initialize.length, initialize.name];
    const template = document.createElement("template");
    template.innerHTML = "<x-initialized></x-initialized>";
    const parsed = new DOMParser().parseFromString("<p></p>", "text/html");
    for (const value of [
      document,
      document.body,
      document.createElement("div"),
      document.createTextNode("t"),
      template.content,
      template.content.firstChild,
      parsed,
      parsed.body,
      5,
      null,
      {},
    ])
      try {
        out.push(Reflect.apply(initialize, customElements, [value]) ?? "ok");
      } catch (error) {
        out.push(String(error));
      }
    out.push(template.content.firstElementChild?.customElementRegistry ?? null);
    return out;
  },

  async dialogs() {
    const tick = async (): Promise<void> =>
      new Promise((resolve) => setTimeout(resolve, 20));
    const out: Array<unknown> = [];
    const events: Record<string, Array<string>> = {};
    const record = (event: Event): void => {
      const toggle = event as ToggleEvent;
      (events[event.type] ??= []).push(
        `${toggle.oldState}>${toggle.newState}:${event.cancelable}:${event.isTrusted}`,
      );
    };
    const error = (run: () => unknown): string => {
      try {
        run();
        return "no error";
      } catch (error_) {
        return error_ instanceof Error ? error_.name : "thrown";
      }
    };
    const outside = document.createElement("button");
    outside.id = "dialog-outside";
    document.body.append(outside);
    const dialog = document.createElement("dialog");
    dialog.innerHTML =
      '<button id="dialog-a">a</button><input id="dialog-b" autofocus>';
    document.body.append(dialog);
    for (const type of ["beforetoggle", "toggle", "close", "cancel"])
      dialog.addEventListener(type, record);
    const closed = async (): Promise<void> =>
      new Promise((resolve) => {
        dialog.addEventListener(
          "close",
          () => {
            setTimeout(resolve, 0);
          },
          { once: true },
        );
      });
    outside.focus();
    out.push(dialog.closedBy, dialog.returnValue, typeof dialog.requestClose);
    dialog.showModal();
    out.push(
      document.activeElement?.id,
      dialog.open,
      dialog.matches(":modal"),
      dialog.matches(":open"),
      outside.matches(":modal"),
      dialog.closedBy,
      error(() => dialog.show()),
    );
    outside.focus();
    out.push(document.activeElement?.id);
    const requested = closed();
    dialog.requestClose("rc");
    out.push(dialog.open, dialog.returnValue, document.activeElement?.id);
    await requested;
    dialog.show();
    out.push(
      document.activeElement?.id,
      dialog.matches(":modal"),
      error(() => dialog.showModal()),
    );
    const shut = closed();
    dialog.close("v");
    out.push(dialog.returnValue);
    await shut;
    const cancelable = document.createElement("dialog");
    document.body.append(cancelable);
    cancelable.addEventListener("cancel", (event) => event.preventDefault());
    cancelable.showModal();
    cancelable.requestClose();
    out.push(cancelable.open);
    cancelable.close();
    const empty = document.createElement("dialog");
    empty.innerHTML = "<p>text</p>";
    document.body.append(empty);
    outside.focus();
    empty.showModal();
    out.push(document.activeElement === empty);
    empty.close();
    out.push(document.activeElement?.id);
    const first = document.createElement("dialog");
    first.innerHTML =
      '<span tabindex="0" id="dialog-s">s</span><button>b</button>';
    document.body.append(first);
    first.showModal();
    out.push(document.activeElement?.id);
    first.remove();
    out.push(first.open, first.matches(":modal"), outside.matches(":modal"));
    const detached = document.createElement("dialog");
    out.push(error(() => detached.showModal()));
    await tick();
    out.push(events);
    for (const element of [outside, dialog, cancelable, empty])
      element.remove();
    return out;
  },
  async popovers() {
    const tick = async (): Promise<void> =>
      new Promise((resolve) => setTimeout(resolve, 20));
    const out: Array<unknown> = [];
    const events: Array<string> = [];
    const error = (run: () => unknown): string => {
      try {
        run();
        return "no error";
      } catch (error_) {
        return error_ instanceof Error ? error_.name : "thrown";
      }
    };
    const popover = document.createElement("div");
    popover.innerHTML = '<button autofocus id="popover-focus">p</button>';
    document.body.append(popover);
    out.push(popover.popover, popover.matches(":popover-open"));
    popover.popover = "";
    out.push(popover.popover, popover.getAttribute("popover"));
    popover.setAttribute("popover", "bogus");
    out.push(popover.popover);
    popover.setAttribute("popover", "HINT");
    out.push(popover.popover);
    popover.popover = "auto";
    for (const type of ["beforetoggle", "toggle"])
      popover.addEventListener(type, (event) => {
        const toggle = event as ToggleEvent;
        events.push(
          `${type}:${toggle.oldState}>${toggle.newState}:${event.cancelable}`,
        );
      });
    popover.showPopover();
    out.push(
      popover.matches(":popover-open"),
      popover.matches(":open"),
      document.activeElement?.id,
      error(() => popover.showPopover()),
    );
    popover.hidePopover();
    out.push(
      error(() => popover.hidePopover()),
      document.activeElement?.id,
    );
    out.push(
      popover.togglePopover(),
      popover.togglePopover(),
      popover.togglePopover(true),
      popover.togglePopover({ force: true }),
    );
    popover.hidePopover();
    const plain = document.createElement("div");
    out.push(
      error(() => plain.showPopover()),
      error(() => plain.hidePopover()),
    );
    const loose = document.createElement("div");
    loose.popover = "auto";
    out.push(
      error(() => loose.showPopover()),
      error(() => loose.togglePopover()),
    );
    const outer = document.createElement("div");
    outer.popover = "auto";
    outer.innerHTML =
      '<div popover id="popover-inner">x</div><button popovertarget="popover-inner" id="popover-invoker">i</button>';
    document.body.append(outer);
    const inner = outer.querySelector<HTMLElement>("#popover-inner")!;
    const invoker = outer.querySelector<HTMLButtonElement>("#popover-invoker")!;
    const sibling = document.createElement("div");
    sibling.popover = "auto";
    document.body.append(sibling);
    out.push(
      invoker.popoverTargetElement === inner,
      invoker.popoverTargetAction,
    );
    outer.showPopover();
    invoker.click();
    out.push(outer.matches(":popover-open"), inner.matches(":popover-open"));
    sibling.showPopover();
    out.push(
      outer.matches(":popover-open"),
      inner.matches(":popover-open"),
      sibling.matches(":popover-open"),
    );
    const manual = document.createElement("div");
    manual.popover = "manual";
    document.body.append(manual);
    manual.showPopover();
    outer.showPopover();
    out.push(manual.matches(":popover-open"), sibling.matches(":popover-open"));
    invoker.click();
    invoker.click();
    out.push(inner.matches(":popover-open"));
    invoker.popoverTargetAction = "show";
    invoker.click();
    invoker.click();
    out.push(
      inner.matches(":popover-open"),
      invoker.getAttribute("popovertargetaction"),
    );
    invoker.popoverTargetAction = "hide";
    invoker.click();
    out.push(inner.matches(":popover-open"));
    const vetoed = document.createElement("div");
    vetoed.popover = "auto";
    document.body.append(vetoed);
    vetoed.addEventListener("beforetoggle", (event) => {
      if (event.newState === "open") event.preventDefault();
    });
    vetoed.showPopover();
    out.push(vetoed.matches(":popover-open"));
    const dialog = document.createElement("dialog");
    dialog.popover = "auto";
    document.body.append(dialog);
    dialog.showPopover();
    out.push(
      error(() => dialog.showModal()),
      error(() => dialog.show()),
      getComputedStyle(dialog).display,
    );
    dialog.hidePopover();
    out.push(getComputedStyle(dialog).display);
    dialog.show();
    out.push(error(() => dialog.showPopover()));
    dialog.close();
    outer.showPopover();
    outer.remove();
    out.push(outer.matches(":popover-open"));
    manual.hidePopover();
    const toggled = new ToggleEvent("toggle", { oldState: "a", newState: "b" });
    out.push(toggled.oldState, toggled.newState, toggled instanceof Event);
    await tick();
    out.push(events);
    for (const element of [popover, sibling, manual, vetoed, dialog])
      element.remove();
    return out;
  },
  dialogForms() {
    const out: Array<unknown> = [];
    const dialog = document.createElement("dialog");
    dialog.innerHTML =
      '<form method="dialog"><button name="n" value="ok">ok</button><button value="no" formmethod="dialog" id="dialog-no">no</button></form><form><button formmethod="dialog" value="alt" id="dialog-alt">alt</button></form>';
    document.body.append(dialog);
    dialog.show();
    dialog.querySelector("button")?.click();
    out.push(dialog.open, dialog.returnValue);
    dialog.show();
    dialog.querySelector<HTMLButtonElement>("#dialog-alt")?.click();
    out.push(dialog.open, dialog.returnValue);
    dialog.returnValue = "set";
    out.push(dialog.returnValue);
    dialog.open = true;
    out.push(dialog.open, dialog.matches(":modal"));
    dialog.open = false;
    out.push(dialog.open);
    dialog.remove();
    return out;
  },
  async detachedNodes() {
    const settle = async (): Promise<void> => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    };
    const out: Array<unknown> = [];
    const host = document.createElement("div");
    host.className = "detached-host";
    document.body.append(host);
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = '<input id="a_response" class="field"><p><b>bold</b></p>';
    const paragraph = document.createElement("section");
    paragraph.innerHTML = "<span>one</span><span>two</span>";
    document.body.append(paragraph);
    host.remove();
    paragraph.remove();
    await settle();
    const input = root.querySelector("input");
    out.push(
      host.isConnected,
      host.matches(".detached-host"),
      input?.matches("input.field"),
      root.querySelector("b")?.closest("p")?.localName,
      root.querySelectorAll("input#a_response, input#a_g_response").length,
      root.querySelectorAll("#a_response, #b").length,
      root.querySelectorAll("input, p").length,
      paragraph.querySelectorAll("span:last-child").length,
      paragraph.getHTML(),
      paragraph.textContent,
    );
    document.body.append(host);
    out.push(
      host.isConnected,
      getComputedStyle(root.querySelector("b") as Element).fontWeight,
    );
    host.remove();
    await settle();
    document.body.append(paragraph);
    out.push(paragraph.isConnected, paragraph.children.length);
    paragraph.remove();
    const fragment = document.createDocumentFragment();
    fragment.append(document.createElement("p"));
    await settle();
    out.push(fragment.querySelectorAll("p, div").length);
    return out;
  },
  shrunkScrollOffsets() {
    const box = document.createElement("div");
    box.style.cssText = "width: 100px; height: 50px; overflow: auto";
    const content = document.createElement("div");
    content.style.cssText = "width: 300px; height: 300px";
    box.append(content);
    document.body.append(box);
    box.scrollTo(150, 200);
    const scrolled = [box.scrollLeft, box.scrollTop];
    content.style.height = "120px";
    const shrunk = [box.scrollLeft, box.scrollTop];
    content.remove();
    const emptied = [box.scrollLeft, box.scrollTop];
    box.remove();
    return [scrolled, shrunk, emptied];
  },
  async rects() {
    const box = document.createElement("div");
    box.style.cssText =
      "position: absolute; left: 10px; top: 20px; width: 30px; height: 40px";
    document.body.append(box);
    const describe = (value: object | null): Array<unknown> =>
      value == null
        ? ["null"]
        : [
            Object.prototype.toString.call(value),
            value instanceof DOMRect,
            value instanceof DOMRectReadOnly,
            JSON.stringify(value),
            Object.keys(value),
          ];
    const range = document.createRange();
    range.selectNode(box);
    const entry = await new Promise<IntersectionObserverEntry | null>(
      (resolve) => {
        const observer = new IntersectionObserver(([first]) => {
          observer.disconnect();
          resolve(first ?? null);
        });
        observer.observe(box);
        setTimeout(resolve, 1000, null);
      },
    );
    const list = box.getClientRects();
    const made = new DOMRect(5, 6, -7, -8);
    Reflect.set(made, "x", "9");
    Reflect.set(made, "height", null);
    const fixed = DOMRectReadOnly.fromRect({ x: 1, width: 2 });
    const detached = document.createElement("div").getClientRects();
    const out = [
      describe(box.getBoundingClientRect()),
      describe(list),
      list.length,
      list.item(0) === list[0],
      list.item(-1),
      [...list].length,
      describe(range.getBoundingClientRect()),
      describe(range.getClientRects()),
      describe(entry?.boundingClientRect ?? null),
      describe(entry?.intersectionRect ?? null),
      describe(entry?.rootBounds ?? null),
      describe(made),
      Reflect.set(fixed, "x", 4),
      describe(fixed),
      describe(DOMRect.fromRect()),
      detached.length,
      describe(detached),
    ];
    box.remove();
    return out;
  },

  scrollAnchoring() {
    const scroller = (): HTMLDivElement => {
      const box = document.createElement("div");
      box.style.cssText = "height: 100px; width: 100px; overflow: auto";
      box.innerHTML = Array.from(
        { length: 10 },
        (_, index) => `<p style="height: 50px; margin: 0">${index}</p>`,
      ).join("");
      document.body.append(box);
      return box;
    };
    const block = (height: number): HTMLDivElement => {
      const element = document.createElement("div");
      element.style.height = `${height}px`;
      return element;
    };
    const out: Array<unknown> = [];
    const box = scroller();
    box.scrollTop = 120;
    box.prepend(block(30));
    out.push(box.scrollTop);
    box.firstElementChild?.remove();
    out.push(box.scrollTop);
    box.append(block(40));
    out.push(box.scrollTop);
    const third = box.children[2] as HTMLElement;
    third.style.height = "80px";
    out.push(box.scrollTop);
    box.style.paddingTop = "10px";
    out.push(box.scrollTop);
    box.remove();
    const top = scroller();
    top.prepend(block(30));
    out.push(top.scrollTop);
    top.remove();
    const none = scroller();
    none.style.overflowAnchor = "none";
    none.scrollTop = 120;
    none.prepend(block(30));
    out.push(none.scrollTop);
    none.remove();
    const skipped = scroller();
    skipped.scrollTop = 120;
    (skipped.children[2] as HTMLElement).style.overflowAnchor = "none";
    skipped.prepend(block(20));
    out.push(skipped.scrollTop);
    skipped.remove();
    const wrapped = document.createElement("div");
    wrapped.style.cssText = "height: 100px; width: 100px; overflow: auto";
    wrapped.innerHTML =
      '<div><div style="height: 200px"></div><p style="height: 50px; margin: 0">a</p><p style="height: 300px; margin: 0">b</p></div>';
    document.body.append(wrapped);
    wrapped.scrollTop = 210;
    const inner = wrapped.firstElementChild as HTMLElement;
    inner.style.paddingTop = "15px";
    out.push(wrapped.scrollTop);
    wrapped.scrollTop = 210;
    (inner.firstElementChild as HTMLElement).style.height = "230px";
    out.push(wrapped.scrollTop);
    wrapped.remove();
    const tall = block(3000);
    document.body.append(tall);
    window.scrollTo(0, 500);
    document.body.prepend(block(100));
    out.push(window.scrollY);
    document.body.firstElementChild?.remove();
    out.push(window.scrollY);
    tall.remove();
    window.scrollTo(0, 0);
    return out;
  },

  inlineRects() {
    const box = document.createElement("div");
    box.style.cssText =
      "position: absolute; left: 10px; top: 20px; width: 50px; font-size: 0";
    box.innerHTML =
      '<span><i style="display: inline-block; width: 30px; height: 10px"></i><i style="display: inline-block; width: 30px; height: 12px"></i><i style="display: inline-block; width: 15px; height: 4px"></i></span><b style="display: none"></b>';
    document.body.append(box);
    const describe = (element: Element | null): Array<Array<number>> =>
      [...(element?.getClientRects() ?? [])].map((rect) => [
        rect.x,
        rect.y,
        rect.width,
        rect.height,
      ]);
    const out = [
      describe(box.querySelector("span")),
      describe(box.querySelector("b")),
      describe(box),
    ];
    box.remove();
    return out;
  },

  selectElement() {
    const box = document.createElement("div");
    document.body.append(box);
    const out: Array<unknown> = [];
    const attempt = (run: () => unknown): unknown => {
      try {
        return run();
      } catch (error) {
        const { name, message } = error as Error;
        return `${name}: ${message}`;
      }
    };
    const state = (select: HTMLSelectElement): string =>
      `${select.selectedIndex}|${select.value}|${[...select.options].map((option) => `${option.index}${option.selected ? "*" : ""}${option.defaultSelected ? "d" : ""}`).join(",")}|${select.selectedOptions.length}|${select.length}`;
    box.innerHTML =
      '<form><select name="s"><option>  A  b </option><option value="v2" selected>Two</option><optgroup label="G"><option id="o3" label="L3">Three</option></optgroup><option disabled>Off</option></select><select name="m" multiple size="3"><option selected>X</option><option selected>Y</option></select><select name="e"></select></form>';
    const pick = <T>(list: ArrayLike<T>, index: number): T => {
      const item = list[index];
      if (item == null) throw new Error(`missing ${index}`);
      return item;
    };
    const holder = document.createElement("div");
    holder.append(new Option("Deep"));
    box.querySelector("optgroup")?.append(holder);
    const selects = box.querySelectorAll("select");
    const [one, multi, empty] = [
      pick(selects, 0),
      pick(selects, 1),
      pick(selects, 2),
    ];
    out.push(state(one), state(multi), state(empty));
    out.push(one.type, multi.type, empty.value, empty.selectedIndex);
    const [first, second, third] = [
      pick(one.options, 0),
      pick(one.options, 1),
      pick(one.options, 2),
    ];
    out.push(
      first.value,
      first.text,
      first.label,
      third.label,
      third.text,
      third.form === one.form,
    );
    out.push(
      Object.prototype.toString.call(one.options),
      Object.prototype.toString.call(one.selectedOptions),
    );
    const collection = one.options;
    out.push(
      collection === one.options,
      one.item(2)?.id,
      one.namedItem("o3")?.id,
      one.options.namedItem("o3")?.id,
    );
    first.selected = true;
    out.push(
      state(one),
      first.getAttribute("selected"),
      second.getAttribute("selected"),
    );
    second.setAttribute("selected", "");
    out.push(state(one));
    third.setAttribute("selected", "");
    out.push(state(one));
    one.value = "v2";
    out.push(state(one));
    one.value = "missing";
    out.push(state(one));
    one.selectedIndex = 2;
    out.push(state(one));
    one.selectedIndex = 7;
    out.push(state(one));
    first.selected = false;
    out.push(state(one));
    one.form?.reset();
    out.push(state(one));
    pick(multi.options, 0).selected = false;
    out.push(state(multi));
    multi.removeAttribute("multiple");
    out.push(state(multi), multi.type);
    const added = document.createElement("option");
    added.text = "New";
    added.selected = true;
    one.add(added, 1);
    out.push(state(one), added.index);
    const before = document.createElement("option");
    before.textContent = "Before";
    one.options.add(before, first);
    out.push(state(one));
    one.remove(0);
    out.push(state(one));
    one.options.remove(-1);
    out.push(state(one));
    (one.options as unknown as Record<number, unknown>)[1] = null;
    out.push(state(one));
    const swapped = new Option("Swap", "sw", true, false);
    one.options[0] = swapped;
    out.push(state(one), swapped.defaultSelected, swapped.selected);
    one.options[8] = new Option("Far");
    out.push(state(one));
    one.length = 2;
    out.push(state(one));
    one.options.length = 4;
    out.push(state(one), one.getHTML());
    out.push(one.options.selectedIndex);
    one.options.selectedIndex = 1;
    out.push(state(one));
    const group = document.createElement("optgroup");
    out.push(
      attempt(() => one.add(group)),
      state(one),
      attempt(() =>
        one.add(document.createElement("div") as unknown as HTMLOptionElement),
      ),
      attempt(() => one.add(new Option("x"), group)),
      attempt(() => {
        (one.options as unknown as Record<number, unknown>)[0] = "text";
      }),
      attempt(() => one.add(one as unknown as HTMLOptionElement)),
    );
    const lone = new Option("Lone", "l", false, true);
    out.push(lone.index, lone.selected, lone.form, lone.outerHTML);
    box.remove();
    return out;
  },

  controlValues() {
    const types = [
      "text",
      "search",
      "email",
      "url",
      "tel",
      "password",
      "number",
      "range",
      "color",
      "date",
      "time",
      "datetime-local",
      "month",
      "week",
      "checkbox",
      "radio",
      "hidden",
      "submit",
      "reset",
      "button",
      "image",
      "bogus",
    ];
    const samples = [
      " a\nb\r ",
      "#ABCDEF",
      "#abc",
      "red",
      "12",
      " 12 ",
      "1e2",
      "-5",
      "150",
      "2020-01-02",
      "13:45:30.500",
      "2020-01-02T03:04",
      "2020-02",
      "2020-W07",
      "",
    ];
    const out: Array<unknown> = types.map((type) => {
      const input = document.createElement("input");
      input.type = type;
      return [
        type,
        input.type,
        input.value,
        ...samples.map((sample) => {
          input.value = sample;
          return input.value;
        }),
      ];
    });
    const ranges: Array<Record<string, string>> = [
      {},
      { min: "10", max: "20" },
      { min: "0", max: "10", step: "3", value: "10" },
      { min: "0", max: "10", step: "3", value: "x" },
      { min: "5", max: "1" },
      { min: "5", max: "1", value: "8" },
      { min: "0", max: "1", step: "0.1", value: "0.25" },
      { min: "-10", max: "-2" },
      { step: "any", value: "33.3" },
      { min: "2", step: "5", value: "100" },
    ];
    const parser = document.createElement("div");
    for (const attributes of ranges) {
      parser.innerHTML = `<input type="range" ${Object.entries(attributes)
        .map(([name, value]) => `${name}="${value}"`)
        .join(" ")}>`;
      const input = parser.firstChild as HTMLInputElement;
      out.push([input.value, input.valueAsNumber]);
    }
    const change = document.createElement("input");
    change.value = " x@y.z\n";
    const seen: Array<unknown> = [change.value];
    for (const type of ["email", "number", "text", "color", "text"]) {
      change.type = type;
      seen.push(change.value);
    }
    out.push(seen);
    const area = document.createElement("textarea");
    area.value = "a\r\nb\rc";
    out.push([area.value, area.value.length, area.textLength, area.type]);
    return out;
  },
  controlDefaults() {
    const form = document.createElement("form");
    form.innerHTML =
      '<input name=a value="start"><input name=b type=checkbox checked><input name=c type=checkbox><input name=d type=radio value=1 checked><input name=d type=radio value=2><input name=e type=hidden value=h><textarea name=f>area</textarea><input name=g type=range value=30><input name=h type=color value="#00FF00"><output name=i>out</output>';
    document.body.append(form);
    type Control = HTMLInputElement & HTMLOutputElement;
    const [a, b, c, d1, d2, e, f, g, h, i] = [...form.elements] as [
      Control,
      Control,
      Control,
      Control,
      Control,
      Control,
      Control,
      Control,
      Control,
      Control,
    ];
    const snapshot = (): Array<unknown> =>
      [a, b, c, d1, d2, e, f, g, h, i].map((element) => [
        element.value,
        element.defaultValue,
        element.getAttribute("value"),
        element.checked,
        element.defaultChecked,
        element.hasAttribute("checked"),
      ]);
    const out: Array<unknown> = [snapshot()];
    a.value = "typed";
    b.checked = false;
    c.checked = true;
    d2.checked = true;
    e.value = "hidden2";
    f.value = "changed";
    g.value = "70";
    h.value = "#123456";
    i.value = "new";
    out.push(snapshot(), i.textContent);
    a.defaultValue = "default2";
    b.defaultChecked = true;
    f.defaultValue = "area2";
    i.defaultValue = "def";
    out.push(snapshot(), i.textContent);
    const events: Array<string> = [];
    form.addEventListener("reset", (event) => {
      events.push(`${event.type}:${String(event.cancelable)}`);
    });
    form.reset();
    out.push(snapshot(), events, i.textContent);
    const fresh = document.createElement("input");
    fresh.type = "checkbox";
    fresh.defaultChecked = true;
    const freshText = document.createElement("input");
    freshText.defaultValue = "v";
    const clone = a.cloneNode() as HTMLInputElement;
    a.value = "dirty";
    const dirtyClone = a.cloneNode() as HTMLInputElement;
    out.push([
      fresh.checked,
      freshText.value,
      clone.value,
      dirtyClone.value,
      dirtyClone.defaultValue,
    ]);
    form.remove();
    return out;
  },
  numericControls() {
    const attempt = (run: () => unknown): unknown => {
      try {
        return run();
      } catch (error) {
        return (error as Error).name;
      }
    };
    const types = [
      "text",
      "number",
      "range",
      "date",
      "time",
      "datetime-local",
      "month",
      "week",
      "color",
      "checkbox",
    ];
    const out: Array<unknown> = [];
    for (const type of types) {
      const input = document.createElement("input");
      input.type = type;
      const row: Array<unknown> = [
        type,
        input.valueAsNumber,
        attempt(() => {
          input.valueAsNumber = 86_400_000 * 3 + 3_600_000;
          return input.value;
        }),
        attempt(() => {
          input.valueAsDate = new Date(Date.UTC(2021, 4, 6, 7, 8, 9));
          return input.value;
        }),
        attempt(() => input.valueAsDate?.toISOString() ?? null),
        attempt(() => {
          input.valueAsNumber = NaN;
          return input.value;
        }),
        attempt(() => {
          input.value = "";
          input.stepUp();
          return input.value;
        }),
        attempt(() => {
          input.stepUp(3);
          return input.value;
        }),
        attempt(() => {
          input.stepDown(2);
          return input.value;
        }),
      ];
      out.push(row);
    }
    const stepCases: Array<[string, Record<string, string>, number]> = [
      ["number", { min: "5" }, 1],
      ["number", { max: "-5" }, 1],
      ["number", { min: "0", max: "10", step: "3", value: "9" }, 1],
      ["number", { min: "0", max: "10", step: "3", value: "9" }, -4],
      ["number", { step: "0.1", value: "0.2" }, 1],
      ["number", { min: "1", step: "2", value: "4" }, 1],
      ["number", { min: "1", step: "2", value: "4" }, -1],
      ["number", { step: "any", value: "1" }, 1],
      ["number", { value: "1", max: "1" }, 1],
      ["number", { value: "5", max: "3" }, 1],
      ["number", { value: "5", min: "8" }, -1],
      ["range", { value: "50" }, 5],
      ["range", { min: "0", max: "10", value: "9" }, 5],
      ["date", { value: "2020-01-31" }, 1],
      ["date", { value: "2020-01-31", step: "7" }, 1],
      ["month", { value: "2020-12" }, 1],
      ["week", { value: "2020-W52" }, 2],
      ["time", { value: "23:59" }, 1],
      ["time", { value: "10:00", step: "900" }, -1],
      ["datetime-local", { value: "2020-01-01T00:00" }, -1],
    ];
    for (const [type, attributes, count] of stepCases) {
      const input = document.createElement("input");
      input.type = type;
      for (const [name, value] of Object.entries(attributes))
        input.setAttribute(name, value);
      out.push([
        type,
        attributes,
        count,
        attempt(() => {
          if (count > 0) input.stepUp(count);
          else input.stepDown(-count);
          return input.value;
        }),
      ]);
    }
    return out;
  },
  selectionSupport() {
    const attempt = (run: () => unknown): unknown => {
      try {
        return run();
      } catch (error) {
        return (error as Error).name;
      }
    };
    const types = [
      "text",
      "search",
      "url",
      "tel",
      "password",
      "email",
      "number",
      "range",
      "color",
      "date",
      "checkbox",
      "hidden",
      "submit",
      "file",
    ];
    const host = document.createElement("div");
    document.body.append(host);
    const out = types.map((type) => {
      const input = document.createElement("input");
      input.type = type;
      if (type !== "file") input.value = "hello";
      host.append(input);
      const row = [
        type,
        input.selectionStart,
        input.selectionEnd,
        attempt(() => {
          input.setSelectionRange(1, 2);
          return [input.selectionStart, input.selectionEnd];
        }),
        attempt(() => {
          input.selectionStart = 0;
          return input.selectionStart;
        }),
        attempt(() => {
          input.setRangeText("X", 0, 1);
          return input.value;
        }),
        attempt(() => {
          input.select();
          return [input.selectionStart, input.selectionEnd];
        }),
      ];
      input.blur();
      input.remove();
      return row;
    });
    host.remove();
    return out;
  },
  controlLists() {
    const host = document.createElement("div");
    host.innerHTML =
      '<input id="l1" list="dl"><input id="l2" type="range" list="dl"><input id="l3" type="checkbox" list="dl"><input id="l4" list="missing"><input id="l5" list="notalist"><input id="l6" type="hidden" list="dl"><datalist id="dl"><option value="a">A</option><option>b</option><p><option value="c" disabled></option></p></datalist><div id="notalist"></div>';
    document.body.append(host);
    const datalist = host.querySelector("datalist")!;
    const out: Array<unknown> = [...host.querySelectorAll("input")].map(
      (input) => input.list?.id ?? null,
    );
    out.push(
      datalist.options.length,
      [...datalist.options].map((option) => [
        option.value,
        option.label,
        option.text,
        option.disabled,
      ]),
      getComputedStyle(datalist).display,
      datalist instanceof HTMLDataListElement,
    );
    const input = host.querySelector<HTMLInputElement>("#l1")!;
    input.setAttribute("list", "missing");
    out.push(input.list);
    const late = document.createElement("datalist");
    late.id = "missing";
    host.append(late);
    out.push(input.list === late);
    host.remove();
    return out;
  },
  labelActivation() {
    const host = document.createElement("form");
    host.innerHTML =
      '<label id="wrap">Wrap <input id="box" type="checkbox"></label><label id="for" for="radio">For</label><input id="radio" type="radio" name="r"><label id="text" for="field">Text</label><input id="field"><label id="multi">A <input id="first" type="checkbox"><input id="second" type="checkbox"></label><label id="off" for="dis">Off</label><input id="dis" type="checkbox" disabled><label id="btn">Go <button type="button" id="b">B</button></label><label id="nested">N <span id="inner">inner</span><input id="nc" type="checkbox"></label>';
    document.body.append(host);
    const log: Array<string> = [];
    for (const type of ["click", "input", "change", "focus", "focusin"])
      host.addEventListener(
        type,
        (event) => {
          log.push(
            `${type}:${(event.target as Element).id}:${String(event.isTrusted)}`,
          );
        },
        { capture: true },
      );
    const out: Array<unknown> = [];
    for (const id of ["wrap", "for", "text", "multi", "off", "btn", "inner"]) {
      host.querySelector<HTMLElement>(`#${id}`)!.click();
      out.push([id, log.splice(0)]);
    }
    const isChecked = (id: string): boolean =>
      host.querySelector<HTMLInputElement>(`#${id}`)!.checked;
    out.push(
      ["box", "radio", "first", "second", "dis", "nc"].map((id) =>
        isChecked(id),
      ),
      document.activeElement?.id ?? null,
    );
    const labels = (id: string): Array<string> =>
      [...(host.querySelector<HTMLInputElement>(`#${id}`)!.labels ?? [])].map(
        (label) => label.id,
      );
    out.push(
      labels("box"),
      labels("radio"),
      labels("second"),
      host.querySelector<HTMLLabelElement>("#multi")!.control?.id,
      host.querySelector<HTMLLabelElement>("#for")!.htmlFor,
      host.querySelector<HTMLLabelElement>("#for")!.form === host,
      Object.hasOwn(document.createElement("div"), "labels"),
      document.createElement("input").labels?.length,
    );
    const hidden = document.createElement("input");
    hidden.type = "hidden";
    host.append(hidden);
    out.push(hidden.labels);
    const box = host.querySelector<HTMLInputElement>("#box")!;
    const prevent = (event: Event): void => {
      event.preventDefault();
    };
    box.addEventListener("click", prevent, { once: true });
    box.click();
    out.push(box.checked, log.splice(0));
    host
      .querySelector<HTMLElement>("#wrap")!
      .addEventListener("click", prevent, { once: true });
    host.querySelector<HTMLElement>("#wrap")!.click();
    out.push(box.checked, log.splice(0));
    (document.activeElement as HTMLElement | null)?.blur();
    host.remove();
    return out;
  },
  checkableEvents() {
    const host = document.createElement("form");
    host.innerHTML =
      '<input id="c" type="checkbox"><input id="r1" type="radio" name="g" checked><input id="r2" type="radio" name="g"><input id="r3" type="radio" name="other">';
    document.body.append(host);
    const log: Array<string> = [];
    for (const type of ["click", "input", "change"])
      host.addEventListener(type, (event) => {
        const target = event.target as HTMLInputElement;
        log.push(
          `${type}:${target.id}:${String(target.checked)}:${String(event.bubbles)}:${String(event.cancelable)}:${String(event.composed)}`,
        );
      });
    const [c, r1, r2, r3] = [...host.querySelectorAll("input")];
    const out: Array<unknown> = [];
    c!.click();
    out.push(log.splice(0));
    c!.checked = false;
    out.push(log.splice(0));
    c!.indeterminate = true;
    out.push(
      c!.indeterminate,
      c!.matches(":indeterminate"),
      c!.hasAttribute("indeterminate"),
    );
    c!.click();
    out.push(c!.indeterminate, c!.checked, log.splice(0));
    c!.indeterminate = true;
    c!.addEventListener("click", (event) => event.preventDefault(), {
      once: true,
    });
    c!.click();
    out.push(c!.indeterminate, c!.checked, log.splice(0));
    r2!.click();
    out.push(r1!.checked, r2!.checked, log.splice(0));
    r2!.click();
    out.push(log.splice(0));
    r3!.click();
    out.push(r2!.checked, r3!.checked, log.splice(0));
    r1!.checked = true;
    out.push(r2!.checked, host.querySelectorAll(":checked").length);
    const loose = document.createElement("input");
    loose.type = "radio";
    loose.name = "g";
    loose.checked = true;
    out.push(r1!.checked, loose.checked);
    const radio = document.createElement("input");
    radio.type = "radio";
    radio.indeterminate = true;
    out.push(
      radio.matches(":indeterminate"),
      document.createElement("progress").matches(":indeterminate"),
    );
    host.remove();
    return out;
  },
  submitControls() {
    const host = document.createElement("div");
    host.innerHTML =
      '<form id="f" action="/act" method="post"><input name="t" value="v"><button id="b1" name="go" value="1" formaction="/other" formmethod="DIALOG" formenctype="text/plain" formtarget="_blank" formnovalidate>Go</button><input id="s" type="submit" name="sub" value="Send"><input id="img" type="image" name="pic" alt="Pic"><input id="img2" type="image" alt="Nameless"><input id="rs" type="reset"><button id="plain" type="button" name="x" value="y">Plain</button><button id="weird" type="bogus">W</button></form><button id="outside" form="f" name="out" value="o">Out</button><input id="ext" form="f" name="ext" value="e">';
    document.body.append(host);
    const form = host.querySelector<HTMLFormElement>("#f")!;
    const byId = <T extends HTMLElement>(id: string): T =>
      host.querySelector<T>(`#${id}`)!;
    const b1 = byId<HTMLButtonElement>("b1");
    const s = byId<HTMLInputElement>("s");
    const out: Array<unknown> = [
      [
        new URL(b1.formAction).pathname,
        b1.formMethod,
        b1.formEnctype,
        b1.formTarget,
        b1.formNoValidate,
        b1.type,
      ],
      [
        s.formAction === document.URL,
        s.formMethod,
        s.formEnctype,
        s.formNoValidate,
        s.type,
      ],
      [
        byId<HTMLButtonElement>("weird").type,
        byId<HTMLButtonElement>("outside").form === form,
        byId<HTMLInputElement>("ext").form === form,
        form.elements.length,
        [...form.elements].map((element) => element.id || element.tagName),
      ],
    ];
    const entries = (submitter?: HTMLElement): Array<string> =>
      [...new FormData(form, submitter)].map(
        ([name, value]) => `${name}=${String(value)}`,
      );
    out.push(entries(), entries(b1), entries(s), entries(byId("img")));
    out.push(entries(byId("img2")), entries(byId("outside")));
    const attempt = (run: () => unknown): unknown => {
      try {
        return run();
      } catch (error) {
        return (error as Error).name;
      }
    };
    out.push(
      attempt(() => entries(byId("plain"))),
      attempt(() => entries(byId("rs"))),
    );
    const log: Array<unknown> = [];
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const submitter = event.submitter;
      log.push([
        event.type,
        submitter?.id ?? null,
        event instanceof SubmitEvent,
        event.bubbles,
        event.cancelable,
        event.composed,
        event.isTrusted,
        entries(submitter ?? undefined),
      ]);
    });
    form.addEventListener("formdata", (event) => {
      log.push(["formdata", event.formData.has("t")]);
    });
    form.addEventListener("reset", (event) => {
      log.push(["reset", event.isTrusted]);
    });
    b1.click();
    s.click();
    byId<HTMLInputElement>("img").click();
    byId<HTMLButtonElement>("outside").click();
    byId<HTMLButtonElement>("plain").click();
    byId<HTMLButtonElement>("weird").click();
    byId<HTMLInputElement>("rs").click();
    form.requestSubmit();
    form.requestSubmit(s);
    out.push(log.splice(0));
    out.push(
      attempt(() => {
        form.requestSubmit(byId("plain"));
      }),
      attempt(() => {
        form.requestSubmit(byId("t"));
      }),
    );
    host.remove();
    return out;
  },
  outputElement() {
    const form = document.createElement("form");
    form.innerHTML =
      '<output id="o" for="a  b a" name="res">1<b>2</b></output><input id="a" name="a">';
    document.body.append(form);
    const output = form.querySelector("output")!;
    const out: Array<unknown> = [
      output.value,
      output.defaultValue,
      String(output.htmlFor),
      output.htmlFor.length,
      output.type,
      output.name,
      output.form === form,
      output.willValidate,
      output.labels.length,
      [...new FormData(form).keys()],
    ];
    output.value = "x";
    out.push(output.value, output.defaultValue, output.getHTML());
    output.htmlFor.add("c");
    out.push(output.getAttribute("for"));
    output.defaultValue = "d";
    out.push(output.value, output.defaultValue, output.textContent);
    form.reset();
    out.push(output.value, output.defaultValue, output.textContent);
    output.defaultValue = "e";
    out.push(output.value, output.textContent);
    output.textContent = "t";
    out.push(output.value, output.defaultValue);
    Reflect.set(output, "htmlFor", "z");
    out.push(output.getAttribute("for"));
    form.remove();
    return out;
  },
  meterProgress() {
    const host = document.createElement("div");
    host.innerHTML =
      '<progress id="p1"></progress><progress id="p2" value="3" max="4"></progress><progress id="p3" value="9" max="4"></progress><progress id="p4" value="-2"></progress><progress id="p5" value="x" max="0"></progress><meter id="m1"></meter><meter id="m2" value="5" min="2" max="8" low="3" high="7" optimum="9"></meter><meter id="m3" value="-1" min="10" max="2"></meter><meter id="m4" value="0.5" low="0.8" high="0.2"></meter>';
    document.body.append(host);
    const out: Array<unknown> = Array.from(
      host.querySelectorAll("progress"),
      (progress) => [
        progress.value,
        progress.max,
        progress.position,
        progress.matches(":indeterminate"),
        progress.labels.length,
      ],
    );
    for (const meter of host.querySelectorAll("meter"))
      out.push([
        meter.value,
        meter.min,
        meter.max,
        meter.low,
        meter.high,
        meter.optimum,
        meter.labels.length,
      ]);
    const progress = host.querySelector<HTMLProgressElement>("#p1")!;
    progress.value = 0.5;
    out.push(progress.getAttribute("value"), progress.position);
    progress.max = 0;
    out.push(progress.max, progress.getAttribute("max"));
    progress.max = -1;
    out.push(progress.max, progress.getAttribute("max"));
    progress.removeAttribute("value");
    out.push(progress.value, progress.position);
    const meter = host.querySelector<HTMLMeterElement>("#m1")!;
    meter.value = 2;
    meter.min = 1;
    meter.optimum = 0.5;
    out.push(
      meter.getAttribute("value"),
      meter.getAttribute("min"),
      meter.value,
      meter.optimum,
    );
    const attempt = (run: () => unknown): unknown => {
      try {
        return run();
      } catch (error) {
        return [(error as Error).name, (error as Error).message];
      }
    };
    out.push(
      attempt(() => {
        progress.value = NaN;
      }),
      attempt(() => {
        meter.value = Infinity;
      }),
    );
    host.remove();
    return out;
  },
  async detailsToggle() {
    const host = document.createElement("div");
    host.innerHTML =
      '<details id="d"><summary id="s">More <b id="sb">bold</b></summary><p id="body">Body</p></details><details id="n"><p>No summary</p></details><details id="g1" name="grp" open><summary>1</summary></details><details id="g2" name="grp"><summary>2</summary></details>';
    document.body.append(host);
    const log: Array<unknown> = [];
    for (const details of host.querySelectorAll("details"))
      details.addEventListener("toggle", (event) => {
        const toggle = event;
        log.push([
          details.id,
          toggle.oldState,
          toggle.newState,
          event instanceof ToggleEvent,
          event.bubbles,
          event.cancelable,
          details.open,
        ]);
      });
    const settle = async (): Promise<void> => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    };
    const details = host.querySelector<HTMLDetailsElement>("#d")!;
    const out: Array<unknown> = [details.open];
    host.querySelector<HTMLElement>("#s")!.click();
    out.push(details.open, log.splice(0));
    await settle();
    out.push(log.splice(0));
    host.querySelector<HTMLElement>("#sb")!.click();
    await settle();
    out.push(details.open, log.splice(0));
    host.querySelector<HTMLElement>("#body")!.click();
    await settle();
    out.push(details.open, log.splice(0));
    details.open = true;
    details.open = false;
    await settle();
    out.push(log.splice(0));
    details.open = true;
    details.open = false;
    details.open = true;
    await settle();
    out.push(log.splice(0));
    const summary = host.querySelector<HTMLElement>("#s")!;
    summary.addEventListener("click", (event) => event.preventDefault(), {
      once: true,
    });
    summary.click();
    await settle();
    out.push(details.open, log.splice(0));
    const g2 = host.querySelector<HTMLDetailsElement>("#g2")!;
    g2.open = true;
    await settle();
    out.push(
      host.querySelector<HTMLDetailsElement>("#g1")!.open,
      g2.open,
      log.splice(0),
      g2.name,
    );
    host.querySelector<HTMLElement>("#n")!.click();
    await settle();
    out.push(log.splice(0));
    host.remove();
    return out;
  },
  fieldsetDisabled() {
    const form = document.createElement("form");
    form.innerHTML =
      '<fieldset id="outer" disabled name="fs"><legend id="lg"><input id="inLegend"><fieldset id="legendSet"><input id="deep"></fieldset></legend><legend id="lg2"><input id="second"></legend><input id="plain"><button id="btn">B</button><textarea id="ta"></textarea><select id="sel"><option>a</option></select><output id="out"></output><object id="obj"></object><fieldset id="inner"><input id="innerInput"></fieldset><a id="link" href="#">a</a></fieldset><input id="after">';
    document.body.append(form);
    const outer = form.querySelector<HTMLFieldSetElement>("#outer")!;
    const ids = [
      "inLegend",
      "deep",
      "second",
      "plain",
      "btn",
      "ta",
      "sel",
      "out",
      "inner",
      "innerInput",
      "after",
    ];
    const state = (): Array<unknown> =>
      ids.map((id) => {
        const element = form.querySelector<HTMLInputElement>(`#${id}`)!;
        return [
          id,
          element.disabled,
          element.matches(":disabled"),
          element.matches(":enabled"),
          element.willValidate,
        ];
      });
    const out: Array<unknown> = [
      state(),
      [...outer.elements].map((element) => element.id),
      outer.type,
      outer.name,
      outer.form === form,
      outer.willValidate,
      outer.validity.valid,
      outer.validationMessage,
      outer.checkValidity(),
      [...new FormData(form).keys()],
    ];
    form.querySelector<HTMLInputElement>("#plain")!.name = "p";
    form.querySelector<HTMLInputElement>("#inLegend")!.name = "l";
    out.push([...new FormData(form).keys()]);
    const log: Array<string> = [];
    form.addEventListener("click", (event) => {
      log.push((event.target as Element).id);
    });
    form.querySelector<HTMLElement>("#btn")!.click();
    form.querySelector<HTMLElement>("#plain")!.click();
    out.push(log.splice(0));
    outer.disabled = false;
    out.push(state());
    const inner = form.querySelector<HTMLFieldSetElement>("#inner")!;
    inner.disabled = true;
    form.querySelector<HTMLInputElement>("#innerInput")!.required = true;
    out.push(state(), inner.checkValidity(), form.checkValidity());
    form.remove();
    return out;
  },
  interfaceChains() {
    const svg = "http://www.w3.org/2000/svg";
    const nameOf = (value: object): string =>
      Object.hasOwn(value, "constructor")
        ? (value as { constructor: { name: string } }).constructor.name
        : "?";
    const chain = (value: object): string => {
      const names: Array<string> = [];
      for (
        let current: unknown = Object.getPrototypeOf(value);
        typeof current === "object" &&
        current != null &&
        current !== Object.prototype;
        current = Object.getPrototypeOf(current)
      )
        names.push(nameOf(current));
      return names.join(" > ");
    };
    const nodes: Record<string, Node> = {};
    for (const tag of "a audio button canvas dialog div embed foo form frame h1 iframe img input label li object option select span td template textarea ul video x-foo".split(
      " ",
    ))
      nodes[tag] = document.createElement(tag);
    for (const tag of "a circle foreignObject g image linearGradient path rect style svg text tspan unknownThing use".split(
      " ",
    ))
      nodes[`svg:${tag}`] = document.createElementNS(svg, tag);
    nodes.mi = document.createElementNS(
      "http://www.w3.org/1998/Math/MathML",
      "mi",
    );
    nodes.other = document.createElementNS("urn:x", "x:thing");
    nodes.text = document.createTextNode("");
    nodes.comment = document.createComment("");
    nodes.fragment = document.createDocumentFragment();
    nodes.document = document;
    const read = (name: string): unknown => Reflect.get(globalThis, name);
    const pairs: Array<[string, string]> = [
      ["div", "HTMLElement"],
      ["svg:rect", "HTMLElement"],
      ["svg:rect", "SVGGeometryElement"],
      ["svg:svg", "SVGGraphicsElement"],
      ["mi", "SVGElement"],
      ["mi", "MathMLElement"],
      ["other", "HTMLElement"],
      ["other", "Element"],
      ["comment", "CharacterData"],
      ["text", "CharacterData"],
      ["fragment", "Element"],
      ["audio", "HTMLMediaElement"],
      ["foo", "HTMLUnknownElement"],
      ["x-foo", "HTMLUnknownElement"],
      ["document", "Node"],
      ["document", "Document"],
      ["document", "HTMLDocument"],
    ];
    const types =
      "CharacterData Comment DocumentFragment Element HTMLAudioElement HTMLDivElement HTMLElement HTMLMediaElement HTMLUnknownElement MathMLElement Node SVGElement SVGGeometryElement SVGGraphicsElement SVGRectElement SVGTSpanElement Text".split(
        " ",
      );
    const attempt = (run: () => unknown): string => {
      try {
        run();
        return "ok";
      } catch (error) {
        const { name, message } = error as Error;
        return `${name}: ${message}`;
      }
    };
    return {
      chains: Object.fromEntries(
        Object.entries(nodes).map(([key, node]) => [key, chain(node)]),
      ),
      tags: Object.values(nodes).map((node) =>
        Object.prototype.toString.call(node),
      ),
      types: types.map((name) => {
        const type = read(name) as { name: string; prototype: object };
        const descriptor = Object.getOwnPropertyDescriptor(type, "prototype");
        return [
          type.name,
          nameOf(Object.getPrototypeOf(type) as object),
          Object.prototype.toString.call(type.prototype),
          descriptor?.writable,
          (type.prototype as { constructor: unknown }).constructor === type,
        ].join(" ");
      }),
      instances: pairs.map(
        ([key, name]) => nodes[key] instanceof (read(name) as typeof Node),
      ),
      constructed: [
        () => Reflect.construct(read("HTMLDivElement") as typeof Node, []),
        () => Reflect.apply(read("HTMLDivElement") as () => unknown, null, []),
        () => Reflect.construct(read("SVGRectElement") as typeof Node, []),
        () => Reflect.construct(read("HTMLElement") as typeof Node, []),
      ].map((run) => attempt(run)),
      image: [
        Reflect.get(read("Image") as object, "prototype") ===
          Reflect.get(read("HTMLImageElement") as object, "prototype"),
        Reflect.get(read("Audio") as object, "prototype") ===
          Reflect.get(read("HTMLAudioElement") as object, "prototype"),
        Reflect.construct(read("Image") as typeof Node, []) instanceof
          (read("HTMLImageElement") as typeof Node),
      ],
      enumerable: [
        Object.getOwnPropertyDescriptor(HTMLElement.prototype, "click")
          ?.enumerable,
        Object.getOwnPropertyDescriptor(Element.prototype, "id")?.enumerable,
        Object.getOwnPropertyDescriptor(Node.prototype, "firstChild")
          ?.enumerable,
      ],
      document: [
        document.nodeType,
        document.nodeName,
        document.lastChild === document.documentElement,
        document.firstElementChild === document.documentElement,
        document.childElementCount,
        document.hasChildNodes(),
        document.nextSibling,
        document.textContent,
        document.nodeValue,
        document.onclick,
        document.onvisibilitychange,
        document.compareDocumentPosition(document.body),
        document.compareDocumentPosition(document),
        Object.hasOwn(document, "nodeType"),
        Node.ELEMENT_NODE,
        Node.DOCUMENT_POSITION_CONTAINED_BY,
        document.body.DOCUMENT_TYPE_NODE,
        Reflect.get(read("HTMLDocument") as object, "name"),
        attempt(() =>
          Reflect.construct(read("HTMLDocument") as typeof Node, []),
        ),
      ],
      media: [
        Reflect.get(read("HTMLMediaElement") as object, "HAVE_ENOUGH_DATA"),
        Reflect.get(nodes.video ?? {}, "HAVE_ENOUGH_DATA"),
      ],
    };
  },

  interfaceMembers() {
    const svg = "http://www.w3.org/2000/svg";
    const nodes: Record<string, Node> = {};
    for (const tag of "a canvas div form iframe img input link output select style template textarea video".split(
      " ",
    ))
      nodes[tag] = document.createElement(tag);
    for (const tag of "a image rect style svg use".split(" "))
      nodes[`svg:${tag}`] = document.createElementNS(svg, tag);
    nodes.mi = document.createElementNS(
      "http://www.w3.org/1998/Math/MathML",
      "mi",
    );
    nodes.other = document.createElementNS("urn:x", "x:thing");
    nodes.text = document.createTextNode("");
    nodes.comment = document.createComment("");
    nodes.fragment = document.createDocumentFragment();
    const names =
      "after animate append assignedSlot attachInternals autofocus before blur checked children className click complete currentSrc dataset dir disabled firstElementChild focus form getElementById getElementsByTagName hidden href inert innerText labels lang length media name naturalWidth nextElementSibling offsetParent offsetTop onbeforecopy onclick onpointerdown options popover querySelector remove replaceWith requestFullscreen role sheet src style tabIndex title type value".split(
        " ",
      );
    return Object.fromEntries(
      Object.entries(nodes).map(([key, node]) => [
        key,
        names.filter((name) => Reflect.has(node, name)).join(" "),
      ]),
    );
  },

  interfaceValues() {
    const svg = "http://www.w3.org/2000/svg";
    const make = (
      tag: string,
      attributes: Record<string, string> = {},
    ): HTMLElement => {
      const element = document.createElement(tag);
      for (const [name, value] of Object.entries(attributes))
        element.setAttribute(name, value);
      return element;
    };
    const typeOf = (element: Element): unknown => Reflect.get(element, "type");
    const select = make("select") as HTMLSelectElement;
    select.append(make("option"), make("option"), make("option"));
    const form = make("form");
    form.append(make("input"), make("button"), make("p"));
    const output = make("output") as HTMLOutputElement;
    output.textContent = "seven";
    const rect = document.createElementNS(svg, "rect");
    let calls = 0;
    const div = make("div");
    const handler = (): void => {
      calls++;
    };
    const before = [div.onclick, rect.onclick];
    div.onclick = handler;
    rect.onclick = handler;
    div.click();
    rect.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    const handled = [div.onclick === handler, calls];
    Reflect.set(div, "onclick", "alert(1)");
    return {
      types: [
        make("input"),
        make("input", { type: "CHECKBOX" }),
        make("input", { type: "bogus" }),
        make("button"),
        make("button", { type: "RESET" }),
        make("button", { type: "bogus" }),
        make("select"),
        make("select", { multiple: "" }),
        make("textarea"),
        make("output"),
        make("fieldset"),
        make("a", { type: "Text/HTML" }),
        make("link", { type: "TEXT/css" }),
        make("ol", { type: "A" }),
        make("li", { type: "I" }),
        make("script", { type: "Module" }),
        make("style", { type: "Text/CSS" }),
        make("source", { type: "Video/MP4" }),
      ].map((element) => typeOf(element)),
      lengths: [select.length, Reflect.get(form, "length")],
      output: [output.value, output.defaultValue],
      handlers: [...before, ...handled, div.onclick],
      own: [
        Object.hasOwn(make("img"), "naturalWidth"),
        Object.hasOwn(make("template"), "content"),
        "content" in make("div"),
        "naturalWidth" in rect,
      ],
    };
  },

  namespacedRendering() {
    const svg = "http://www.w3.org/2000/svg";
    const host = document.createElement("div");
    document.body.append(host);
    const stray = document.createElementNS(svg, "rect");
    stray.setAttribute("width", "30");
    stray.setAttribute("height", "30");
    stray.append("stray");
    host.append(stray);
    const root = document.createElementNS(svg, "svg");
    root.setAttribute("width", "100");
    root.setAttribute("height", "50");
    host.append(root);
    const lost = document.createElement("div");
    lost.style.width = "40px";
    lost.style.height = "20px";
    root.append(lost);
    const object = document.createElementNS(svg, "foreignObject");
    object.setAttribute("width", "80");
    object.setAttribute("height", "40");
    root.append(object);
    const inner = document.createElement("p");
    inner.style.margin = "0";
    inner.style.height = "10px";
    object.append(inner);
    const fake = document.createElement("foreignObject");
    const svgDiv = document.createElementNS(svg, "div");
    const other = document.createElementNS("urn:x", "Thing");
    const math = document.createElementNS(
      "http://www.w3.org/1998/Math/MathML",
      "mi",
    );
    host.append(fake, svgDiv, other, math);
    const size = (element: Element): Array<number> => {
      const rect = element.getBoundingClientRect();
      return [rect.width, rect.height];
    };
    const out = {
      sizes: [stray, lost, inner, root].map((element) => size(element)),
      text: Reflect.get(host, "innerText").includes("stray"),
      origins: [stray, root, lost].map(
        (element) => getComputedStyle(element).transformOrigin,
      ),
      matches: [
        object.matches("foreignObject"),
        object.matches("foreignobject"),
        fake.matches("foreignObject"),
        fake.localName,
        svgDiv.matches("div"),
        svgDiv.matches("DIV"),
        stray.matches("svg rect"),
        inner.matches("foreignObject > p"),
        host.querySelectorAll("rect").length,
        other.matches("Thing"),
        other.matches("thing"),
        math.matches("mi"),
        math.matches("MI"),
        getComputedStyle(other).display,
      ],
    };
    host.remove();
    return out;
  },
  nodeLists() {
    const attempt = (run: () => unknown): unknown => {
      try {
        return run();
      } catch (error) {
        const { name, message } = error as Error;
        return `${name}: ${message}`;
      }
    };
    const tag = (value: unknown): string =>
      Object.prototype.toString.call(value);
    const box = document.createElement("div");
    box.innerHTML =
      '<p class="a" id="one">x</p>text<p class="a b" name="two"></p><span></span>';
    document.body.append(box);
    const { childNodes, children } = box;
    const live = (
      method: "getElementsByTagName" | "getElementsByClassName",
      name: string,
    ): HTMLCollection => box[method](name);
    const byTag = live("getElementsByTagName", "p");
    const byClass = live("getElementsByClassName", "a");
    const query = box.querySelectorAll("p");
    const before = [
      childNodes.length,
      children.length,
      byTag.length,
      byClass.length,
      query.length,
    ];
    box.append(document.createElement("p"));
    box.firstElementChild?.classList.remove("a");
    const after = [
      childNodes.length,
      children.length,
      byTag.length,
      byClass.length,
      query.length,
    ];
    const seen: Array<string> = [];
    childNodes.forEach((node, index) => {
      seen.push(`${index}:${node.nodeName}`);
    });
    const out = {
      tags: [childNodes, children, byTag, query].map((value) => tag(value)),
      same: [
        box.childNodes === childNodes,
        box.children === children,
        live("getElementsByTagName", "p") === byTag,
        live("getElementsByClassName", "a") === byClass,
        box.querySelectorAll("p") === query,
      ],
      before,
      after,
      seen,
      indexed: [
        childNodes[0]?.nodeName,
        children[1]?.id,
        (Reflect.get(children, "one") as Element | undefined)?.id,
        (Reflect.get(children, "two") as Element | undefined)?.nodeName,
        children.namedItem("one")?.nodeName,
      ],
      own: [
        Object.getOwnPropertyNames(childNodes),
        Object.getOwnPropertyNames(children),
      ],
      keys: [[...childNodes.keys()], [...children].length, [...query].length],
      types: [
        childNodes instanceof NodeList,
        query instanceof NodeList,
        children instanceof HTMLCollection,
        Array.isArray(childNodes),
        typeof Reflect.get(childNodes, "map"),
        typeof Reflect.get(children, "forEach"),
        Object.is(
          Reflect.get(NodeList.prototype, "forEach"),
          Array.prototype.forEach,
        ),
        NodeList.prototype[Symbol.iterator] === Array.prototype.values,
        HTMLCollection.prototype[Symbol.iterator] === Array.prototype.values,
      ],
      errors: [
        attempt(() => new (NodeList as unknown as new () => unknown)()),
        attempt(() =>
          (childNodes as unknown as { item: () => unknown }).item(),
        ),
        attempt(
          () =>
            new (class {
              constructor() {
                (children as unknown as Record<number, unknown>)[0] = null;
              }
            })(),
        ),
      ],
    };
    box.remove();
    return out;
  },
  customElementAdoption() {
    const log: Array<string> = [];
    const other = document.implementation.createHTMLDocument("o");
    const xml = document.implementation.createDocument(null, "root");
    const name = (value: unknown): string =>
      value === document
        ? "main"
        : value === other
          ? "other"
          : value === xml
            ? "xml"
            : "unknown";
    class AdoptionProbe extends HTMLElement {
      connectedCallback(): void {
        log.push(`connected ${this.id} ${name(this.ownerDocument)}`);
      }

      disconnectedCallback(): void {
        log.push(`disconnected ${this.id}`);
      }

      adoptedCallback(...args: Array<unknown>): void {
        log.push(
          `adopted ${this.id} ${args.length} ${name(args[0])} ${name(args[1])} ${name(this.ownerDocument)} ${this.isConnected}`,
        );
      }
    }
    customElements.define("adoption-probe", AdoptionProbe);
    const make = (id: string): HTMLElement => {
      const element = document.createElement("adoption-probe");
      element.id = id;
      return element;
    };
    const step = (label: string, run: () => void): void => {
      log.push(label);
      run();
    };
    const a = make("a");
    step("detached", () => other.adoptNode(a));
    step("same", () => other.adoptNode(a));
    step("back", () => document.adoptNode(a));
    step("connect", () => {
      document.body.append(a);
    });
    step("connected", () => other.adoptNode(a));
    step("main body", () => {
      document.body.append(a);
    });
    const outer = make("outer");
    outer.append(make("inner"));
    const host = make("host");
    host.attachShadow({ mode: "open" }).append(make("shadowed"));
    outer.append(host);
    document.body.append(outer);
    step("subtree", () => other.adoptNode(outer));
    step("xml", () => xml.adoptNode(outer));
    step("back to main", () => {
      document.body.append(outer);
    });
    step("import", () => other.importNode(make("clone"), true));
    const fragment = document.createDocumentFragment();
    fragment.append(make("loose"));
    step("fragment", () => other.adoptNode(fragment));
    a.remove();
    outer.remove();
    return log;
  },
  focusRemoval() {
    const box = document.createElement("div");
    document.body.append(box);
    const run = (markup: string, act: () => void): Array<string> => {
      box.innerHTML = markup;
      const log: Array<string> = [];
      const controller = new AbortController();
      const { signal } = controller;
      const record =
        (where: string) =>
        (event: Event): void => {
          const target = event.target as Element;
          const related = (event as FocusEvent).relatedTarget as Element | null;
          const active = document.activeElement;
          log.push(
            `${where} ${event.type} ${target.id} ${related?.id ?? null} ${target.isConnected} ${active?.id === "" ? active.localName : active?.id} ${event.eventPhase} ${event.isTrusted}`,
          );
        };
      for (const type of ["blur", "focusout", "focus", "focusin", "change"]) {
        document.addEventListener(type, record("capture"), {
          capture: true,
          signal,
        });
        document.addEventListener(type, record("bubble"), { signal });
      }
      const target = box.querySelector("#a");
      target?.addEventListener("blur", record("target"), { signal });
      target?.addEventListener("focusout", record("target"), { signal });
      (target as HTMLElement | null)?.focus();
      log.length = 0;
      act();
      const active = document.activeElement;
      log.push(`after ${active?.id === "" ? active.localName : active?.id}`);
      controller.abort();
      return log;
    };
    const $ = (id: string): HTMLElement => box.querySelector(`#${id}`)!;
    const field =
      '<div id="wrap"><input id="a"><input id="b"></div><div id="other"></div>';
    const out = {
      self: run(field, () => {
        $("a").remove();
      }),
      ancestor: run(field, () => {
        $("wrap").remove();
      }),
      innerHTML: run(field, () => {
        $("wrap").innerHTML = "<p>x</p>";
      }),
      textContent: run(field, () => {
        $("wrap").textContent = "x";
      }),
      replaceWith: run(field, () => {
        $("a").replaceWith(document.createElement("span"));
      }),
      moved: run(field, () => {
        $("other").append($("a"));
      }),
      movedBefore: run(field, () => {
        Reflect.apply(
          Reflect.get($("other"), "moveBefore") as (
            ...args: Array<unknown>
          ) => unknown,
          $("other"),
          [$("a"), null],
        );
      }),
      refocused: run(field, () => {
        const b = $("b");
        $("a").addEventListener("blur", () => {
          b.focus();
        });
        $("a").remove();
      }),
      button: run('<div id="wrap"><button id="a">x</button></div>', () => {
        $("wrap").remove();
      }),
      unfocused: run(field, () => {
        $("b").remove();
      }),
    };
    box.remove();
    return out;
  },
  focusEventSequence() {
    const box = document.createElement("div");
    box.innerHTML = '<input id="x"><input id="y">';
    document.body.append(box);
    const log: Array<string> = [];
    const controller = new AbortController();
    for (const type of [
      "blur",
      "focusout",
      "DOMFocusOut",
      "focus",
      "focusin",
      "DOMFocusIn",
    ])
      document.addEventListener(
        type,
        (event) => {
          const focus = event as FocusEvent;
          const target = event.target as Element;
          const related = focus.relatedTarget as Element | null;
          log.push(
            `${type} ${target.id} ${event.constructor.name} ${event.bubbles} ${event.cancelable} ${event.composed} ${related?.id ?? null} ${(focus.view as unknown) === globalThis} ${focus.detail} ${event.isTrusted}`,
          );
        },
        { capture: true, signal: controller.signal },
      );
    box.querySelector<HTMLElement>("#x")?.focus();
    box.querySelector<HTMLElement>("#y")?.focus();
    box.querySelector<HTMLElement>("#y")?.blur();
    controller.abort();
    box.remove();
    return log;
  },
  async focusFixup() {
    const scenarios: Record<string, [string, (a: HTMLElement) => void]> = {
      hidden: [
        "input",
        (a) => {
          a.hidden = true;
        },
      ],
      hiddenParent: [
        "input",
        (a) => {
          a.parentElement!.hidden = true;
        },
      ],
      display: [
        "input",
        (a) => {
          a.style.display = "none";
        },
      ],
      visibility: [
        "input",
        (a) => {
          a.style.visibility = "hidden";
        },
      ],
      inert: [
        "input",
        (a) => {
          a.parentElement!.inert = true;
        },
      ],
      disabled: [
        "button",
        (a) => {
          (a as HTMLButtonElement).disabled = true;
        },
      ],
      tabindex: [
        "div",
        (a) => {
          a.removeAttribute("tabindex");
        },
      ],
      className: [
        "input",
        (a) => {
          a.className = "gone";
        },
      ],
      layoutRead: [
        "input",
        (a) => {
          a.style.display = "none";
          void a.offsetWidth;
        },
      ],
      restored: [
        "input",
        (a) => {
          a.style.display = "none";
          setTimeout(() => {
            a.style.display = "";
          }, 0);
        },
      ],
    };
    const out: Record<string, Array<string>> = {};
    for (const [name, [tag, act]] of Object.entries(scenarios)) {
      const box = document.createElement("div");
      box.innerHTML = `<style>.gone { display: none }</style><div><${tag} id="a" tabindex="0"></${tag}></div>`;
      document.body.append(box);
      const a = box.querySelector<HTMLElement>("#a") ?? box;
      a.focus();
      const log: Array<string> = [];
      const controller = new AbortController();
      const active = (): string => {
        const element = document.activeElement;
        return element?.id === "" ? element.localName : (element?.id ?? "");
      };
      for (const type of [
        "blur",
        "focusout",
        "DOMFocusOut",
        "focus",
        "focusin",
      ])
        document.addEventListener(
          type,
          (event) => {
            log.push(
              `${type} ${(event.target as Element).id} ${active()} ${event.isTrusted}`,
            );
          },
          { capture: true, signal: controller.signal },
        );
      log.push(`start ${active()}`);
      act(a);
      log.push(`sync ${active()}`);
      await Promise.resolve();
      log.push(`microtask ${active()}`);
      await new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      });
      log.push(`frames ${active()}`);
      await new Promise((resolve) => {
        setTimeout(resolve, 50);
      });
      log.push(`later ${active()}`);
      controller.abort();
      box.remove();
      out[name] = log;
    }
    return out;
  },
  foreignDocumentCallbacks() {
    const log: Array<string> = [];
    const other = document.implementation.createHTMLDocument("o");
    class ForeignProbe extends HTMLElement {
      connectedCallback(): void {
        log.push(
          `connected ${this.id} ${this.ownerDocument === document ? "main" : "other"}`,
        );
      }

      disconnectedCallback(): void {
        log.push(`disconnected ${this.id}`);
      }

      adoptedCallback(): void {
        log.push(`adopted ${this.id}`);
      }
    }
    customElements.define("foreign-probe", ForeignProbe);
    const a = document.createElement("foreign-probe");
    a.id = "a";
    const root = a.attachShadow({ mode: "open" });
    const inner = document.createElement("span");
    root.append(inner);
    other.body.append(a);
    log.push(
      `in other ${a.isConnected} ${inner.isConnected} ${root.isConnected}`,
    );
    a.remove();
    log.push(`removed ${a.isConnected} ${inner.isConnected}`);
    other.body.append(a);
    other.body.textContent = "";
    const made = other.createElement("foreign-probe");
    made.id = "made";
    log.push(
      `made ${made instanceof ForeignProbe} ${made.matches(":defined")}`,
    );
    other.body.append(made);
    log.push(
      `made connected ${made instanceof ForeignProbe} ${made.matches(":defined")}`,
    );
    other.body.innerHTML = '<foreign-probe id="parsed"></foreign-probe>';
    const parsed = other.body.firstElementChild as HTMLElement;
    log.push(`parsed ${parsed instanceof ForeignProbe}`);
    document.body.append(parsed);
    log.push(
      `parsed in main ${parsed instanceof ForeignProbe} ${parsed.matches(":defined")}`,
    );
    parsed.remove();
    const source = document.createElement("foreign-probe");
    source.id = "source";
    const imported = other.importNode(source);
    const mainImport = document.importNode(source);
    const cloned = source.cloneNode();
    log.push(
      `clones ${imported instanceof ForeignProbe} ${imported.matches(":defined")} ${mainImport instanceof ForeignProbe} ${cloned instanceof ForeignProbe}`,
    );
    document.body.append(imported);
    log.push(`imported in main ${imported instanceof ForeignProbe}`);
    imported.remove();
    return log;
  },
  templateContentDocument() {
    const log: Array<string> = [];
    const documents: { inert: Document | null } = { inert: null };
    class TemplateProbe extends HTMLElement {
      connectedCallback(): void {
        log.push(`connected ${this.id}`);
      }

      disconnectedCallback(): void {
        log.push(`disconnected ${this.id}`);
      }

      adoptedCallback(...args: Array<unknown>): void {
        const name = (value: unknown): string =>
          value === document
            ? "main"
            : value === documents.inert
              ? "inert"
              : "?";
        log.push(`adopted ${this.id} ${name(args[0])} ${name(args[1])}`);
      }
    }
    customElements.define("template-probe", TemplateProbe);
    const template = document.createElement("template");
    const second = document.createElement("template");
    const inertDocument = template.content.ownerDocument;
    documents.inert = inertDocument;
    log.push(
      `documents ${inertDocument === document} ${inertDocument === second.content.ownerDocument} ${inertDocument.defaultView === null} ${inertDocument instanceof Document} ${inertDocument.constructor.name} ${inertDocument.contentType} ${inertDocument.childNodes.length} ${template.ownerDocument === document}`,
    );
    template.innerHTML =
      '<template-probe id="parsed"></template-probe><p>x</p>';
    const parsed = template.content.firstElementChild as HTMLElement;
    log.push(
      `parsed ${parsed instanceof TemplateProbe} ${parsed.ownerDocument === inertDocument}`,
    );
    const live = document.createElement("template-probe");
    live.id = "live";
    document.body.append(live);
    template.content.append(live);
    log.push(`moved in ${live.ownerDocument === inertDocument}`);
    document.body.append(live);
    log.push(`moved out ${live.ownerDocument === document}`);
    live.remove();
    const copy = document.importNode(template.content, true);
    const copied = copy.firstElementChild as HTMLElement;
    log.push(
      `imported ${copied instanceof TemplateProbe} ${copied.ownerDocument === document}`,
    );
    const cloned = template.content.cloneNode(true) as DocumentFragment;
    log.push(
      `cloned ${(cloned.firstElementChild as HTMLElement) instanceof TemplateProbe} ${cloned.ownerDocument === inertDocument}`,
    );
    const shell = document.createElement("div");
    shell.innerHTML = "<template><b>y</b></template>";
    const nested = shell.firstElementChild as HTMLTemplateElement;
    log.push(
      `nested ${nested.content.ownerDocument === inertDocument} ${(nested.content.firstChild as Element).ownerDocument === inertDocument}`,
    );
    return log;
  },
  optionFactory() {
    const out: Record<string, unknown> = {};
    try {
      Reflect.apply(Option as unknown as () => unknown, undefined, []);
      out.call = "no throw";
    } catch (error) {
      out.call = `${(error as Error).name}: ${(error as Error).message}`;
    }
    const option = Reflect.construct(Option, [
      "a",
      "b",
      "yes",
      0,
    ]) as HTMLOptionElement;
    out.made = [
      option.text,
      option.value,
      option.defaultSelected,
      option.selected,
      option instanceof Option,
      option instanceof HTMLOptionElement,
      Object.getPrototypeOf(option) === HTMLOptionElement.prototype,
    ];
    out.shape = [
      Option.name,
      Option.length,
      Option.prototype === HTMLOptionElement.prototype,
      Reflect.get(Option.prototype, "constructor") === HTMLOptionElement,
      Object.getPrototypeOf(Option) === Function.prototype,
      Object.getOwnPropertyNames(Option).toSorted(),
      ...[
        Object.getOwnPropertyDescriptor(Option, "prototype"),
        Object.getOwnPropertyDescriptor(globalThis, "Option"),
      ].map((descriptor) => [
        descriptor?.writable,
        descriptor?.enumerable,
        descriptor?.configurable,
      ]),
    ];
    const empty = new Option();
    out.empty = [empty.text, empty.value, empty.hasAttribute("value")];
    return out;
  },
  styleValueSerialization() {
    const cases: Array<[string, string]> = [
      ["color", "undefined"],
      ["color", "RED"],
      ["color", "#FFF"],
      ["color", "#ff000080"],
      ["color", "#abcd"],
      ["color", "rgb(255 0 0)"],
      ["color", "rgba(0,0,0,0.5)"],
      ["color", "rgb(10%, 20%, 30%)"],
      ["color", "hsl(120 100% 50%)"],
      ["color", "hsla(120, 100%, 50%, .25)"],
      ["color", "transparent"],
      ["color", "currentColor"],
      ["color", "Canvas"],
      ["color", "oklch(0.5 0.1 30)"],
      ["color", "lab(50% 20 30)"],
      ["color", "color(display-p3 1 0 0)"],
      ["color", "inherit"],
      ["color", "INITIAL"],
      ["color", "red blue"],
      ["color", "  red  "],
      ["color", "rgb(300, -5, 0)"],
      ["color", "light-dark(red, blue)"],
      ["color", "color-mix(in srgb, red 50%, blue)"],
      ["color", "var(--x)"],
      ["color", "rgb(var(--x))"],
      ["width", "min(10px, 5%)"],
      ["width", "MAX(50px,40%)"],
      ["width", "clamp(20px, 30%, 80px)"],
      ["width", "clamp(1px, 2em, 3px)"],
      ["width", "calc(1px * 20em / 1em)"],
      ["width", "calc(1px*2em/1em)"],
      ["width", "calc(10% * 2)"],
      ["width", "calc(min(10px, 20%) * 3)"],
      ["width", "calc(100% - min(30px, 10%))"],
      ["width", "calc(2 * min(1px, 2em))"],
      ["width", "calc(10% * 1px / 1px)"],
      ["width", "calc(10% * 2px / 1px - 1px)"],
      ["width", "clamp(10px, calc(50% - max(20px, 5%)), 200px)"],
      ["width", "min(10px, 5)"],
      ["width", "calc(1px * 2px)"],
      ["padding", "max(4px, 2%) clamp(2px, 5%, 10px)"],
      ["font-size", "clamp(12px, 50%, 20px)"],
      ["translate", "min(10px, 50%) max(5px, 10%)"],
      ["grid-template-columns", "min(100px, 30%) 1fr"],
      ["line-height", "calc(1px * 2 / 1px)"],
      ["width", "0"],
      ["width", "1.50PX"],
      ["width", "10%"],
      ["width", "-1px"],
      ["width", "abc"],
      ["width", "auto"],
      ["width", "1e2px"],
      ["width", ".5em"],
      ["width", "calc(1px + 2px)"],
      ["width", "calc(10% + 5px)"],
      ["width", "calc(2 * 3px)"],
      ["width", "fit-content"],
      ["width", "10"],
      ["width", "100vw"],
      ["width", "1Q"],
      ["width", "+5px"],
      ["width", "0.0001px"],
      ["width", "1234567.891px"],
      ["height", "calc(100% - 2*10px)"],
      ["min-width", "0"],
      ["max-width", "none"],
      ["margin", "1px"],
      ["margin", "1px 2px"],
      ["margin", "1px 2px 3px"],
      ["margin", "1px 2px 1px 2px"],
      ["margin", "1px 1px 1px 1px"],
      ["margin", "auto"],
      ["margin", "1px 2px 3px 4px 5px"],
      ["margin", "-1px"],
      ["margin-top", "-2px"],
      ["padding", "-1px"],
      ["padding", "0 0"],
      ["inset", "0"],
      ["gap", "1px 2px"],
      ["gap", "3px"],
      ["border", "1px solid red"],
      ["border", "solid"],
      ["border", "red 2px dashed"],
      ["border-top", "thin dotted"],
      ["border-width", "1px 2px"],
      ["border-radius", "4px"],
      ["border-radius", "1px 2px 3px 4px / 5px"],
      ["border-color", "red green"],
      ["outline", "1px solid"],
      ["font-family", "Arial, 'Helvetica Neue', sans-serif"],
      ["font-family", '"Times"'],
      ["font", "bold 12px/1.5 Arial"],
      ["font", "12px serif"],
      ["font-weight", "BOLD"],
      ["font-weight", "700"],
      ["font-weight", "1001"],
      ["font-size", "LARGE"],
      ["line-height", "1.5"],
      ["line-height", "normal"],
      ["line-height", "150%"],
      ["background", "red"],
      ["background", "url(a.png) no-repeat"],
      ["background-color", "blue"],
      ["background-image", 'url("a b.png")'],
      ["background-image", "linear-gradient(red, blue)"],
      ["background-position", "center"],
      ["background-size", "cover"],
      ["transform", "translateX(10px) rotate(45deg)"],
      ["transform", "scale(1.5)"],
      ["transform", "rotate(0.5turn)"],
      ["transform", "matrix(1,0,0,1,0,0)"],
      ["transform", "none"],
      ["transform", "translate(10px)"],
      ["transform-origin", "center"],
      ["transform-origin", "left top"],
      ["opacity", ".5"],
      ["opacity", "50%"],
      ["opacity", "2"],
      ["opacity", "-1"],
      ["z-index", "10"],
      ["z-index", "1.5"],
      ["z-index", "AUTO"],
      ["display", "BLOCK"],
      ["display", "inline flex"],
      ["display", "flex"],
      ["display", "foo"],
      ["display", "block flow"],
      ["flex", "1"],
      ["flex", "auto"],
      ["flex", "none"],
      ["flex", "1 1 0"],
      ["flex", "2 3 10px"],
      ["flex-direction", "row-reverse"],
      ["flex-flow", "column wrap"],
      ["flex-basis", "0"],
      ["flex-grow", "2"],
      ["order", "-1"],
      ["transition", "opacity 0.3s"],
      ["transition", "all 300ms ease-in-out 1s"],
      ["transition-duration", ".5s"],
      ["animation", "spin 1s linear infinite"],
      ["box-shadow", "0 0 10px rgba(0,0,0,.5)"],
      ["box-shadow", "inset 1px 2px red"],
      ["text-shadow", "1px 1px 2px black"],
      ["content", "'a'"],
      ["content", '"b"'],
      ["content", "none"],
      ["quotes", "auto"],
      ["grid-template-columns", "repeat(2, 1fr)"],
      ["grid-template-columns", "100px 1fr"],
      ["grid-area", "1 / 2"],
      ["grid-column", "1 / -1"],
      ["position", "Absolute"],
      ["top", "0"],
      ["left", "auto"],
      ["cursor", "pointer"],
      ["overflow", "hidden"],
      ["overflow", "hidden auto"],
      ["text-align", "center"],
      ["text-decoration", "underline"],
      ["white-space", "nowrap"],
      ["visibility", "hidden"],
      ["pointer-events", "none"],
      ["user-select", "none"],
      ["box-sizing", "border-box"],
      ["filter", "blur(2px)"],
      ["aspect-ratio", "16/9"],
      ["aspect-ratio", "1"],
      ["object-fit", "cover"],
      ["will-change", "transform"],
      ["--x", "  foo  "],
      ["--Y", "1px"],
      ["--z", ""],
      ["float", "left"],
      ["clip-path", "circle(50%)"],
      ["fill", "red"],
      ["stroke-width", "2"],
      ["list-style", "none"],
      ["vertical-align", "middle"],
      ["letter-spacing", "0.1em"],
      ["unknown-prop", "1px"],
      ["-webkit-line-clamp", "2"],
      ["writing-mode", "vertical-rl"],
    ];
    const texts: Array<string> = [
      "color: red; width: abc; height: 10px",
      "margin: 1px; margin-left: 2px",
      "margin-top: 1px; margin-right: 1px; margin-bottom: 1px; margin-left: 1px",
      "padding-top: 1px; padding-right: 2px",
      "color: red !important; color: blue",
      "color: blue; color: red !important",
      "color: red !IMPORTANT",
      "color: red ! important",
      "border: 1px solid red",
      "border-top: 1px solid red; border-right: 1px solid red; border-bottom: 1px solid red; border-left: 1px solid red",
      "background: red",
      "font: 12px Arial",
      "COLOR: red; Width: 10PX",
      "color:red;;;width:1px",
      "color: red; garbage; width: 1px",
      "color: red; {width: 1px}; height: 2px",
      "flex: 1",
      "--a: 1; --a: 2",
      "transition: opacity 1s",
      "inset: 1px 2px",
      "gap: 4px",
      "overflow: hidden",
      "border-radius: 4px",
      "outline: none",
      "list-style: none",
      "text-decoration: underline red",
      "grid-area: a",
      "place-items: center",
      "color: red /* c */; width: 1px",
    ];
    const out: Array<unknown> = [];
    for (const [name, value] of cases) {
      const element = document.createElement("div");
      element.style.setProperty(name, value);
      out.push([
        name,
        value,
        element.style.getPropertyValue(name),
        element.style.cssText,
      ]);
    }
    for (const text of texts) {
      const element = document.createElement("div");
      element.style.cssText = text;
      out.push([text, element.style.cssText, element.style.length]);
    }
    return out;
  },
  styleMutations() {
    const out: Array<unknown> = [];
    const run = (
      text: string,
      change: (style: CSSStyleDeclaration, element: HTMLElement) => void,
    ): void => {
      const element = document.createElement("div");
      element.style.cssText = text;
      change(element.style, element);
      out.push([
        element.style.cssText,
        [...element.style].join(","),
        element.getAttribute("style"),
      ]);
    };
    run("color: red; width: 1px", (style) => {
      style.setProperty("color", "blue");
    });
    run("margin-top: 1px; color: red", (style) => {
      style.setProperty("margin", "2px");
    });
    run("color: red; margin: 1px; width: 1px", (style) => {
      style.setProperty("margin-top", "2px");
    });
    run("color: red; margin: 1px; width: 1px", (style) => {
      style.removeProperty("margin-left");
    });
    run("color: red; margin: 1px; width: 1px", (style) => {
      style.removeProperty("margin");
    });
    run("color: red !important", (style) => {
      style.setProperty("color", "blue");
    });
    run("color: red", (style) => {
      style.setProperty("color", "blue", "IMPORTANT");
    });
    run("color: red", (style) => {
      const priorities = ["bogus"];
      for (const priority of priorities)
        style.setProperty("color", "blue", priority);
    });
    run("color: red", (style) => {
      style.color = "undefined";
    });
    run("color: red", (style) => {
      style.color = "";
    });
    run("color: red", (style) => {
      style.setProperty("color", null);
    });
    run("color: red", (style) => {
      style.setProperty("color", null);
    });
    run("", (style) => {
      style.setProperty("COLOR", "red");
    });
    run("", (style) => {
      style.setProperty("--X", "1");
      style.setProperty("--x", "2");
    });
    run("", (style) => {
      style.setProperty("--a", "  {a}  ");
    });
    run("", (style, element) => {
      element.setAttribute("style", "color: RED; width: abc");
    });
    run("", (style) => {
      style.border = "1px solid red";
      style.borderTopColor = "blue";
    });
    run("", (style) => {
      style.border = "1px solid red";
      style.borderImage = "none";
    });
    run("", (style) => {
      style.borderTopWidth = "medium";
      style.borderTopStyle = "none";
      style.borderTopColor = "currentcolor";
    });
    run("", (style) => {
      style.border = "medium none currentcolor";
    });
    run("", (style) => {
      style.outline = "initial";
    });
    run("", (style) => {
      style.margin = "inherit";
      style.marginTop = "1px";
    });
    run("", (style) => {
      style.transform = "translate(0) rotate(0)";
    });
    run("", (style) => {
      style.transform = "translate(0, 0) scale(1)";
    });
    run("", (style) => {
      style.objectPosition = "center";
    });
    run("", (style) => {
      style.perspectiveOrigin = "top";
    });
    run("", (style) => {
      style.transformOrigin = "top left";
    });
    run("", (style) => {
      style.transformOrigin = "10px";
    });
    run("", (style) => {
      style.backgroundRepeat = "no-repeat no-repeat";
    });
    run("", (style) => {
      style.backgroundRepeat = "repeat no-repeat";
    });
    run("", (style) => {
      style.width = "calc(1in + 1px)";
    });
    run("", (style) => {
      style.width = "calc(10px - 10px)";
    });
    run("", (style) => {
      style.width = "calc(5px + 10%)";
    });
    run("", (style) => {
      style.width = "calc(-5px + 10%)";
    });
    run("", (style) => {
      style.width = "calc(1em + 1px + 1rem)";
    });
    run("", (style) => {
      style.width = "calc(100%/3)";
    });
    run("", (style) => {
      style.width = "calc(100% / 3 - 2 * 1em - 2 * 1px)";
    });
    run("", (style) => {
      style.width = "max(1px, 2px)";
    });
    run("", (style) => {
      style.opacity = "calc(0.5)";
    });
    run("", (style) => {
      style.color = "rgb(0 0 0 / 50%)";
    });
    run("", (style) => {
      style.color = "#00000000";
    });
    run("", (style) => {
      style.color = "rgba(0,0,0,0.1234)";
    });
    run("", (style) => {
      style.width = "0.00001px";
    });
    run("", (style) => {
      style.lineHeight = "0";
    });
    run("", (style) => {
      style.flexGrow = "0";
    });
    run("", (style) => {
      style.gridTemplateAreas = "'a b' 'c d'";
    });
    run("", (style) => {
      style.animationName = "SPIN";
    });
    run("", (style) => {
      style.transitionProperty = "Opacity, TRANSFORM";
    });
    run("", (style) => {
      style.content = String.raw`'a\'b"c'`;
    });
    run("", (style) => {
      style.backgroundImage = String.raw`url(a\ b.png)`;
    });
    run("", (style) => {
      style.listStyleType = "Disc";
    });
    run("", (style) => {
      style.counterReset = "Foo 2";
    });
    run("", (style) => {
      style.willChange = "Transform";
    });
    run("", (style) => {
      style.display = "inline flow-root";
    });
    run("", (style) => {
      style.display = "flex inline";
    });
    run("", (style) => {
      style.textShadow = "red 0 0";
    });
    run("", (style) => {
      style.boxShadow = "none";
    });
    run("", (style) => {
      style.boxShadow = "1px 1px red, inset 0 0 0 1px blue";
    });
    run("", (style) => {
      style.zIndex = "-0";
    });
    run("", (style) => {
      style.width = "-0px";
    });
    run("", (style) => {
      style.width = "1E3PX";
    });
    run("", (style) => {
      style.fontWeight = "550.5";
    });
    run("", (style) => {
      style.aspectRatio = "auto 4/3";
    });
    run("", (style) => {
      style.gridTemplateColumns = "repeat(auto-fill, minmax(100px, 1fr))";
    });
    run("", (style) => {
      style.filter = "drop-shadow(0 0 2px red)";
    });
    run("", (style) => {
      style.color = "RGB(1,2,3)";
    });
    run("", (style) => {
      style.backgroundImage =
        "linear-gradient(to right, #fff 0%, rgba(0,0,0,.5) 100%)";
    });
    return out;
  },
  focusRefusal() {
    const scenarios: Array<[string, string, (box: HTMLElement) => void]> = [
      ["plain", '<button id="t">a</button>', () => {}],
      ["display", '<button id="t" style="display: none">a</button>', () => {}],
      [
        "ancestor",
        '<div style="display: none"><button id="t">a</button></div>',
        () => {},
      ],
      [
        "visibility",
        '<button id="t" style="visibility: hidden">a</button>',
        () => {},
      ],
      [
        "collapse",
        '<button id="t" style="visibility: collapse">a</button>',
        () => {},
      ],
      [
        "revisible",
        '<div style="visibility: hidden"><button id="t" style="visibility: visible">a</button></div>',
        () => {},
      ],
      ["opacity", '<button id="t" style="opacity: 0">a</button>', () => {}],
      [
        "empty",
        '<div id="t" tabindex="0" style="width: 0; height: 0"></div>',
        () => {},
      ],
      [
        "contents",
        '<div id="t" tabindex="0" style="display: contents">a</div>',
        () => {},
      ],
      [
        "details",
        '<details><summary>s</summary><button id="t">a</button></details>',
        () => {},
      ],
      [
        "openDetails",
        '<details open><summary>s</summary><button id="t">a</button></details>',
        () => {},
      ],
      [
        "template",
        '<button id="t">a</button>',
        (box) => {
          box.querySelector<HTMLElement>("#t")?.setAttribute("hidden", "");
        },
      ],
      [
        "styleThenFocus",
        '<button id="t">a</button>',
        (box) => {
          const target = box.querySelector<HTMLElement>("#t");
          if (target != null) target.style.display = "none";
        },
      ],
      [
        "classThenFocus",
        '<style>.gone { display: none }</style><button id="t">a</button>',
        (box) => {
          box.querySelector<HTMLElement>("#t")?.classList.add("gone");
        },
      ],
      [
        "shownThenFocus",
        '<button id="t" style="display: none">a</button>',
        (box) => {
          const target = box.querySelector<HTMLElement>("#t");
          if (target != null) target.style.display = "";
        },
      ],
      [
        "parentShown",
        '<div id="p" style="display: none"><button id="t">a</button></div>',
        (box) => {
          const parent = box.querySelector<HTMLElement>("#p");
          if (parent != null) parent.style.display = "block";
        },
      ],
    ];
    const out: Record<string, boolean> = {};
    for (const [name, markup, prepare] of scenarios) {
      const box = document.createElement("div");
      box.innerHTML = markup;
      document.body.append(box);
      prepare(box);
      const target = box.querySelector<HTMLElement>("#t");
      target?.focus();
      out[name] = document.activeElement === target;
      target?.blur();
      box.remove();
    }
    return out;
  },
  formCollections() {
    const form = document.createElement("form");
    form.innerHTML =
      '<input name="pick" type="radio" value="a"><input name="pick" type="radio" value="b" checked><input name="solo" id="solo"><fieldset><button name="go"></button></fieldset><select name="s"><option>x</option><option selected>y</option><optgroup><option>z</option></optgroup></select><label for="solo">L</label>';
    document.body.append(form);
    const { elements } = form;
    const select = form.querySelector("select")!;
    const { options } = select;
    const pick = elements.namedItem("pick") as RadioNodeList;
    const fieldset = form.querySelector("fieldset")!;
    const solo = form.querySelector<HTMLInputElement>("#solo")!;
    const out: Record<string, unknown> = {
      tags: [
        elements,
        options,
        select.selectedOptions,
        pick,
        fieldset.elements,
        solo.labels ?? null,
      ].map((value) => Object.prototype.toString.call(value)),
      same: [
        form.elements === elements,
        select.options === options,
        Object.is(select.selectedOptions, select.selectedOptions),
        Object.is(solo.labels, solo.labels),
      ],
      lengths: [
        elements.length,
        options.length,
        select.selectedOptions.length,
        pick.length,
        fieldset.elements.length,
        solo.labels?.length,
      ],
      pick: pick.value,
      named: [
        Object.prototype.toString.call(elements.namedItem("solo")),
        elements.namedItem("nothing"),
      ],
      indexed: [options[1]?.textContent, options.selectedIndex],
    };
    pick.value = "a";
    out.picked = [
      pick.value,
      form.querySelector<HTMLInputElement>('[value="a"]')!.checked,
    ];
    options.length = 5;
    out.grown = [options.length, select.length];
    Reflect.set(options, 1, null);
    out.removed = [
      options.length,
      [...options].map((option) => option.textContent),
    ];
    const extra = document.createElement("option");
    extra.textContent = "w";
    options.add(extra, 0);
    options.remove(4);
    out.edited = [...options].map((option) => option.textContent);
    options.length = 1;
    out.shrunk = [options.length, select.selectedIndex];
    form.remove();
    return out;
  },
  ...styleMapProbes,
  ...svgProbes,
  ...reflectionProbes,
};
