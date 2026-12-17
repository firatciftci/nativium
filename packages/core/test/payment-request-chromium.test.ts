import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

const { context: PHONE, meta: PHONE_META } = inject("phone");

const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage(PHONE);
await page.route("https://app.test/**", async (route) =>
  route.fulfill({
    body: `<!doctype html><html><head>${PHONE_META}</head><body></body></html>`,
    contentType: "text/html",
  }),
);
await page.goto("https://app.test/");
const cdp = await page.context().newCDPSession(page);

afterAll(async () => {
  await browser.close();
});

async function probe(): Promise<string> {
  type Request = Record<string, unknown> & { abort: () => Promise<void> };
  const found: unknown = Reflect.get(globalThis, "PaymentRequest");
  const PaymentRequest = found as new (...args: Array<unknown>) => Request;
  const own = (target: object): Array<string> =>
    Reflect.ownKeys(target)
      .map(String)
      .toSorted((a, b) => a.localeCompare(b));
  const settle = async (body: () => unknown): Promise<unknown> => {
    try {
      const value = body();
      if (!(value instanceof Promise))
        return ["sync", Object.prototype.toString.call(value)];
      try {
        await value;
        return ["resolved"];
      } catch (error) {
        return ["rejected", (error as Error).name, (error as Error).message];
      }
    } catch (error) {
      return ["threw", (error as Error).name, (error as Error).message];
    }
  };
  const total = { label: "Total", amount: { currency: "USD", value: "1.00" } };
  const play = [
    { supportedMethods: "https://play.google.com/billing", data: { sku: "x" } },
  ];
  const amount = (currency: unknown, value: unknown): unknown => ({
    total: { label: "T", amount: { currency, value } },
  });
  const create =
    (...args: Array<unknown>) =>
    () =>
      new PaymentRequest(...args);
  const surface = [
    own(PaymentRequest.prototype as object),
    own(
      (Reflect.get(globalThis, "PaymentResponse") as { prototype: object })
        .prototype,
    ),
    PaymentRequest.length,
    Object.getPrototypeOf(PaymentRequest.prototype) === EventTarget.prototype,
  ];
  const errors = [
    await settle(create()),
    await settle(create([])),
    await settle(create([], { total })),
    await settle(create(play)),
    await settle(create(play, {})),
    await settle(create([{ supportedMethods: "" }], { total })),
    await settle(create([{ supportedMethods: "foo" }], { total })),
    await settle(
      create([{ supportedMethods: "http://x.test/pay" }], { total }),
    ),
    await settle(
      create([{ supportedMethods: "https://user:pw@x.test/pay" }], { total }),
    ),
    await settle(create(play, amount("USD", "-1"))),
    await settle(create(play, amount("USD", "1.x"))),
    await settle(create(play, amount("US", "1"))),
    await settle(create(play, amount("usd", "1"))),
    await settle(
      create(play, { total: { label: "T", amount: { value: "1" } } }),
    ),
    await settle(create(play, { total: { label: "T" } })),
    await settle(
      create(play, { total: { amount: { currency: "USD", value: "1" } } }),
    ),
    await settle(
      create(
        [
          {
            supportedMethods: "https://play.google.com/billing",
            data: { a: 1n },
          },
        ],
        { total },
      ),
    ),
    await settle(
      create(
        [{ supportedMethods: "https://play.google.com/billing", data: 5 }],
        { total },
      ),
    ),
    await settle(create(play, { total, id: "abc" })),
  ];
  const named = new PaymentRequest(play, { total, id: "abc" });
  const plain = new PaymentRequest(play, { total });
  const fields = [
    named.id,
    String(plain.id).length,
    named.shippingAddress,
    named.shippingOption,
    named.shippingType,
    named.onpaymentmethodchange,
  ];
  const abort = await settle(async () => named.abort());
  return JSON.stringify({ surface, errors, fields, abort });
}

async function gestured(): Promise<string> {
  type Request = { show: () => Promise<unknown> };
  const PaymentRequest = Reflect.get(globalThis, "PaymentRequest") as new (
    ...args: Array<unknown>
  ) => Request;
  const reason = async (promise: Promise<unknown>): Promise<Array<string>> => {
    try {
      await promise;
      return ["resolved"];
    } catch (error) {
      return [(error as Error).name, (error as Error).message];
    }
  };
  const request = new PaymentRequest(
    [
      {
        supportedMethods: "https://play.google.com/billing",
        data: { sku: "x" },
      },
    ],
    { total: { label: "Total", amount: { currency: "USD", value: "1" } } },
  );
  const wasActive = navigator.userActivation.isActive;
  const first = (async () => {
    try {
      await request.show();
    } catch {}
  })();
  const isActive = navigator.userActivation.isActive;
  const second = await reason(request.show());
  await first;
  return JSON.stringify([wasActive, isActive, second]);
}

async function chromiumAnswer(
  body: () => Promise<string>,
  isGesture: boolean,
): Promise<unknown> {
  const answer = await cdp.send("Runtime.evaluate", {
    expression: `(${body.toString()})()`,
    awaitPromise: true,
    returnByValue: true,
    userGesture: isGesture,
  });
  return JSON.parse(answer.result.value as string) as unknown;
}

it("matches Chromium's PaymentRequest surface, constructor errors, and show() state", async () => {
  const app = launch(Counter);
  expect(JSON.parse(await probe())).toEqual(await chromiumAnswer(probe, false));
  app.tap(app.byText("Count: 0"));
  expect(JSON.parse(await gestured())).toEqual(
    await chromiumAnswer(gestured, true),
  );
  await app.destroy();
});
