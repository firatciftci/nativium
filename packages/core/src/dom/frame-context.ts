import type { SNDocument, SNElement } from "#renderer";
import {
  attachFrame,
  document,
  SNElement as ElementClass,
  frameRootOf,
  frameViewport,
  hitElement,
  ownerOf,
  pointArguments,
  retarget,
  setDocumentMode,
  setFrameWindow,
} from "#renderer";
import { dispatch, Event, EventTarget, MessageEvent, trust } from "#web/events";
import { renderDocument } from "./document-members.ts";
import { frameMembers, newDocument } from "./documents.ts";
import { matchMediaIn } from "./window.ts";

const OWN = new Set([
  "window",
  "self",
  "frames",
  "parent",
  "top",
  "frameElement",
  "document",
  "location",
  "length",
  "name",
  "origin",
  "innerWidth",
  "innerHeight",
  "outerWidth",
  "outerHeight",
  "scrollX",
  "scrollY",
  "pageXOffset",
  "pageYOffset",
  "scrollTo",
  "scroll",
  "scrollBy",
  "closed",
  "opener",
  "getSelection",
  "matchMedia",
  "postMessage",
  "focus",
  "blur",
  "close",
  "print",
]);

const SCRIPTED = /<script[\s/>]|\son[a-z]+\s*=|javascript:/i;

const contexts = new WeakMap<SNDocument, FrameContext>();

export function isLocalFrame(element: SNElement): boolean {
  const srcdoc = element.getAttribute("srcdoc");
  if (srcdoc != null) return !SCRIPTED.test(srcdoc);
  const src = element.getAttribute("src")?.trim() ?? "";
  return src === "" || src.toLowerCase() === "about:blank";
}

function appOrigin(): string {
  try {
    return new URL(document.URL).origin;
  } catch {
    return "null";
  }
}

function windowOf(owner: SNDocument): unknown {
  return owner === document ? globalThis : owner.defaultView;
}

export class FrameWindow extends EventTarget {
  #context: FrameContext;

  constructor(context: FrameContext) {
    super();
    this.#context = context;
    for (const name of Object.getOwnPropertyNames(globalThis)) {
      if (OWN.has(name) || name.startsWith("on") || Reflect.has(this, name))
        continue;
      Object.defineProperty(this, name, {
        configurable: true,
        get: (): unknown => Reflect.get(globalThis, name),
      });
    }
  }

