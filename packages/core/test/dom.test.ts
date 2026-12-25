import { chromium } from "playwright-core";
import { afterAll, describe, expect, inject, it } from "vitest";
import { ReadableStream } from "web-streams-polyfill";
import { installWindow } from "#dom/window";
import { nativeHost } from "#renderer";
import { structuredClone } from "#web/clone";
import {
  AbortController,
  AbortSignal,
  CloseEvent,
  ConstructedDOMException,
  CustomEvent,
  ErrorEvent,
  Event,
  EventTarget,
  MessageEvent,
  ProgressEvent,
} from "#web/events";
import { Headers, Request, Response } from "#web/fetch";
import { Blob, File, FormData } from "#web/form-data";
import { IntersectionObserver } from "#web/intersection";
import { BroadcastChannel, MessagePort } from "#web/messaging";
import { TextDecoderStream, TextEncoderStream } from "#web/streams";
import { WebSocket } from "#web/websocket";
import { XMLHttpRequest } from "#web/xhr";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";
import { probes } from "./fixtures/dom-probes.ts";
import { errorProbes } from "./fixtures/error-probes.ts";

const { context: PHONE, meta: PHONE_META } = inject("phone");

launch(Counter);
const host = nativeHost();
if (host == null) throw new Error("the headless host is not connected");
const ORIGIN = "http://app.test/";
host.url = ORIGIN;
installWindow();
Object.assign(globalThis, { FormData, WebSocket, XMLHttpRequest });
const imported = [...document.styleSheets]
  .map((sheet) => (sheet.ownerNode as Element).outerHTML)
  .join("");

const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage(PHONE);
await page.route(`${ORIGIN}**`, async (route) =>
  route.fulfill({
    body: `<!doctype html><html><head>${PHONE_META}${imported}</head><body></body></html>`,
    contentType: "text/html; charset=utf-8",
  }),
);
await page.goto(ORIGIN);

afterAll(async () => {
  await browser.close();
});

describe("the DOM facade matches Chromium", () => {
  for (const [name, probe] of Object.entries(probes)) {
    it(name, async () => {
      const expected: unknown = await page.evaluate(
        `({ ${probe.toString()} })[${JSON.stringify(name)}]()`,
      );
      expect(await probe()).toEqual(expected);
    });
  }
});

function prototypeMembers(): Record<string, Array<string>> {
  const found: Record<string, Array<string>> = {};
  const svg = "http://www.w3.org/2000/svg";
  const host = document.createElement("div");
  host.setAttribute("id", "x");
  const nodes: Array<object> = [
    document,
    host.attachShadow({ mode: "open" }),
    host.getAttributeNode("id") ?? {},
    document.createTextNode(""),
    document.createComment(""),
    document.createDocumentFragment(),
    document.createElementNS("http://www.w3.org/1998/Math/MathML", "mi"),
    document.createElementNS("urn:x", "foo"),
    ..."a abbr address area article aside audio b base bdi bdo blockquote body br button canvas caption cite code col colgroup data datalist dd del details dfn dialog dir div dl dt em embed fieldset figure font footer form frame frameset h1 h2 head header hr html i iframe img input ins kbd label legend li link main map marquee menu meta meter nav noscript object ol optgroup option output p param picture pre progress q s samp script search section select selectedcontent slot small source span strong style sub summary sup table tbody td template textarea tfoot th thead time title tr track u ul var video wbr x-foo xmp"
      .split(" ")
      .map((tag) => document.createElement(tag)),
    ..."a animate animateMotion animateTransform circle clipPath defs desc ellipse feBlend feColorMatrix feComponentTransfer feComposite feConvolveMatrix feDiffuseLighting feDisplacementMap feDistantLight feDropShadow feFlood feFuncA feFuncB feFuncG feFuncR feGaussianBlur feImage feMerge feMergeNode feMorphology feOffset fePointLight feSpecularLighting feSpotLight feTile feTurbulence filter foreignObject g image line linearGradient marker mask metadata mpath path pattern polygon polyline radialGradient rect script set stop style svg switch symbol text textPath title tspan unknownThing use view"
      .split(" ")
      .map((tag) => document.createElementNS(svg, tag)),
  ];
  for (const node of nodes)
    for (
      let prototype: unknown = Object.getPrototypeOf(node);
      typeof prototype === "object" &&
      prototype != null &&
      prototype !== Object.prototype;
      prototype = Object.getPrototypeOf(prototype)
    ) {
      const { name } = (prototype as { constructor: { name: string } })
        .constructor;
      found[name] ??= Object.getOwnPropertyNames(prototype).toSorted(
        (left, right) => left.localeCompare(right),
      );
    }
  return found;
}

