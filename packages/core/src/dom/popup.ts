import { nativeHost } from "#connection";
import { document } from "#renderer";
import {
  authenticate,
  canAuthenticate,
  cancelAuthentication,
  redirectOf,
} from "#web/auth";
import { realmHost } from "#web/classic-script";
import { FrameContext } from "./frame-context.ts";
import { referrerOf } from "./navigation.ts";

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

class Popup {
  private readonly context: FrameContext;
  private readonly name: string;
  private isClosing = false;
  private isSigningIn = false;
  readonly view: object;

  constructor(name: string, hasOpener: boolean) {
    this.name = name;
    const element = document.createElement("iframe");
    if (name !== "") element.setAttribute("name", name);
    this.context = new FrameContext(
      element,
      (url) => {
        this.leave(new URL(url));
      },
      {
        opener: hasOpener ? globalThis : null,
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
            return this.isClosing ? null : globalThis;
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
      nativeHost()?.openURL?.(url.href);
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

function hasNoOpener(features: string): boolean {
  for (const token of features.toLowerCase().split(/[\s,]+/u)) {
    const [name = "", value = "yes"] = token.split("=", 2);
    if (value !== "no" && (name === "noopener" || name === "noreferrer"))
      return true;
  }
  return false;
}

export function openWindow(
  url: unknown,
  target: unknown,
  features: unknown,
): object | null {
  const raw = url == null ? "" : String(url);
  const resolved =
    raw === "" ? new URL("about:blank") : new URL(raw, document.URL);
  const name = target == null ? "_blank" : String(target);
  const hasOpener = !hasNoOpener(features == null ? "" : String(features));
  const isBlank = resolved.href === "about:blank";
  const existing = named.get(name);
  if (existing != null) {
    if (!isBlank) existing.navigate(resolved.href);
    return hasOpener ? existing.view : null;
  }
  if (!isBlank && (redirectOf(resolved) == null || !canAuthenticate())) {
    nativeHost()?.openURL?.(resolved.href);
    return null;
  }
  const popup = new Popup(name === "_blank" ? "" : name, hasOpener);
  if (!isBlank) popup.navigate(resolved.href);
  return hasOpener ? popup.view : null;
}
