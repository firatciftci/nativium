import { scanCapabilities } from "@nativium/vite/internal/capabilities";
import { globSync, readFileSync } from "node:fs";
import { afterEach, expect, it } from "vitest";
import {
  FAMILY_REPORTER,
  hasFamily,
  LINKED_FAMILIES,
  useFamily,
} from "#native/linked";
import { part, PART_FAMILIES } from "#web/part-loader";

afterEach(() => {
  Reflect.deleteProperty(globalThis, LINKED_FAMILIES);
  Reflect.deleteProperty(globalThis, FAMILY_REPORTER);
});

function families(code: string): Array<string> {
  return scanCapabilities(code, "app.js").map((use) => use.family);
}

it("finds API families through globals, members, and elements", () => {
  expect(families("navigator.geolocation.watchPosition(f);")).toEqual([
    "geolocation",
  ]);
  expect(families("window.navigator.mediaDevices.getUserMedia({});")).toEqual([
    "media-capture",
  ]);
  expect(families('new Notification("hi");')).toEqual(["notifications"]);
  expect(families("var root = $.from_tree([['geolocation']]);")).toEqual([
    "geolocation",
  ]);
  expect(families('document.createElement("usermedia");')).toEqual([
    "media-capture",
  ]);
  expect(families("el.innerHTML = `<geolocation></geolocation>`;")).toEqual([
    "geolocation",
  ]);
});

it("finds media through its elements and globals", () => {
  expect(families('document.createElement("video");')).toEqual(["media"]);
  expect(
    families("var root = $.from_html(`<audio controls></audio>`);"),
  ).toEqual(["media"]);
  expect(families('new Audio("tone.mp3");')).toEqual(["media"]);
  expect(families("dom instanceof HTMLMediaElement;")).toEqual([]);
});

it("finds WebGL through getContext and its globals", () => {
  expect(families('canvas.getContext("webgl2");')).toEqual(["gl"]);
  expect(families("canvas.getContext(`experimental-webgl`);")).toEqual(["gl"]);
  expect(families("x instanceof WebGLRenderingContext;")).toEqual(["gl"]);
  expect(families('canvas.getContext("2d"); canvas.getContext(kind);')).toEqual(
    ["canvas"],
  );
});

function found(code: string): Array<string> {
  return [...new Set(families(code))];
}

it("finds canvas, IndexedDB, Web Crypto, XPath, and EventSource through their globals, members, and elements", () => {
  expect(found('document.createElement("canvas");')).toEqual(["canvas"]);
  expect(found("var root = $.from_html(`<canvas></canvas>`);")).toEqual([
    "canvas",
  ]);
  expect(found("new OffscreenCanvas(1, 1);")).toEqual(["canvas"]);
  expect(found('indexedDB.open("db");')).toEqual(["indexeddb"]);
  expect(found("IDBKeyRange.only(1);")).toEqual(["indexeddb"]);
  expect(found('crypto.subtle.digest("SHA-256", data);')).toEqual([
    "web-crypto",
  ]);
  expect(found("const { subtle } = globalThis.crypto;")).toEqual([
    "web-crypto",
  ]);
  expect(found('document.evaluate("//p", document);')).toEqual(["xpath"]);
  expect(found('new EventSource("/events");')).toEqual(["eventsource"]);
  expect(found("crypto.getRandomValues(bytes); crypto.randomUUID();")).toEqual(
    [],
  );
});

it("finds frames through frame elements, window.open, and link targets", () => {
  for (const code of [
    'document.createElement("iframe");',
    'document.createElementNS("http://www.w3.org/1999/xhtml", "embed");',
    'var root = $.from_html(`<object data="a.svg"></object>`);',
    "frame instanceof HTMLIFrameElement;",
    "element.contentWindow.postMessage(1);",
    'window.open("/popup");',
    'open("/popup");',
    'window["open"]("/popup");',
    "globalThis['open']('/popup');",
    'self["open"]("/popup");',
    'const o = window.open; o("/popup");',
    "callbacks.push(self.open);",
    "const { open: show } = window; show(url);",
    'var root = $.from_html(`<a href="/x" target="_blank">x</a>`);',
    "button.formTarget = name;",
    '$.set_attribute(a, "target", target);',
    'jsx("a", { href, target: "_blank" });',
  ])
    expect(found(code), code).toEqual(["frames"]);
  for (const code of [
    "button.addEventListener('click', (event) => event.target);",
    "mount(App, { target: document.body });",
    "state.target = null;",
    "let open = false; dialog.open = true;",
    'indexedDB.open("db");',
    "const { open } = dialog; window.opener;",
    'details["open"] = true;',
  ])
    expect(found(code), code).not.toContain("frames");
});