it("puts no member on a prototype that Chromium lacks there", async () => {
  const expected = await page.evaluate(prototypeMembers);
  const extra: Record<string, Array<string>> = {};
  for (const [name, members] of Object.entries(prototypeMembers())) {
    const chromium = new Set(expected[name]);
    const ours = members.filter(
      (member) => !chromium.has(member) && !member.startsWith("__"),
    );
    if (ours.length > 0) extra[name] = ours;
  }
  expect(extra).toEqual({});
});

function ownProperties(
  scope: typeof globalThis = globalThis,
): Record<string, Array<string>> {
  const make = (name: string, ...args: Array<unknown>): object =>
    Reflect.construct(
      Reflect.get(scope, name) as new (...rest: Array<unknown>) => object,
      args,
    );
  const svgNamespace = "http://www.w3.org/2000/svg";
  const element = document.createElement("div");
  element.setAttribute("class", "a b");
  element.setAttribute("id", "x");
  element.append("text", document.createElement("span"));
  const host = document.createElement("div");
  const svg = document.createElementNS(svgNamespace, "svg");
  const rect = document.createElementNS(svgNamespace, "rect");
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d") ?? {};
  const offscreen = make("OffscreenCanvas", 1, 1) as OffscreenCanvas;
  const controller = make("AbortController") as AbortController;
  const channel = make("MessageChannel") as MessageChannel;
  const xhr = make("XMLHttpRequest") as XMLHttpRequest;
  const sheet = make("CSSStyleSheet") as CSSStyleSheet;
  sheet.insertRule(".a { color: red }");
  sheet.insertRule("@media (width > 1px) { .a { color: red } }", 1);
  const fileInput = document.createElement("input");
  fileInput.type = "file";
  const form = document.createElement("form");
  form.append(document.createElement("input"));
  const animation = element.animate([], 10);
  const observed = document.createElement("div");
  const records = make("MutationObserver", () => {}) as MutationObserver;
  records.observe(observed, { attributes: true });
  observed.setAttribute("x", "1");
  const video = document.createElement("video");
  customElements.define("own-properties", class extends HTMLElement {});
  const internals = document.createElement("own-properties").attachInternals();
  const events = Object.fromEntries(
    [
      "Event",
      "CustomEvent",
      "UIEvent",
      "MouseEvent",
      "PointerEvent",
      "KeyboardEvent",
      "FocusEvent",
      "InputEvent",
      "SubmitEvent",
      "ToggleEvent",
      "PopStateEvent",
      "HashChangeEvent",
      "PageTransitionEvent",
      "ErrorEvent",
      "MessageEvent",
      "CloseEvent",
      "ProgressEvent",
      "AnimationEvent",
      "TransitionEvent",
      "AnimationPlaybackEvent",
      "ClipboardEvent",
      "FontFaceSetLoadEvent",
      "MediaQueryListEvent",
    ].map((name) => [name, make(name, "x")]),
  );
  const instances: Record<string, object> = {
    element,
    input: document.createElement("input"),
    svg,
    text: document.createTextNode("x"),
    comment: document.createComment("x"),
    fragment: document.createDocumentFragment(),
    shadowRoot: host.attachShadow({ mode: "open" }),
    document,
    classList: element.classList,
    attributes: element.attributes,
    attribute: element.attributes[0] ?? {},
    dataset: element.dataset,
    childNodes: element.childNodes,
    children: element.children,
    rect: element.getBoundingClientRect(),
    rectList: element.getClientRects(),
    validity: document.createElement("input").validity,
    range: document.createRange(),
    staticRange: make("StaticRange", {
      startContainer: element,
      startOffset: 0,
      endContainer: element,
      endOffset: 0,
    }),
    selection: getSelection() ?? {},
    formDataEvent: make("FormDataEvent", "x", { formData: make("FormData") }),
    observer: records,
    mutationRecord: records.takeRecords()[0] ?? {},
    resizeObserver: make("ResizeObserver", () => {}),
    intersectionObserver: make("IntersectionObserver", () => {}),
    treeWalker: document.createTreeWalker(element),
    iterator: document.createNodeIterator(element),
    abort: controller,
    signal: controller.signal,
    implementation: document.implementation,
    doctype: document.doctype ?? {},
    form,
    formElements: form.elements,
    select: document.createElement("select"),
    options: document.createElement("select").options,
    files: fileInput.files ?? {},
    styleSheets: document.styleSheets,
    sheet,
    cssRules: sheet.cssRules,
    styleRule: sheet.cssRules[0] ?? {},
    mediaRule: sheet.cssRules[1] ?? {},
    media: sheet.media,
    animation,
    effect: animation.effect ?? {},
    timeline: document.timeline,
    xpath: document.evaluate("/", document, null, 0, null),
    xpathExpression: document.createExpression("/"),
    xpathEvaluator: make("XPathEvaluator"),
    exception: make("DOMException"),
    headers: make("Headers"),
    request: make("Request", "http://app.test/"),
    response: make("Response"),
    formData: make("FormData"),
    blob: make("Blob"),
    file: make("File", [], "f"),
    xhr,
    xhrUpload: xhr.upload,
    webSocket: make("WebSocket", "ws://app.test/"),
    broadcastChannel: make("BroadcastChannel", "x"),
    messageChannel: channel,
    messagePort: channel.port1,
    matrix: make("DOMMatrix"),
    matrixReadOnly: make("DOMMatrixReadOnly"),
    point: make("DOMPoint"),
    pointReadOnly: make("DOMPointReadOnly"),
    domRect: make("DOMRect"),
    domRectReadOnly: make("DOMRectReadOnly"),
    context,
    path: make("Path2D"),
    imageData: make("ImageData", 1, 1),
    gradient: (context as CanvasRenderingContext2D).createLinearGradient(
      0,
      0,
      1,
      1,
    ),
    pattern:
      (context as CanvasRenderingContext2D).createPattern(canvas, "repeat") ??
      {},
    textMetrics: (context as CanvasRenderingContext2D).measureText("x"),
    offscreen,
    offscreenContext: offscreen.getContext("2d") ?? {},
    dataTransfer: make("DataTransfer"),
    localStorage,
    sessionStorage,
    history,
    location,
    navigator,
    screen,
    visualViewport: visualViewport ?? {},
    mediaQueryList: matchMedia("(width > 1px)"),
    userActivation: navigator.userActivation,
    timeRanges: video.buffered,
    fonts: document.fonts,
    customElements,
    internals,
    states: internals.states,
    svgLength: svg.createSVGLength(),
    svgAngle: svg.createSVGAngle(),
    svgMatrix: svg.createSVGMatrix(),
    svgPoint: svg.createSVGPoint(),
    svgRect: svg.createSVGRect(),
    svgNumber: svg.createSVGNumber(),
    svgTransform: svg.createSVGTransform(),
    animatedLength: rect.x,
    animatedLengthValue: rect.x.baseVal,
    viewBox: svg.viewBox,
    preserveAspectRatio: svg.preserveAspectRatio,
    unitValue: make("CSSUnitValue", 1, "px"),
    keywordValue: make("CSSKeywordValue", "auto"),
    styleMap: element.attributeStyleMap,
    computedStyleMap: element.computedStyleMap(),
    textEncoderStream: make("TextEncoderStream"),
    textDecoderStream: make("TextDecoderStream"),
  };
  return Object.fromEntries(
    Object.entries(Object.assign(instances, events)).map(([name, instance]) => [
      name,
      Object.getOwnPropertyNames(instance),
    ]),
  );
}

const web: typeof globalThis = Object.assign(
  Object.create(globalThis, {
    document: { value: document },
  }) as typeof globalThis,
  {
    AbortController,
    AbortSignal,
    BroadcastChannel,
    CustomEvent,
    Event,
    EventTarget,
    FormData,
    Headers,
    IntersectionObserver,
    MessagePort,
    ReadableStream,
    Request,
    Response,
    structuredClone,
  },
);

it("keeps instance state off the instance, as Chromium does", async () => {
  expect(
    ownProperties(
      Object.assign(Object.create(web) as typeof globalThis, {
        Blob,
        CloseEvent,
        DOMException: ConstructedDOMException,
        ErrorEvent,
        File,
        MessageEvent,
        ProgressEvent,
        TextDecoderStream,
        TextEncoderStream,
      }),
    ),
  ).toEqual(await page.evaluate(`(${ownProperties.toString()})()`));
});

describe("web API errors match Chromium", () => {
  for (const [name, probe] of Object.entries(errorProbes)) {
    it(name, async () => {
      const expected: unknown = await page.evaluate(
        `({ ${probe.toString()} })[${JSON.stringify(name)}](globalThis)`,
      );
      const actual = await probe(web);
      expect(actual).toEqual(expected);
    });
  }
});
