import type { SNDocument, SNElement, SNNode } from "#renderer";
import type { Frame as FrameSpec } from "#web/frame.native";
import type { Source as Initiator, IsolatedPage, Verdict } from "#web/load";
import { nativeHost } from "#connection";
import { mountView } from "#native/view";
import {
  descendants,
  document,
  SNElement as ElementClass,
  flush,
  frameHooks,
  hostFocused,
  interfaces,
  isConnectedNode,
  moving,
  onFlush,
  ownerOf,
  slots,
  tokenList,
  trustedAttribute,
  watchElements,
  watchFrameSources,
  writeAttribute,
} from "#renderer";
import { resolveBlobURL } from "#web/blob-url";
import { deserialize, serializeMessage, transferList } from "#web/clone";
import { isAllowedURL } from "#web/csp";
import {
  dispatch,
  DOMException,
  Event,
  MessageEvent,
  trust,
} from "#web/events";
import { blobBytes } from "#web/form-data";
import FrameView from "#web/frame.native";
import { IntersectionObserver } from "#web/intersection";
import { admit, appOrigin, framedSchemes, isolated, placeOf } from "#web/load";
import { open as openMessage } from "#web/messaging";
import { markupOf } from "#web/page";
import type { Target, Unshown } from "./frame-context.ts";
import type { Sandbox } from "./sandbox.ts";
import type { DOMTokenList } from "./token-list.ts";
import { metaPolicies, parentOf, sourceOf } from "./csp.ts";
import {
  addressOf,
  coveredWindow,
  FrameContext,
  windowOf,
} from "./frame-context.ts";
import { shell } from "./frame-shell.ts";
import { decode, encode } from "./frame-wire.ts";
import { treeHooks } from "./lists.ts";
import { canReach, navigateFromView, navigatingSource } from "./navigation.ts";
import { canOpenOutside, openFromView, openOutside } from "./popup.ts";
import { documentRealms, incumbentWindow } from "./realms.ts";
import { canLeaveApp, isOpaque, sandboxOf, sandboxWithin } from "./sandbox.ts";
import { selectionHooks } from "./selection.ts";
import { SANDBOX_FLAGS } from "./token-list.ts";
import { windowTarget } from "./window-target.ts";

const COPIED = [
  "name",
  "allow",
  "allowfullscreen",
  "referrerpolicy",
  "credentialless",
  "title",
];
const RESTARTS = 2;
const LONG_LIFE = 60_000;
const FORWARDED = ["sandbox", "src", "srcdoc", ...COPIED];
const LAZY_MARGIN = "4000px";
const POST_PREFIX = "Failed to execute 'postMessage' on 'Window': ";

type Source = ["src" | "srcdoc", string];

type Shell =
  | { type: "ready" | "focus"; key: string }
  | { type: "load"; key: string; turn: number }
  | { type: "message"; key: string; data: string; origin: string }
  | { type: "blocked"; key: string; url: string };

const frames = new WeakMap<SNElement, Frame>();
const elements = watchElements("iframe");
const installed = { isDone: false };
const childOrder = new Map<SNDocument, Array<SNElement>>();
const indexed = new WeakMap<object, number>();

function securityError(action: string, property: string): DOMException {
  return new DOMException(
    `Failed to ${action} a named property '${property}' from 'Window': Blocked a frame with origin "${appOrigin()}" from accessing a cross-origin frame.`,
    "SecurityError",
  );
}

function targetOriginOf(options: unknown): string {
  const raw: unknown =
    typeof options === "object" && options != null
      ? Reflect.get(options, "targetOrigin")
      : options;
  const text = String(raw ?? "/");
  if (text === "*") return text;
  if (text === "/") return appOrigin();
  try {
    return new URL(text).origin;
  } catch {
    throw new DOMException(
      `${POST_PREFIX}Invalid target origin '${text}' in a call to 'postMessage'.`,
      "SyntaxError",
    );
  }
}

function transferOf(options: unknown, transfer: unknown): Array<unknown> {
  return transfer === undefined
    ? transferList(typeof options === "object" ? options : null, POST_PREFIX)
    : transferList(transfer, POST_PREFIX);
}