  get #scroller(): SNElement | null {
    return this.#context.document.scrollingElement;
  }

  get window(): this {
    return this;
  }

  get self(): this {
    return this;
  }

  get frames(): this {
    return this;
  }

  get parent(): unknown {
    return this.closed ? null : windowOf(ownerOf(this.#context.element));
  }

  get top(): unknown {
    return this.closed ? null : globalThis;
  }

  get frameElement(): SNElement | null {
    return this.closed ? null : this.#context.element;
  }

  get document(): SNDocument {
    return this.#context.document;
  }

  get location(): Record<string, unknown> {
    const href = this.#context.document.URL;
    const [protocol = "", pathname = ""] = href.split(":", 2);
    return {
      href,
      origin: appOrigin(),
      protocol: `${protocol}:`,
      host: "",
      hostname: "",
      port: "",
      pathname,
      search: "",
      hash: "",
      ancestorOrigins: [appOrigin()],
      toString: () => href,
      assign: () => {},
      replace: () => {},
      reload: () => {},
    };
  }

  get length(): number {
    return this.#context.document.querySelectorAll("iframe").length;
  }

  get name(): string {
    return this.#context.element.getAttribute("name") ?? "";
  }

  get origin(): string {
    return appOrigin();
  }

  get innerWidth(): number {
    return Math.round(frameViewport(this.#context.document)[2]);
  }

  get innerHeight(): number {
    return Math.round(frameViewport(this.#context.document)[3]);
  }

  get outerWidth(): number {
    return this.innerWidth;
  }

  get outerHeight(): number {
    return this.innerHeight;
  }

  get scrollX(): number {
    return this.#scroller?.scrollLeft ?? 0;
  }

  get scrollY(): number {
    return this.#scroller?.scrollTop ?? 0;
  }

  get pageXOffset(): number {
    return this.scrollX;
  }

  get pageYOffset(): number {
    return this.scrollY;
  }

  scrollTo(...args: Parameters<SNElement["scrollTo"]>): void {
    this.#scroller?.scrollTo(...args);
  }

  scroll(...args: Parameters<SNElement["scrollTo"]>): void {
    this.#scroller?.scrollTo(...args);
  }

  scrollBy(...args: Parameters<SNElement["scrollBy"]>): void {
    this.#scroller?.scrollBy(...args);
  }

  get closed(): boolean {
    return this.#context.window !== this || !this.#context.element.isConnected;
  }

  get opener(): null {
    return null;
  }

  getSelection(): unknown {
    return this.#context.document.getSelection();
  }

  matchMedia(query: unknown): unknown {
    return matchMediaIn(String(query), frameRootOf(this.#context.document));
  }

  postMessage(message: unknown, options?: unknown): void {
    const target: unknown =
      typeof options === "object" && options != null
        ? Reflect.get(options, "targetOrigin")
        : options;
    const origin = appOrigin();
    if (target != null && target !== "*" && target !== "/" && target !== origin)
      return;
    const data: unknown = structuredClone(message);
    setTimeout(() => {
      const event = new MessageEvent("message", {
        data,
        origin,
        source: globalThis,
      });
      trust(event);
      dispatch(this, event);
    }, 0);
  }

  focus(): void {
    const { body } = this.#context.document;
    if (Reflect.get(body, "isContentEditable") === true) body.focus();
  }

  blur(): void {}

  close(): void {}

  print(): void {
    const print = Reflect.get(globalThis, "print");
    if (typeof print === "function") Reflect.apply(print, globalThis, []);
  }
}

export class FrameContext {
  private srcdoc: string | null = null;
  readonly element: SNElement;
  document: SNDocument;
  window: FrameWindow | null = null;

  constructor(element: SNElement) {
    this.element = element;
    this.window = new FrameWindow(this);
    this.document = newDocument("text/html", "about:blank");
  }

  private blank(): SNDocument {
    const created = newDocument("text/html", "about:blank");
    this.attach(created);
    renderDocument(created, "");
    return created;
  }

  private attach(owner: SNDocument): void {
    contexts.set(owner, this);
    attachFrame(this.element, owner);
    if (this.window != null) setFrameWindow(owner, this.window);
  }

  private load(): void {
    const event = new Event("load");
    trust(event);
    dispatch(this.element, event);
  }

  start(): void {
    this.document = this.blank();
    if (this.element.hasAttribute("srcdoc")) this.sync();
    else this.load();
  }

  sync(): void {
    const srcdoc = this.element.getAttribute("srcdoc");
    if (srcdoc === this.srcdoc) return;
    this.srcdoc = srcdoc;
    const { window } = this;
    setTimeout(() => {
      if (this.window !== window || this.srcdoc !== srcdoc) return;
      const next = newDocument(
        "text/html",
        srcdoc == null ? "about:blank" : "about:srcdoc",
      );
      this.attach(next);
      renderDocument(next, srcdoc ?? "");
      if (srcdoc != null) setDocumentMode(next, "no-quirks");
      this.document = next;
      this.load();
    }, 0);
  }

  close(): void {
    this.window = null;
    attachFrame(this.element, null);
  }
}

function frameHit(owner: SNDocument, args: Array<unknown>): SNElement | null {
  const [x, y] = pointArguments(args, "elementFromPoint", "Document");
  const [left, top, width, height] = frameViewport(owner);
  if (x < 0 || y < 0 || x > width || y > height) return null;
  const hit = hitElement(x + left, y + top);
  if (hit == null) return null;
  const found = retarget(hit, owner);
  return found instanceof ElementClass && ownerOf(found) === owner
    ? found
    : null;
}

frameMembers.defaultView = {
  get: (owner) => {
    const context = contexts.get(owner);
    return context?.document === owner ? context.window : null;
  },
};
frameMembers.elementFromPoint = {
  value: (owner, ...args) => frameHit(owner, args),
};
