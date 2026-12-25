import type { SNDocument } from "#renderer";
import type { Source } from "#web/load";
import { nativeHost } from "#connection";
import { document, frameHostOf, isConnectedNode, ownerOf } from "#renderer";
import {
  authenticate,
  canAuthenticate,
  cancelAuthentication,
  redirectOf,
} from "#web/auth";
import { userActivation } from "#web/events";
import { admit, appOrigin } from "#web/load";
import { logError } from "#web/messaging";
import type { Sandbox } from "./sandbox.ts";
import { sourceOf } from "./csp.ts";
import { FrameContext, windowOf } from "./frame-context.ts";
import { location, navigatingSource } from "./navigation.ts";
import {
  canLeaveApp,
  canNavigatePopup,
  canNavigateTop,
  isOpaque,
  openedSandbox,
  sandboxOf,
} from "./sandbox.ts";

type Opener = {
  source: Source;
  window: object | null;
  document: SNDocument | null;
};

const named = new Map<string, Popup>();

function securityError(
  action: string,
  property: string,
  type = "Window",
): DOMException {
  return new DOMException(
    `Failed to ${action} a named property '${property}' from '${type}': Blocked a frame with origin "${appOrigin()}" from accessing a cross-origin frame.`,
    "SecurityError",
  );
}

const warned = { isDone: false };

export function canOpenOutside(
  href: string,
  sandbox: Sandbox,
  isUser = userActivation.isActive,
): boolean {
  const url = new URL(href);
  if (!canLeaveApp(sandbox, url, appOrigin(), isUser)) {
    logError(
      `Blocked opening '${href}' outside the app, because the frame that asked for it is sandboxed.`,
    );
    return false;
  }
  if (
    openedSandbox(sandbox) != null &&
    url.protocol.startsWith("http") &&
    !warned.isDone
  ) {
    warned.isDone = true;
    console.warn(
      `'${href}' opens in the browser without the sandbox of the frame that opened it. Add 'allow-popups-to-escape-sandbox' to the frame if that's intended.`,
    );
  }
  return true;
}

export function openOutside(href: string, sandbox: Sandbox): void {
  if (canOpenOutside(href, sandbox)) nativeHost()?.openURL?.(href);
}

function signInOf(url: URL, sandbox: Sandbox): URL | null {
  return isOpaque(sandbox) || !canAuthenticate() ? null : redirectOf(url);
}

class Popup {
  private readonly sandbox: Sandbox;
  private readonly opener: Opener;
  private readonly context: FrameContext;
  private readonly name: string;
  private isClosing = false;
  private isSigningIn = false;
  readonly view: object;

  constructor(name: string, hasOpener: boolean, opener: Opener) {
    this.name = name;
    this.opener = opener;
    this.sandbox = openedSandbox(opener.source.sandbox);
    const element = document.createElement("iframe");
    if (name !== "") element.setAttribute("name", name);
    this.context = new FrameContext(
      element,
      () => this.sandbox,
      ({ url }) => {
        this.leave(url);
      },
      () => this.facade(),
      {
        creator: opener.source,
        opener: hasOpener ? opener.window : null,
        isClosed: () => this.isClosing,
        close: () => {
          this.close();
        },
      },
    );
    this.context.start();
    this.view = this.context.view ?? this.facade();
    if (name !== "") named.set(name, this);
  }