export const postMessage = Object.defineProperties(
  (...args: Array<unknown>): void => {
    if (args.length === 0)
      throw new TypeError(
        `${POST_PREFIX}1 argument required, but only 0 present.`,
      );
    const [message, options, transfer] = args;
    const targetOrigin = targetOriginOf(options);
    const { bytes, ports } = serializeMessage(
      message,
      transferOf(options, transfer),
      POST_PREFIX,
    );
    const source = incumbentWindow();
    setTimeout(() => {
      const origin = appOrigin();
      if (targetOrigin !== "*" && targetOrigin !== origin) return;
      const opened = openMessage(bytes.buffer, ports);
      const event =
        opened == null
          ? new MessageEvent("messageerror", { origin, source })
          : new MessageEvent("message", {
              data: opened.data,
              origin,
              ports: opened.ports,
              source,
            });
      trust(event);
      dispatch(windowTarget, event);
    }, 0);
  },
  { length: { value: 1 }, name: { value: "postMessage" } },
);

function blobMarkup(url: string): string | null {
  const blob = resolveBlobURL(url);
  return blob == null
    ? null
    : markupOf(blob.type, new TextDecoder().decode(blobBytes(blob)));
}

function attributesOf(
  element: SNElement,
  source: Source | null,
  sandbox: Sandbox,
): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  if (sandbox != null) out.push(["sandbox", [...sandbox].join(" ")]);
  if (source != null) out.push(source);
  else if (element.hasAttribute("src")) out.push(["src", element.src]);
  const copied = source == null ? ["srcdoc", ...COPIED] : COPIED;
  for (const name of copied) {
    const value = element.getAttribute(name);
    if (value != null) out.push([name, value]);
  }
  return out;
}

class Frame {
  private view: ReturnType<typeof mountView<FrameSpec>> = null;
  private observer: IntersectionObserver | null = null;
  private sent = new Map<string, string>();
  private queue: Array<string> = [];
  private key = "";
  private isReady = false;
  private isLoading = false;
  private turn = 0;
  private isNear = false;
  private isUnchecked = false;
  private local: FrameContext | null = null;
  private proxy: object | null = null;
  private policies: Array<string> = [];
  private address = new URL("about:blank");
  private initiator: Initiator | null = null;
  private source: Source | null = null;
  private refusal: Verdict | null = null;
  private sandbox: Sandbox = null;
  private requested: Sandbox | undefined;
  private hasNavigated = false;
  private hasMoved = false;
  private restarts = 0;
  private createdAt = 0;
  readonly element: SNElement;
  readonly window: object;

  constructor(element: SNElement) {
    this.element = element;
    this.window = this.crossOriginWindow();
  }

  private crossOriginWindow(): object {
    const navigate = this.navigate.bind(this);
    const location = {
      replace: (url: string) => {
        navigate(url, true, "execute 'replace' on 'Location'");
      },
      get href(): string {
        throw securityError("read", "href");
      },
      set href(url: string) {
        navigate(url, false, "set a named property 'href' on 'Location'");
      },
    };
    const methods = {
      postMessage: (
        message: unknown,
        options?: unknown,
        transfer?: unknown,
      ) => {
        this.post(message, options, transfer);
      },
      focus: () => {},
      blur: () => {},
      close: () => {},
    };
    const proxy: object = new Proxy(methods, {
      get: (target, key) => {
        if (typeof key === "symbol" || key === "then") return;
        switch (key) {
          case "window":
          case "self":
          case "frames": {
            return proxy;
          }
          case "parent":
          case "top": {
            return globalThis;
          }
          case "opener": {
            return null;
          }
          case "closed": {
            return !isConnectedNode(this.element);
          }
          case "length": {
            return 0;
          }
          case "location": {
            return location;
          }
          case "postMessage":
          case "focus":
          case "blur":
          case "close": {
            return target[key];
          }
          default: {
            throw securityError("read", key);
          }
        }
      },
      set: (_, key, value) => {
        if (key !== "location") throw securityError("set", String(key));
        navigate(
          String(value),
          false,
          "set a named property 'href' on 'Location'",
        );
        return true;
      },
    });
    return proxy;
  }

