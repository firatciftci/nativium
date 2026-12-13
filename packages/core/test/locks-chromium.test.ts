import { render } from "@nativium/svelte/headless";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import * as events from "#web/events";
import * as locks from "#web/locks";
import Counter from "./fixtures/Counter.svelte";

type Scenario = () => Promise<unknown>;

const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
await page.route("http://localhost/", async (route) =>
  route.fulfill({
    body: "<!doctype html><html><body></body></html>",
    contentType: "text/html",
  }),
);
await page.goto("http://localhost/");

const installed = {
  AbortController: events.AbortController,
  AbortSignal: events.AbortSignal,
  Lock: locks.Lock,
  LockManager: locks.LockManager,
};
for (const [name, value] of Object.entries(installed))
  Reflect.set(globalThis, name, value);

afterAll(async () => {
  await browser.close();
});

async function compare(scenario: Scenario): Promise<void> {
  const expected = await page.evaluate(scenario);
  const app = render(Counter);
  try {
    expect(await scenario()).toEqual(expected);
  } finally {
    await app.destroy();
  }
}

it("checks lock requests and exposes the interfaces like Chromium", async () => {
  await compare(async () => {
    const out: Record<string, unknown> = {};
    const locks: LockManager = Reflect.get(navigator, "locks");
    const request: unknown = Reflect.get(locks, "request");
    const settle = async (args: Array<unknown>): Promise<Array<unknown>> => {
      try {
        return [
          "ok",
          await Reflect.apply(
            request as (...values: Array<unknown>) => Promise<unknown>,
            locks,
            args,
          ),
        ];
      } catch (error) {
        return error instanceof Error ? [error.name, error.message] : [error];
      }
    };
    const construct = (name: string): Array<string> => {
      try {
        Reflect.construct(
          Reflect.get(globalThis, name) as new () => object,
          [],
        );
        return ["ok"];
      } catch (error) {
        return error instanceof Error ? [error.name, error.message] : ["?"];
      }
    };
    out.shape = [
      Object.prototype.toString.call(locks),
      Object.getOwnPropertyNames(LockManager.prototype).toSorted(),
      Object.getOwnPropertyNames(Lock.prototype).toSorted(),
      Object.getPrototypeOf(locks) === LockManager.prototype,
      LockManager.prototype.request.length,
      construct("Lock"),
      construct("LockManager"),
    ];
    const callback = (): number => 1;
    const signal = new AbortController().signal;
    const cases: Record<string, Array<unknown>> = {
      dash: ["-x", callback],
      noCallback: ["a"],
      badCallback: ["a", {}, 5],
      stealIf: ["a", { steal: true, ifAvailable: true }, callback],
      stealShared: ["a", { steal: true, mode: "shared" }, callback],
      signalSteal: ["a", { steal: true, signal }, callback],
      signalIf: ["a", { ifAvailable: true, signal }, callback],
      badMode: ["a", { mode: "nope" }, callback],
      aborted: ["a", { signal: AbortSignal.abort() }, callback],
      throws: [
        "t",
        () => {
          throw new TypeError("inner");
        },
      ],
      value: [
        "v",
        (lock: Lock) => [
          lock.name,
          lock.mode,
          Object.prototype.toString.call(lock),
          lock instanceof Lock,
        ],
      ],
      coerced: [12, (lock: Lock) => [typeof lock.name, lock.name]],
    };
    for (const [name, args] of Object.entries(cases))
      out[name] = await settle(args);
    out.reason = await settle([
      "r",
      { signal: AbortSignal.abort("why") },
      callback,
    ]);
    return out;
  });
});

it("queues, shares, steals, and aborts lock requests like Chromium", async () => {
  await compare(async () => {
    const out: Record<string, unknown> = {};
    const locks: LockManager = Reflect.get(navigator, "locks");
    const outcome = async (pending: Promise<unknown>): Promise<unknown> => {
      try {
        return await pending;
      } catch (error) {
        return error instanceof Error ? [error.name, error.message] : [];
      }
    };
    const tick = async (): Promise<void> =>
      new Promise((resolve) => {
        setTimeout(resolve, 10);
      });
    const order: Array<string> = [];
    const gate = Promise.withResolvers<string>();
    const first = locks.request("q", async (lock) => {
      order.push(`1 ${lock?.mode}`);
      return gate.promise;
    });
    const second = locks.request("q", { mode: "shared" }, (lock) => {
      order.push(`2 ${lock?.mode}`);
    });
    const third = locks.request("q", { ifAvailable: true }, (lock) => {
      order.push(`3 ${String(lock)}`);
      return "if";
    });
    await tick();
    const snapshot = await locks.query();
    out.query = [
      Object.keys(snapshot),
      snapshot.held?.map((info) => [
        info.name,
        info.mode,
        typeof info.clientId,
      ]),
      snapshot.pending?.map((info) => [info.name, info.mode]),
    ];
    out.third = await third;
    gate.resolve("done");
    out.first = await first;
    await second;
    out.order = order;
    const entered = Promise.withResolvers<void>();
    const victim = outcome(
      locks.request("s", async () => {
        entered.resolve();
        return new Promise(() => {});
      }),
    );
    await entered.promise;
    out.steal = await locks.request("s", { steal: true }, (lock) => lock?.mode);
    out.stolen = await victim;
    const shared: Array<string> = [];
    const hold = async (label: string): Promise<void> => {
      shared.push(`${label}+`);
      await tick();
      shared.push(`${label}-`);
    };
    await Promise.all([
      locks.request("sh", { mode: "shared" }, async () => hold("a")),
      locks.request("sh", { mode: "shared" }, async () => hold("b")),
    ]);
    out.shared = shared;
    const holding = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const holder = locks.request("ab", async () => {
      holding.resolve();
      return release.promise;
    });
    await holding.promise;
    const controller = new AbortController();
    const waiting = outcome(
      locks.request("ab", { signal: controller.signal }, () => "never"),
    );
    await tick();
    controller.abort();
    out.aborted = await waiting;
    release.resolve();
    await holder;
    const sync: Array<string> = [];
    const pending = locks.request("sync", () => {
      sync.push("callback");
    });
    sync.push("after");
    await pending;
    out.sync = sync;
    out.empty = await locks.query();
    return out;
  });
});