  private facade(): object {
    const assign = this.assign.bind(this);
    const location = {
      replace: (url: string) => {
        assign(url, "execute 'replace' on 'Location'");
      },
      get href(): string {
        throw securityError("read", "href", "Location");
      },
      set href(url: string) {
        assign(url, "set a named property 'href' on 'Location'");
      },
    };
    const methods = {
      postMessage: () => {},
      focus: () => {},
      blur: () => {},
      close: () => {
        this.close();
      },
    };
    const proxy: object = new Proxy(methods, {
      get: (target, key) => {
        if (typeof key === "symbol" || key === "then") return;
        switch (key) {
          case "window":
          case "self":
          case "frames":
          case "parent":
          case "top": {
            return key !== "window" && key !== "self" && this.isClosing
              ? null
              : this.view;
          }
          case "opener": {
            return this.isClosing
              ? null
              : (this.context.auxiliary?.opener ?? null);
          }
          case "closed": {
            return this.isClosing;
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
        assign(String(value), "set a named property 'href' on 'Location'");
        return true;
      },
    });
    return proxy;
  }

  private assign(address: string, action: string): void {
    const url = new URL(address, document.URL);
    const initiator = navigatingSource(url, action, (source) =>
      this.isPopupFor(source),
    );
    this.navigate(url, initiator);
  }

  leave(url: URL, isUser = userActivation.isActive): void {
    const redirect = signInOf(url, this.sandbox);
    if (!canOpenOutside(url.href, this.sandbox, isUser)) {
      this.close();
      return;
    }
    if (redirect == null) {
      nativeHost()?.openURL?.(url.href);
      this.close();
      return;
    }
    this.isSigningIn = true;
    this.context.coverWith(this.facade());
    void authenticate(url, redirect).then((result) => {
      this.isSigningIn = false;
      if (this.isClosing) return;
      if (result == null) {
        this.close();
        return;
      }
      this.context.coverWith(null);
      this.navigate(result, this.opener.source);
    });
  }

  isPopupFor(source: SNDocument): boolean {
    return canNavigatePopup(sandboxOf(source), this.opener.document === source);
  }

  navigate(url: URL, initiator: Source | null): void {
    if (!this.isClosing) this.context.frame.navigate(url, initiator);
  }

  close(): void {
    if (this.isClosing) return;
    this.isClosing = true;
    if (named.get(this.name) === this) named.delete(this.name);
    if (this.isSigningIn) cancelAuthentication();
    setTimeout(() => {
      this.context.close();
    }, 0);
  }
}

function isTopTarget(name: string, opener: SNDocument): boolean {
  const host = frameHostOf(opener);
  if (host == null || !isConnectedNode(host)) return false;
  const target = name.toLowerCase();
  return (
    target === "_top" || (target === "_parent" && ownerOf(host) === document)
  );
}

function hasNoOpener(features: string): boolean {
  for (const token of features.toLowerCase().split(/[\s,]+/u)) {
    const [name = "", value = "yes"] = token.split("=", 2);
    if (value !== "no" && (name === "noopener" || name === "noreferrer"))
      return true;
  }
  return false;
}

function blockedWindow(href: string, flag: string): string {
  return `Blocked opening '${href}' in a new window because the request was made in a sandboxed frame whose '${flag}' permission is not set.`;
}

function canOpen(
  sandbox: Sandbox,
  name: string,
  opener: SNDocument,
  existing: Popup | undefined,
): boolean {
  if (sandbox == null) return true;
  return (
    sandbox.has("allow-popups") &&
    name.toLowerCase() !== "_parent" &&
    (existing == null || existing.isPopupFor(opener))
  );
}

function openNamed(
  url: URL,
  name: string,
  hasOpener: boolean,
  opener: SNDocument,
): object | null {
  const sandbox = sandboxOf(opener);
  if (isTopTarget(name, opener)) {
    if (canNavigateTop(sandbox, userActivation.isActive)) {
      location.href = url.href;
      return globalThis;
    }
    logError(blockedWindow(url.href, "allow-top-navigation"));
    return null;
  }
  const existing = named.get(name);
  if (!canOpen(sandbox, name, opener, existing)) {
    logError(blockedWindow(url.href, "allow-popups"));
    return null;
  }
  const isBlank = url.href === "about:blank";
  if (
    existing == null &&
    !isBlank &&
    signInOf(url, openedSandbox(sandbox)) == null
  ) {
    openOutside(url.href, openedSandbox(sandbox));
    return null;
  }
  const source = sourceOf(opener);
  const popup =
    existing ??
    new Popup(name === "_blank" ? "" : name, hasOpener, {
      source,
      window: windowOf(opener) as object | null,
      document: opener,
    });
  if (!isBlank) popup.navigate(url, source);
  return popup.view;
}

export function openFromView(url: URL, window: object, source: Source): void {
  const sandbox = openedSandbox(source.sandbox);
  const verdict = admit({
    kind: "popup",
    url,
    initiator: source,
    parent: null,
    sandbox,
    markup: "",
    body: null,
  });
  if (verdict?.kind === "refused") return;
  if (signInOf(url, sandbox) == null) nativeHost()?.openURL?.(url.href);
  else new Popup("", true, { source, window, document: null }).leave(url, true);
}

export function openWindow(
  url: unknown,
  target: unknown,
  features: unknown,
  opener: SNDocument = document,
): object | null {
  const raw = url == null ? "" : String(url);
  const hasOpener = !hasNoOpener(features == null ? "" : String(features));
  const view = openNamed(
    raw === "" ? new URL("about:blank") : new URL(raw, document.URL),
    target == null ? "_blank" : String(target),
    hasOpener,
    opener,
  );
  return hasOpener ? view : null;
}