  private post(message: unknown, options: unknown, transfer: unknown): void {
    const targetOrigin = targetOriginOf(options);
    const cloned = serializeMessage(
      message,
      transferOf(options, transfer),
      POST_PREFIX,
    );
    if (cloned.ports.length > 0)
      throw new DOMException(
        `${POST_PREFIX}A MessagePort cannot be transferred to a frame on this platform.`,
        "DataCloneError",
      );
    if (this.view == null) return;
    this.run(
      `__nativium.post(${JSON.stringify(encode(deserialize(cloned.bytes)))}, ${JSON.stringify(targetOrigin)})`,
    );
  }

  private navigate(
    address: string,
    isReplacing: boolean,
    action: string,
  ): void {
    const url = new URL(address, document.URL);
    const owner = ownerOf(this.element);
    const initiator = navigatingSource(url, action, (source) =>
      canReach(owner, source),
    );
    if (this.local != null) {
      this.local.frame.assign(url.href, isReplacing ? "replace" : "auto");
      return;
    }
    if (this.view == null) return;
    const sandbox = this.liveSandbox;
    if (placeOf(url, sandbox) === "engine") {
      this.sandbox = sandbox;
      this.source = ["src", url.href];
      this.openLocal({ url, initiator });
      return;
    }
    const verdict = admit({
      kind: "frame",
      url,
      initiator,
      parent: parentOf(owner),
      sandbox,
      markup: "",
      body: null,
    });
    if (verdict?.kind === "isolated" || verdict?.kind === "outside")
      this.leave(verdict);
    else if (verdict?.kind === "refused" && verdict.isShown) {
      this.refusal = verdict;
      this.openLocal({ url, initiator });
    }
  }

  private run(script: string): void {
    if (this.view == null) return;
    if (!this.isReady) {
      this.queue.push(script);
      return;
    }
    this.view.methods.run(script);
  }

  private get isWaiting(): boolean {
    return (
      this.view == null &&
      !this.isNear &&
      this.element.getAttribute("loading")?.toLowerCase() === "lazy"
    );
  }

  private observe(): void {
    if (this.observer != null) return;
    this.observer = new IntersectionObserver(
      (entries) => {
        if (entries.every((entry) => !entry.isIntersecting)) return;
        this.isNear = true;
        this.observer?.disconnect();
        this.observer = null;
        if (this.isUnchecked) this.check();
        this.sync();
      },
      { rootMargin: LAZY_MARGIN },
    );
    this.observer.observe(this.element);
  }

  private get liveSandbox(): Sandbox {
    return sandboxWithin(
      sandboxOf(ownerOf(this.element)),
      this.element.getAttribute("sandbox"),
    );
  }

  private get isLocal(): boolean {
    if (this.refusal != null) return true;
    if (isOpaque(this.sandbox)) return false;
    if (this.source != null)
      return placeOf(new URL(this.source[1]), this.sandbox) === "engine";
    const url = this.element.hasAttribute("srcdoc")
      ? null
      : addressOf(this.element);
    return url == null || placeOf(url, this.sandbox) !== "isolated";
  }

  private check(): void {
    const { element, sandbox } = this;
    const url = addressOf(element);
    this.refusal = null;
    this.isUnchecked = false;
    if (url == null || element.hasAttribute("srcdoc") || this.isLocal) return;
    this.isUnchecked = this.isWaiting;
    if (this.isUnchecked) return;
    const owner = ownerOf(element);
    const verdict = admit({
      kind: "frame",
      url,
      initiator: sourceOf(owner),
      parent: parentOf(owner),
      sandbox,
      markup: "",
      body: null,
    });
    if (verdict?.kind === "refused") this.refusal = verdict;
  }

  private begin(): boolean {
    if (this.requested === undefined && this.hasNavigated) return false;
    this.sandbox =
      this.requested === undefined ? this.liveSandbox : this.requested;
    this.requested = undefined;
    this.hasNavigated = true;
    this.aim(null);
    this.check();
    return true;
  }

