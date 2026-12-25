import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import {
  callersInDevelopment,
  callersInRelease,
  ownersInDevelopment,
  UNSURE,
} from "./fixtures/callers-hermes.ts";
import { hasVM, printInVM } from "./fixtures/hermes-vm.ts";

const PROBE = String.raw`(() => {
  const out = [];
  const frames = (stack) => {
    const kept = [];
    for (const line of stack.split("\n").slice(1)) {
      if (line.includes("at caller")) break;
      kept.push(line.includes("(<anonymous>)") ? line.trim() : "user");
    }
    return kept.join(" | ");
  };
  const cases = {
    forEach: () => { let s; [1].forEach(() => { s = new Error().stack; }); return s; },
    sort: () => { let s; [2, 1].sort((a, b) => { s = new Error().stack; return a - b; }); return s; },
    arrayFrom: () => Array.from([1], () => new Error().stack)[0],
    jsonParse: () => { let s; JSON.parse("[1]", (k, v) => { s = new Error().stack; return v; }); return s; },
    replace: () => { let s; "abc".replace("b", () => { s = new Error().stack; return ""; }); return s; },
    mapForEach: () => { let s; new Map([[1, 1]]).forEach(() => { s = new Error().stack; }); return s; },
    typed: () => { let s; new Uint8Array(1).forEach(() => { s = new Error().stack; }); return s; },
    arrayLike: () => { let s; Array.prototype.forEach.call({ length: 1, 0: 1 }, () => { s = new Error().stack; }); return s; },
    subclass: () => { class MyArr extends Array {} let s; MyArr.from([1]).forEach(() => { s = new Error().stack; }); return s; },
    promise: () => { let s; new Promise(() => { s = new Error().stack; }); return s; },
    call: () => { let s; (function f() { s = new Error().stack; }).call(null); return s; },
    apply: () => { let s; (function f() { s = new Error().stack; }).apply(null, []); return s; },
    reflectApply: () => { let s; Reflect.apply(function f() { s = new Error().stack; }, null, []); return s; },
    stringFn: () => { let s; String({ toString() { s = new Error().stack; return ""; } }); return s; },
    objectKeys: () => { let s; Object.keys(new Proxy({}, { ownKeys() { s = new Error().stack; return []; } })); return s; },
    thrown: () => { try { JSON.parse("{"); } catch (error) { return error.stack; } },
    captured: () => { const target = {}; [1].forEach(() => Error.captureStackTrace(target)); return target.stack; },
  };
  for (const [name, test] of Object.entries(cases))
    out.push(name + ": " + frames(String((function caller() { return test(); })())));
  return out.join("\n");
})()`;