it("finds biometrics through the secure storage option that asks for them", () => {
  expect(
    families(
      'secureStorage.set("token", value, { requireAuthentication: true });',
    ),
  ).toEqual(["biometrics"]);
  expect(families("if (secureStorage.authenticationSupported) f();")).toEqual([
    "biometrics",
  ]);
  expect(
    families(
      'secureStorage.set("token", value); options?.requireAuthentication;',
    ),
  ).toEqual([]);
});

it("finds in-app review through the native call that the module makes", () => {
  expect(families("await Native.requestReview();")).toEqual(["review"]);
  expect(families("await appReview.request();")).toEqual(["review"]);
  expect(families("appReview.supported;")).toEqual([]);
});

it("finds Sign in with Apple where the app signs in", () => {
  expect(families('await appleSignIn.signIn({ scope: "email" });')).toEqual([
    "apple-sign-in",
  ]);
  expect(families("appleSignIn.supported;")).toEqual([]);
  expect(
    families('import { appleSignIn } from "@nativium/core/native";'),
  ).toEqual([]);
});

it("finds in-app purchases through the Digital Goods API, not Payment Request alone", () => {
  expect(
    families(
      'const store = await window.getDigitalGoodsService("https://play.google.com/billing");',
    ),
  ).toEqual(["digital-goods"]);
  expect(families('"getDigitalGoodsService" in window;')).toEqual([]);
  expect(families("new PaymentRequest(methods, details);")).toEqual([]);
});

it("ignores names that aren't the APIs themselves", () => {
  expect(
    families(
      'const o = { Notification: 1 }; o.Notification; navigator.permissions.query({ name: "geolocation" }); "Notification" in window;',
    ),
  ).toEqual([]);
});

it("links every family and reports each first use in development", () => {
  const reported: Array<string> = [];
  Reflect.set(globalThis, FAMILY_REPORTER, (name: string) => {
    reported.push(name);
  });
  expect(hasFamily("geolocation")).toBe(true);
  useFamily("geolocation");
  useFamily("geolocation");
  expect(reported).toEqual(["geolocation"]);
});

it("throws NotSupportedError for a family a release build didn't link", () => {
  Reflect.set(globalThis, LINKED_FAMILIES, ["notifications"]);
  expect(hasFamily("geolocation")).toBe(false);
  expect(hasFamily("notifications")).toBe(true);
  expect(() => useFamily("notifications")).not.toThrow();
  expect(() => useFamily("geolocation")).toThrow(
    /add "geolocation" to capabilities\.include in nativium\(\)/,
  );
  try {
    useFamily("geolocation");
  } catch (error) {
    expect((error as DOMException).name).toBe("NotSupportedError");
  }
});

it("names the family when a release build left out a part it never linked", () => {
  Reflect.set(globalThis, LINKED_FAMILIES, ["webrtc"]);
  Reflect.set(globalThis, "__nativium", {
    scriptBase: "https://localhost/",
    load: () => false,
  });
  expect(() => part("webaudio")).toThrow(
    /add "audio" to capabilities\.include in nativium\(\)/,
  );
  expect(() => part("urlpattern")).toThrow(/could not load/);
  expect(() => part("subtle")).toThrow(/could not load/);
  expect(() => part("canvas")).toThrow(
    /add "canvas" to capabilities\.include in nativium\(\)/,
  );
  Reflect.deleteProperty(globalThis, "__nativium");
});

const WEB = new URL("../src/web/", import.meta.url);
const CHOSEN_BY_THE_PAGE = new Set(["canvas webgl", "canvas webgpu"]);

function unlinkedUses(file: string): Array<string> {
  const code = readFileSync(new URL(file, WEB), "utf8");
  const owner = file.replace(/^parts\//, "").split(/[/.-]/, 1)[0] ?? "";
  const parts = Object.entries(PART_FAMILIES);
  const own = parts.find(([name]) => name === owner)?.[1] ?? [owner];
  const isLinked = (names: ReadonlyArray<string>): boolean =>
    own.every((family) => names.includes(family));
  const reached = [...code.matchAll(/\bpart\("(\w+)"\)/g)]
    .map(([, name = ""]) => name)
    .filter((name) => !CHOSEN_BY_THE_PAGE.has(`${owner} ${name}`))
    .filter((name) =>
      parts.some(([other, names]) => other === name && !isLinked(names)),
    );
  const named = scanCapabilities(code, file)
    .map(({ family }) => family)
    .filter((family) => !own.includes(family))
    .filter((family) => {
      const holders = parts.filter(([, names]) => names.includes(family));
      return (
        holders.length > 0 && holders.every(([, names]) => !isLinked(names))
      );
    });
  return [...new Set([...reached, ...named])].map(
    (name) => `${file} uses ${name}`,
  );
}

it("links what the engine's optional parts use themselves", () => {
  const files = globSync("parts/**/*.ts", { cwd: WEB });
  expect(files).toContain("parts/capture.ts");
  expect(
    [...files, "push.ts", "push-objects.ts"].flatMap((file) =>
      unlinkedUses(file.replaceAll("\\", "/")),
    ),
  ).toEqual([]);
});