  private aim(remote: URL | null, initiator: Initiator | null = null): void {
    const { element } = this;
    const isInline = remote == null && element.hasAttribute("srcdoc");
    this.restarts = 0;
    this.initiator = initiator;
    this.address = isInline
      ? new URL("about:srcdoc")
      : (remote ?? addressOf(element) ?? new URL("about:blank"));
    this.source = remote == null ? null : ["src", remote.href];
    if (isInline || !isOpaque(this.sandbox)) return;
    const { href } = this.address;
    const content = href.startsWith("blob:") ? blobMarkup(href) : null;
    if (content != null) this.source = ["srcdoc", content];
  }

  private leave(verdict: Unshown): void {
    const { kind, url, sandbox } = verdict;
    if (kind === "outside") {
      openOutside(url.href, sandbox);
      return;
    }
    this.refusal = null;
    this.isUnchecked = false;
    this.sandbox = sandbox;
    const isOwn =
      url.href === "about:srcdoc" && this.element.hasAttribute("srcdoc");
    this.aim(isOwn ? null : url, verdict.initiator);
    this.show(true);
  }

  private start(): IsolatedPage {
    const { address: url, element, sandbox } = this;
    const owner = ownerOf(element);
    const initiator = this.initiator ?? sourceOf(owner);
    return isolated({ url, initiator, parent: parentOf(owner), sandbox });
  }

  private show(isNavigating: boolean): void {
    if (this.local != null) {
      this.closeLocal();
      this.proxy = coveredWindow(this.window, this.proxy);
    }
    if (!FrameView.supported) {
      this.destroy();
      return;
    }
    if (this.isWaiting) {
      this.observe();
      return;
    }
    if (!isNavigating && this.restarts > RESTARTS) return;
    if (isNavigating || this.view == null) {
      this.warnOfMissingPage();
      const { policies, sandbox } = this.start();
      this.sandbox = sandbox;
      if (
        this.view != null &&
        !this.isLoading &&
        JSON.stringify(policies) === JSON.stringify(this.policies)
      )
        this.forward(sandbox, true);
      else {
        this.destroy();
        this.create(policies);
      }
      this.isLoading = true;
    }
    this.forward(this.isLoading ? this.sandbox : this.liveSandbox, false);
  }

  private forward(sandbox: Sandbox, isNavigating: boolean): void {
    const next = new Map(attributesOf(this.element, this.source, sandbox));
    const source = next.has("srcdoc") ? "srcdoc" : "src";
    if (isNavigating) this.sent.delete(source);
    for (const name of FORWARDED) {
      const value = next.get(name);
      if (value === this.sent.get(name)) continue;
      if (name === "src" || name === "srcdoc") this.turn += 1;
      this.run(
        `__nativium.set(${JSON.stringify(name)}, ${JSON.stringify(value ?? null)})`,
      );
    }
    this.sent = next;
  }

  private create(policies: Array<string>): void {
    const attributes = attributesOf(this.element, this.source, this.sandbox);
    this.sent = new Map(attributes);
    this.key = crypto.randomUUID();
    this.isReady = false;
    this.turn = 0;
    this.queue = [];
    this.createdAt = Date.now();
    this.policies = policies;
    const page = [
      document.URL,
      shell(attributes, this.key, appOrigin(), policies),
    ];
    this.view = mountView(FrameView, this.element, {
      page,
      schemes: framedSchemes(),
      onopen: ({ url }) => {
        const isTapped = /^https?:/iu.test(url);
        const canLeave = (isUser: boolean): boolean =>
          canLeaveApp(this.sandbox, new URL(url), appOrigin(), isUser);
        if (!isTapped && canLeave(true) && !canLeave(false))
          console.warn(
            `'${url}' wasn't opened, because Nativium can't tell yet whether a link in an isolated frame was tapped, and the frame's sandbox allows it only after a tap. Add 'allow-top-navigation-to-custom-protocols' to the frame to open it.`,
          );
        else if (canOpenOutside(url, this.sandbox, isTapped))
          openFromView(new URL(url), this.contentWindow, {
            url: this.source?.[1] ?? this.element.src,
            origin: "null",
            referrer: "",
            policies: null,
            self: "",
            sandbox: this.sandbox,
          });
      },
      onnavigate: ({ url }) => {
        const next = URL.parse(url);
        if (next != null) navigateFromView(next);
      },
      onmessage: ({ data }) => {
        this.receive(data);
      },
      onended: () => {
        this.ended();
      },
    });
  }

