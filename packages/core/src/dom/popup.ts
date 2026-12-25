import type { SNDocument } from "#renderer";
import { nativeHost } from "#connection";
import { document, frameHostOf, isConnectedNode, ownerOf } from "#renderer";
import {
  authenticate,
  canAuthenticate,
  cancelAuthentication,
  redirectOf,
} from "#web/auth";
import { realmHost } from "#web/classic-script";
import { userActivation } from "#web/events";
import { logError } from "#web/messaging";
import type { Sandbox } from "./sandbox.ts";
import { FrameContext, windowOf } from "./frame-context.ts";
import { location, referrerOf } from "./navigation.ts";
import {
  canLeaveApp,
  canNavigateTop,
  openedSandbox,
  sandboxOf,
} from "./sandbox.ts";

const named = new Map<string, Popup>();

function appOrigin(): string {
  try {
    return new URL(document.URL).origin;
  } catch {
    return "null";
  }
}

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

class Popup {
  private readonly sandbox: Sandbox;
  private readonly opener: SNDocument;
  private readonly context: FrameContext;
  private readonly name: string;
  private isClosing = false;
  private isSigningIn = false;
  readonly view: object;

  constructor(name: string, hasOpener: boolean, opener: SNDocument) {
    this.name = name;
    this.opener = opener;
    this.sandbox = openedSandbox(sandboxOf(opener));
    const element = document.createElement("iframe");
    if (name !== "") element.setAttribute("name", name);
    this.context = new FrameContext(
      element,
      () => this.sandbox,
      (url) => {
        this.leave(new URL(url));
      },
      {
        opener: hasOpener ? (windowOf(opener) as object) : null,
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
    const location = {
      replace: (url: string) => {
        this.navigate(url);
      },
      get href(): string {
        throw securityError("read", "href", "Location");
      },
      set href(url: string) {
        location.replace(url);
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
            return this.isClosing ? null : windowOf(this.opener);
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
        this.navigate(String(value));
        return true;
      },
    });
    return proxy;
  }

  private standIn(): object {
    const facade = this.facade();
    const global = realmHost()?.create();
    if (global == null) return facade;
    for (const key of Reflect.ownKeys(global))
      Reflect.deleteProperty(global, key);
    Object.setPrototypeOf(global, facade);
    return global;
  }

  private leave(url: URL): void {
    const redirect = redirectOf(url);
    if (redirect == null || !canAuthenticate()) {
      openOutside(url.href, this.sandbox);
      this.close();
      return;
    }
    if (!canOpenOutside(url.href, this.sandbox)) {
      this.close();
      return;
    }
    this.isSigningIn = true;
    this.context.cover(this.standIn());
    void authenticate(url, redirect).then((result) => {
      this.isSigningIn = false;
      if (this.isClosing) return;
      if (result == null) {
        this.close();
        return;
      }
      this.context.cover(null);
      this.navigate(result.href);
    });
  }

  isOpenedBy(opener: SNDocument): boolean {
    return this.opener === opener;
  }

  navigate(href: string): void {
    if (this.isClosing) return;
    const url = new URL(href, document.URL);
    if (url.origin !== appOrigin() && url.protocol !== "about:") {
      this.leave(url);
      return;
    }
    this.context.frame.navigate(url, referrerOf(document));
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
    (existing == null || existing.isOpenedBy(opener))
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
    (redirectOf(url) == null || !canAuthenticate())
  ) {
    openOutside(url.href, openedSandbox(sandbox));
    return null;
  }
  const popup =
    existing ?? new Popup(name === "_blank" ? "" : name, hasOpener, opener);
  if (!isBlank) popup.navigate(url.href);
  return popup.view;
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
