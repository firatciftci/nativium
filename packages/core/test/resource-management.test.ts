import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { hasVM, printInVM } from "./fixtures/hermes-vm.ts";

const PROBE = String.raw`(async () => {
const out = [];
const print = (...args) => out.push(args.join(" "));
print('explicit resource management');

var log = [];
function res(name) {
  return {
    [Symbol.dispose]() {
      log.push('dispose ' + name);
    },
  };
}

function block() {
  using a = res('a');
  {
    using b = res('b'),
      c = null;
    log.push('inner');
  }
  using d = res('d');
  log.push('body');
  return 'ret';
}
log.push(block());
print(log.join(', '));

try {
  (function () {
    using a = {
      [Symbol.dispose]() {
        throw new Error('da');
      },
    };
    using b = {
      [Symbol.dispose]() {
        throw new Error('db');
      },
    };
    throw new Error('body');
  })();
} catch (e) {
  print(
    e.name,
    e.message,
    e.error.message,
    e.suppressed.error.message,
    e.suppressed.suppressed.message,
  );
}

try {
  (function () {
    using x = 1;
  })();
} catch (e) {
  print(e.name, e.message);
}

try {
  (function () {
    using x = {};
  })();
} catch (e) {
  print(e.name, e.message);
}

log = [];
for (var i = 0; i < 2; i++) {
  using r = res('loop' + i);
  if (i === 0) continue;
  log.push('after continue');
}
print(log.join(', '));

log = [];
(function () {
  for (using x = res(1), y = res(2); log.length < 1; ) log.push('body');
  log.push('after');
})();
print(log.join(', '));

log = [];
(function () {
  for (using x of [res(1), res(2), null, res(3)]) {
    if (x === null) continue;
    log.push('b');
  }
  log.push('after');
})();
print(log.join(', '));

log = [];
try {
  for (using x of [res(1)]) throw new Error('t');
} catch (e) {
  log.push(e.message);
}
print(log.join(', '));

log = [];
function* gen() {
  using x = res('g');
  yield 1;
  yield 2;
}
for (var v of gen()) break;
print(log.join(', '));

log = [];
class Static {
  static {
    using x = res('static');
    log.push('static');
  }
}
print(log.join(', '));

log = [];
var stack = new DisposableStack();
stack.defer(() => log.push('deferred'));
stack.use(res('u'));
stack.adopt(42, v => log.push('adopted ' + v));
var moved = stack.move();
print(stack.disposed, moved.disposed);
moved.dispose();
print(log.join(', '), moved.disposed);
print(
  DisposableStack.prototype[Symbol.dispose] === DisposableStack.prototype.dispose,
  Object.prototype.toString.call(moved),
  Object.getOwnPropertyNames(DisposableStack.prototype).join(),
);
try {
  stack.use(null);
} catch (e) {
  print(e.name, e.message);
}
try {
  DisposableStack.prototype.dispose.call(new AsyncDisposableStack());
} catch (e) {
  print(e.name, e.message);
}
try {
  DisposableStack();
} catch (e) {
  print(e.name, e.message);
}

var iterator = [1][Symbol.iterator]();
print(typeof iterator[Symbol.dispose], iterator[Symbol.dispose].name);
var suppressed = new SuppressedError(1, 2, 'm');
print(
  suppressed.message,
  suppressed.error,
  suppressed.suppressed,
  SuppressedError.length,
  Object.getPrototypeOf(SuppressedError) === Error,
);

async function asyncDispose() {
  var out = [];
  {
    await using a = {
      async [Symbol.asyncDispose]() {
        out.push('async a');
      },
    };
    using b = {
      [Symbol.dispose]() {
        out.push('sync b');
      },
    };
    await using c = null;
    out.push('body');
  }
  for (await using x of [
    {
      async [Symbol.asyncDispose]() {
        out.push('for');
      },
    },
  ])
    out.push('it');
  var asyncStack = new AsyncDisposableStack();
  asyncStack.defer(async () => out.push('async defer'));
  await asyncStack.disposeAsync();
  return out.join(', ');
}
try { print(await asyncDispose()); } catch (e) { print('rejected', e); }

for (const code of ['using x = null;', 'switch (1) { case 1: using x = null; }', 'for (using x in {});', '{ using {a} = null; }', '{ using x; }']) {
  try {
    (0, eval)(code);
    print('no error');
  } catch (e) {
    print(e.name);
  }
}
try {
  new Function('using x = null; return 1;')();
  print('function body ok');
} catch (e) {
  print(e.name, e.message);
}
print(typeof globalThis.DisposableStack, typeof globalThis.AsyncDisposableStack, typeof globalThis.SuppressedError);
print(Object.getOwnPropertyNames(AsyncDisposableStack.prototype).join());
print(String(Object.getOwnPropertyDescriptor(globalThis, 'DisposableStack').enumerable));
try { await AsyncDisposableStack.prototype.disposeAsync.call({}); } catch (e) { print(e.name, e.message); }
try { new DisposableStack().defer({}); } catch (e) { print(e.name, e.message); }
try { DisposableStack.prototype.use.call(1, null); } catch (e) { print(e.name, e.message); }
{
  const s = new DisposableStack();
  s.defer(() => { throw 1; });
  s.defer(() => { throw 2; });
  try { s.dispose(); } catch (e) { print(e.name, e.message, e.error, e.suppressed); }
}
return out.join("\n");
})()`;

const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage();

afterAll(async () => {
  await browser.close();
});

it.skipIf(!hasVM)(
  "runs using declarations and disposable stacks in Hermes as Chromium does",
  async () => {
    const expected = await page.evaluate<string>(PROBE);
    for (const level of ["-O0", "-O"])
      expect(await printInVM(PROBE, [level, "-Xmicrotask-queue"])).toBe(
        expected,
      );
  },
);