  private ended(): void {
    this.destroy();
    if (Date.now() - this.createdAt >= LONG_LIFE) this.restarts = 0;
    this.restarts += 1;
    if (this.restarts > RESTARTS) {
      console.warn(
        "An iframe stays blank until the app navigates it, because its web process ended three times in a row, each time within a minute.",
      );
      return;
    }
    const live = this.liveSandbox;
    if (live != null)
      this.sandbox = sandboxWithin(this.sandbox, [...live].join(" "));
    this.show(true);
  }

  private receive(data: string): void {
    const shellEvent = JSON.parse(data) as Shell;
    if (shellEvent.key !== this.key) return;
    switch (shellEvent.type) {
      case "ready": {
        this.isReady = true;
        const queued = this.queue;
        this.queue = [];
        for (const script of queued) this.run(script);
        break;
      }
      case "load": {
        if (shellEvent.turn === this.turn) {
          this.isLoading = false;
          this.forward(this.liveSandbox, false);
        }
        const event = new Event("load");
        trust(event);
        dispatch(this.element, event);
        break;
      }
      case "focus": {
        hostFocused(slots(this.element).nodeId);
        break;
      }
      case "blocked": {
        const { list, policies } = parentOf(ownerOf(this.element));
        const { url } = shellEvent;
        isAllowedURL(list, "frame-src", url === "" ? "data:" : url, {
          policies,
        });
        break;
      }
      case "message": {
        const event = new MessageEvent("message", {
          data: decode(shellEvent.data),
          origin: shellEvent.origin,
          source: this.contentWindow,
        });
        trust(event);
        dispatch(windowTarget, event);
        break;
      }
    }
  }

  private warnOfMissingPage(): void {
    if (!isOpaque(this.sandbox)) return;
    const { element, source } = this;
    if (source == null ? element.hasAttribute("srcdoc") : source[0] !== "src")
      return;
    const url = source?.[1] ?? element.src;
    if (url.startsWith("blob:"))
      console.warn(
        `'${url}' isn't shown, because a frame sandboxed without 'allow-same-origin' shows only HTML and text from a blob: URL that hasn't been revoked.`,
      );
    else if (url.startsWith("http") && new URL(url).origin === appOrigin())
      console.warn(
        `'${url}' loads from the network, not from the app's bundled files, because its frame is sandboxed without 'allow-same-origin'. In a release build, it stays blank unless a server answers at that address.`,
      );
  }

  private restart(): void {
    this.closeLocal();
    this.destroy();
    this.proxy = null;
    this.requested = undefined;
    this.refusal = null;
    this.hasNavigated = false;
    this.hasMoved = false;
  }

  private openLocal(target: Target | null = null): void {
    this.destroy();
    this.local = new FrameContext(
      this.element,
      () => this.liveSandbox,
      (verdict) => {
        this.leave(verdict);
      },
      () => this.window,
      null,
      this.proxy,
    );
    this.proxy = this.local.view;
    this.local.start(this.sandbox, this.refusal, target);
  }

  private closeLocal(): void {
    const { local } = this;
    this.local = null;
    local?.close();
  }

  async read(): Promise<unknown> {
    const { view } = this;
    if (view == null || !this.isReady) return null;
    const text = await view.methods.evaluate("__nativium.read()");
    return text === "" ? null : (JSON.parse(text) as unknown);
  }

  restrict(policy: string): void {
    if (this.view != null) this.policies.push(policy);
    this.run(`__nativium.restrict(${JSON.stringify(policy)})`);
  }

  get contentWindow(): object {
    if (this.local != null) return this.local.view ?? this.window;
    this.proxy ??= coveredWindow(this.window, null);
    return this.proxy;
  }