const METHOD_PROBE = String.raw`(async () => {
  const out = [];
  function frameName(stack) {
    var line = stack.split("\n")[1].trim().slice(3);
    var open = line.indexOf(" (");
    return open < 0 ? "<location>" : line.slice(0, open);
  }
  function grab() {
    return frameName(new Error().stack.replace(/\n[^\n]*/, ""));
  }
  function show(label, name) {
    out.push(label + ": " + name);
  }

  var obj = {
    method: function () { return grab(); },
    named: function inner() { return grab(); },
    arrow: () => grab(),
    shorthand() { return grab(); },
    "a b"() { return grab(); },
    "1"() { return grab(); },
    get getter() { return grab(); },
    [Symbol.iterator]() { return grab(); },
    "get x"() { return grab(); },
  };
  obj.alias = obj.method;
  show("method", obj.method());
  show("named", obj.named());
  show("arrow", obj.arrow());
  show("shorthand", obj.shorthand());
  show("alias", obj.alias());
  show("space", obj["a b"]());
  show("numeric", obj[1]());
  show("getter", obj.getter);
  show("symbol", obj[Symbol.iterator]());
  show("getSpace", obj["get x"]());

  class Foo {
    bar() { return grab(); }
    static stat() { return grab(); }
    #priv() { return grab(); }
    callPriv() { return this.#priv(); }
    *gen() { yield grab(); }
    async run() { await null; return grab(); }
  }
  class Sub extends Foo {}
  show("class", new Foo().bar());
  show("subclass", new Sub().bar());
  show("static", Foo.stat());
  show("subStatic", Sub.stat());
  show("generator", new Foo().gen().next().value);
  show("private", new Foo().callPriv());

  var proto = { inherited() { return grab(); } };
  show("inherited", Object.create(proto).inherited());
  var bare = Object.create(null);
  bare.m = function m() { return grab(); };
  show("nullProto", bare.m());
  var tagged = { [Symbol.toStringTag]: "Tagged", m() { return grab(); } };
  show("tagged", tagged.m());

  function plain() { return grab(); }
  function sloppyNamed() { return grab(); }
  show("plain", plain());
  show("callObject", sloppyNamed.call({}));
  show("callArray", sloppyNamed.call([]));
  show("callNumber", function () { "use strict"; return grab(); }.call(5));
  show("iife", (function () { return grab(); })());

  function fnRecv() {}
  fnRecv.m = function m2() { return grab(); };
  show("functionReceiver", fnRecv.m());
  var funcs = [function foo0() { return grab(); }];
  show("arrayElement", funcs[0]());

  function rename(name) {
    var f = function original() { return grab(); };
    Object.defineProperty(f, "name", { value: name });
    return f;
  }
  show("emptyName", { m: rename("") }.m());
  show("numberName", { m: rename(1234) }.m());
  show("dottedName", { m: rename("a.b") }.m());
  show("typeName", { m: rename("Object") }.m());
  show("typePrefix", { m: rename("Objectx") }.m());
  show("getPrefix", { m: rename("get m") }.m());
  show("dottedMethod", { m: rename("o.m") }.m());
  show("unnamedGlobal", rename("")());

  var holder = {};
  Object.defineProperty(holder, "x", { get: rename("zzz") });
  show("hiddenGetter", holder.x);
  var source = {};
  Object.defineProperty(source, "y", { enumerable: true, get: function get() { show("assignGetter", grab()); return 1; } });
  Object.assign({}, source);

  show("async", await new Foo().run());
  return out.join("\n");
})()`;

const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage();

afterAll(async () => {
  await browser.close();
});

it.skipIf(!hasVM)(
  "shows built-in frames in Hermes stacks as Chromium does",
  async () => {
    expect(await printInVM(PROBE, ["-O0", "-Xmicrotask-queue"])).toBe(
      await page.evaluate<string>(PROBE),
    );
  },
);

it.skipIf(!hasVM)(
  "names the receiver of a method call in Hermes stacks as Chromium does",
  async () => {
    await page.addScriptTag({
      content: `Object.defineProperty(globalThis, "methodFrames", { value: ${METHOD_PROBE} });`,
    });
    const expected = await page.evaluate<string>("methodFrames");
    for (const flags of [["-O0"], ["-O", "-fno-inline"]])
      expect(
        await printInVM(METHOD_PROBE, [...flags, "-Xmicrotask-queue"]),
      ).toBe(expected);
  },
);

it.skipIf(!hasVM)(
  "names the page whose script navigates from Hermes stacks, whatever the page does to them, and isn't sure when an unknown script is on the stack or in a release build",
  async () => {
    expect(await callersInDevelopment(true)).toEqual({
      ...UNSURE,
      app: "app",
      frame: "frame",
      "app function": "app",
      "function name": "frame",
      "own Error": "frame",
      stackTraceLimit: "frame",
      prepareStackTrace: "frame",
      "prepareStackTrace getter": "frame",
      "job go": "frame",
    });
    expect(await callersInDevelopment(false)).toEqual({
      ...UNSURE,
      "job go": "frame",
    });
    expect(await callersInRelease()).toEqual(UNSURE);
  },
);

it.skipIf(!hasVM)(
  "knows whose script a function comes from in a development build, bound or not",
  async () => {
    expect(await ownersInDevelopment()).toEqual([
      "engine",
      "engine",
      "engine",
      "app",
      "app",
      "frame",
      "frame",
      null,
    ]);
  },
);