  get contentDocument(): SNDocument | null {
    return this.local?.isOpaque === false ? this.local.document : null;
  }

  request(): void {
    const isPending = this.requested !== undefined;
    this.requested = this.liveSandbox;
    if (isPending) return;
    queueMicrotask(() => {
      flush();
      if (this.requested !== undefined) this.sync();
    });
  }

  move(): void {
    this.hasMoved = true;
  }

  insert(): void {
    if (this.hasMoved) this.restart();
    if (this.local != null) return;
    this.begin();
    if (this.isLocal) this.openLocal();
  }

  sync(): void {
    const { element } = this;
    if (!isConnectedNode(element)) {
      this.restart();
      return;
    }
    if (this.hasMoved) this.restart();
    const isNavigating = this.begin();
    if (this.isLocal) {
      if (this.local == null) this.openLocal();
      else
        this.local.sync(isNavigating, {
          sandbox: this.sandbox,
          refusal: this.refusal,
        });
      return;
    }
    this.show(isNavigating);
  }

  destroy(): void {
    this.observer?.disconnect();
    this.observer = null;
    this.isNear = false;
    this.view?.close();
    this.view = null;
    this.isReady = false;
    this.queue = [];
  }
}

function frameOf(element: SNElement): Frame {
  const found = frames.get(element);
  if (found != null) return found;
  const created = new Frame(element);
  frames.set(element, created);
  return created;
}

export function loadedFrame(element: SNElement): Frame | null {
  return slots(element).tag === "iframe" ? (frames.get(element) ?? null) : null;
}

export function childFrames(owner: SNDocument): Array<SNElement> {
  return childOrder.get(owner) ?? [];
}

export function documentTree(
  owner: SNDocument = document,
  found: Array<SNDocument> = [],
): Array<SNDocument> {
  found.push(owner);
  for (const frame of childFrames(owner)) {
    const inner = frames.get(frame)?.contentDocument;
    if (inner != null) documentTree(inner, found);
  }
  return found;
}

function* framesIn(node: SNNode): Generator<SNElement> {
  if (elements.size === 0 || !(node instanceof ElementClass)) return;
  if (slots(node).tag === "iframe") yield node;
  for (const element of descendants(node))
    if (slots(element).tag === "iframe") yield element;
}

function inDocumentTree(element: SNElement): SNDocument | null {
  const owner = ownerOf(element);
  return element.getRootNode() === owner ? owner : null;
}

function attached(node: SNNode): void {
  for (const element of framesIn(node)) {
    const owner = inDocumentTree(element);
    if (owner == null) continue;
    const order = childOrder.get(owner) ?? [];
    childOrder.set(owner, order);
    if (!order.includes(element)) order.push(element);
  }
}

function detaching(node: SNNode): void {
  const owners = new Set<SNDocument>();
  for (const element of framesIn(node)) {
    if (!moving.isActive) frames.get(element)?.move();
    const owner = ownerOf(element);
    const order = childOrder.get(owner);
    if (!order?.includes(element)) continue;
    order.splice(order.indexOf(element), 1);
    if (order.length === 0) childOrder.delete(owner);
    owners.add(owner);
  }
  for (const owner of owners) syncIndices(owner);
}

function indexFailure(
  operation: "defineProperty" | "set" | "deleteProperty",
  index: number,
): TypeError {
  if (operation === "deleteProperty")
    return new TypeError(
      `Failed to delete an indexed property [${index}] from 'Window': Index property deleter is not supported.`,
    );
  return new TypeError(
    `Failed to set an indexed property [${index}] on 'Window': ${operation === "set" ? "Indexed" : "Index"} property setter is not supported.`,
  );
}

function ownIndices(global: object): void {
  const native = nativeHost();
  if (native?.setGlobalIndexHandler == null || indexed.has(global)) return;
  native.setGlobalIndexHandler(global, (operation, index, shouldThrow) => {
    if (operation === "deleteProperty" && index >= (indexed.get(global) ?? 0))
      return true;
    if (shouldThrow) throw indexFailure(operation, index);
    return operation !== "deleteProperty";
  });
}

function putIndex(global: object, index: number, value: unknown): void {
  const native = nativeHost();
  if (native?.setGlobalIndex != null) {
    native.setGlobalIndex(global, index, value);
    return;
  }
  if (value === undefined) {
    Reflect.deleteProperty(global, String(index));
    return;
  }
  Object.defineProperty(global, String(index), {
    value,
    writable: false,
    enumerable: true,
    configurable: true,
  });
}

function syncIndices(owner: SNDocument): void {
  const window = windowOf(owner);
  if (typeof window !== "object" || window == null) return;
  const global = documentRealms.get(owner) ?? window;
  ownIndices(global);
  const order = childFrames(owner);
  const previous = indexed.get(global) ?? 0;
  indexed.set(global, order.length);
  const views = isOpaque(sandboxOf(owner)) ? [global, window] : [global];
  for (const view of views) {
    for (const [index, element] of order.entries())
      putIndex(view, index, frameOf(element).contentWindow);
    for (let index = order.length; index < previous; index += 1)
      putIndex(view, index, undefined);
  }
}

function syncAllIndices(): void {
  syncIndices(document);
  for (const owner of childOrder.keys())
    if (owner !== document) syncIndices(owner);
}

function syncFrames(): void {
  for (const element of elements) frameOf(element).sync();
  syncAllIndices();
}

function openLocalFrames(): void {
  for (const element of elements)
    if (isConnectedNode(element)) frameOf(element).insert();
  syncAllIndices();
}

function reflectString(attribute: string): PropertyDescriptor {
  return {
    configurable: true,
    get(this: SNElement) {
      return this.getAttribute(attribute) ?? "";
    },
    set(this: SNElement, value: unknown) {
      this.setAttribute(attribute, String(value));
    },
  };
}

export function installFrames(): void {
  if (installed.isDone) return;
  installed.isDone = true;
  selectionHooks.documents = () => documentTree();
  metaPolicies.added = (owner, policies) => {
    for (const element of childFrames(owner))
      for (const { text } of policies) loadedFrame(element)?.restrict(text);
  };
  const tokens = new WeakMap<SNElement, DOMTokenList>();
  interfaces.define({
    srcdoc: {
      configurable: true,
      get(this: SNElement) {
        return this.getAttribute("srcdoc") ?? "";
      },
      set(this: SNElement, value: unknown) {
        writeAttribute(
          this,
          "srcdoc",
          trustedAttribute(
            this,
            "srcdoc",
            value,
            "Failed to set the 'srcdoc' property on 'HTMLIFrameElement': ",
          ),
        );
      },
    },
    allow: reflectString("allow"),
    allowFullscreen: {
      configurable: true,
      get(this: SNElement) {
        return this.hasAttribute("allowfullscreen");
      },
      set(this: SNElement, value: unknown) {
        this.toggleAttribute("allowfullscreen", value === true);
      },
    },
    sandbox: {
      configurable: true,
      get(this: SNElement) {
        const found =
          tokens.get(this) ?? tokenList(this, "sandbox", SANDBOX_FLAGS);
        tokens.set(this, found);
        return found;
      },
      set(this: SNElement, value: unknown) {
        this.setAttribute("sandbox", String(value));
      },
    },
    contentWindow: {
      configurable: true,
      get(this: SNElement) {
        return isConnectedNode(this) ? frameOf(this).contentWindow : null;
      },
    },
    contentDocument: {
      configurable: true,
      get(this: SNElement) {
        return isConnectedNode(this) ? frameOf(this).contentDocument : null;
      },
    },
  });
  frameHooks.inserted = openLocalFrames;
  frameHooks.removed = (node) => {
    for (const element of framesIn(node))
      if (!isConnectedNode(element)) frames.get(element)?.sync();
  };
  treeHooks.attached.push(attached);
  treeHooks.detaching.push(detaching);
  watchFrameSources((element) => {
    if (isConnectedNode(element)) frameOf(element).request();
  });
  onFlush(syncFrames);
}
