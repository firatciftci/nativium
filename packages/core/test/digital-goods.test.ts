import { afterEach, expect, it } from "vitest";
import type { HeadlessNatives } from "#headless-natives";
import type { Headless } from "@nativium/core/headless";
import { LINKED_FAMILIES } from "#native/linked";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

const PLAY = "https://play.google.com/billing";

type Service = {
  getDetails: (ids: unknown) => Promise<Array<Record<string, unknown>>>;
  listPurchases: () => Promise<Array<Record<string, unknown>>>;
  listPurchaseHistory: () => Promise<Array<Record<string, unknown>>>;
  consume: (token?: unknown) => Promise<void>;
};

type Response = {
  requestId: string;
  methodName: string;
  details: { purchaseToken: string; token: string };
  complete: (result?: string) => Promise<void>;
  toJSON: () => Record<string, unknown>;
};

type Request = {
  show: () => Promise<Response>;
  abort: () => Promise<void>;
  canMakePayment: () => Promise<boolean>;
};

const session: { app: Headless | null } = { app: null };

afterEach(async () => {
  await session.app?.destroy();
  session.app = null;
});

function store(): Headless {
  const app = launch(Counter);
  session.app = app;
  app.digitalGoods.items = [
    {
      itemId: "coins",
      title: "Coins",
      description: "A pack of coins",
      type: "product",
      price: { currency: "USD", value: "0.990000" },
    },
    {
      itemId: "monthly",
      title: "Monthly",
      type: "subscription",
      price: { currency: "USD", value: "2.990000" },
      subscriptionPeriod: "P1M",
      freeTrialPeriod: "P1W",
    },
  ];
  return app;
}

async function service(): Promise<Service> {
  const get = Reflect.get(globalThis, "getDigitalGoodsService") as (
    provider?: string,
  ) => Promise<Service>;
  return get(PLAY);
}

function request(item: Record<string, unknown>): Request {
  const PaymentRequest = Reflect.get(globalThis, "PaymentRequest") as new (
    methods: unknown,
    details: unknown,
  ) => Request;
  return new PaymentRequest([{ supportedMethods: PLAY, data: item }], {
    total: { label: "Total", amount: { currency: "USD", value: "0" } },
  });
}

async function reason(promise: Promise<unknown>): Promise<Array<string>> {
  try {
    await promise;
    return ["resolved"];
  } catch (error) {
    return [(error as Error).name, (error as Error).message];
  }
}

it("gives a service only for the store's own provider", async () => {
  store();
  const get = Reflect.get(globalThis, "getDigitalGoodsService") as (
    ...args: Array<unknown>
  ) => Promise<Service>;
  expect(Object.prototype.toString.call(await service())).toBe(
    "[object DigitalGoodsService]",
  );
  expect(await reason(get())).toEqual([
    "TypeError",
    "Failed to execute 'getDigitalGoodsService' on 'Window': 1 argument required, but only 0 present.",
  ]);
  expect(await reason(get(""))).toEqual(["TypeError", "Empty payment method."]);
  expect(await reason(get("https://apps.apple.com/billing"))).toEqual([
    "OperationError",
    "unsupported payment method",
  ]);
  const DigitalGoodsService = Reflect.get(
    globalThis,
    "DigitalGoodsService",
  ) as new () => unknown;
  expect(() => new DigitalGoodsService()).toThrow(TypeError);
});

it("reads item details in the Digital Goods API shape", async () => {
  store();
  const goods = await service();
  expect(await goods.getDetails(["coins", "monthly", "missing"])).toEqual([
    {
      itemId: "coins",
      title: "Coins",
      description: "A pack of coins",
      type: "product",
      price: { currency: "USD", value: "0.990000" },
      iconURLs: [],
    },
    {
      itemId: "monthly",
      title: "Monthly",
      type: "subscription",
      price: { currency: "USD", value: "2.990000" },
      iconURLs: [],
      subscriptionPeriod: "P1M",
      freeTrialPeriod: "P1W",
    },
  ]);
  expect(await reason(goods.getDetails([]))).toEqual([
    "TypeError",
    "Must specify at least one item ID.",
  ]);
  expect(await reason(goods.getDetails(5))).toEqual([
    "TypeError",
    "Failed to execute 'getDetails' on 'DigitalGoodsService': The provided value cannot be converted to a sequence.",
  ]);
});

it("buys through Payment Request, then lists and consumes the purchase", async () => {
  const app = store();
  const goods = await service();
  const buying = request({ sku: "coins" }).show();
  await Promise.resolve();
  expect(app.digitalGoods.request).toMatchObject({
    itemId: "coins",
    oldItemId: null,
  });
  const token = app.digitalGoods.approve();
  const response = await buying;
  expect(response.methodName).toBe(PLAY);
  expect(response.details).toEqual({ token, purchaseToken: token });
  await response.complete("success");
  expect(await reason(response.complete("success"))).toEqual([
    "InvalidStateError",
    "Failed to execute 'complete' on 'PaymentResponse': Already called complete() once",
  ]);
  expect(await goods.listPurchases()).toEqual([
    { itemId: "coins", purchaseToken: token },
  ]);
  expect(await goods.listPurchaseHistory()).toEqual([
    { itemId: "coins", purchaseToken: token },
  ]);
  expect(await reason(request({ itemId: "coins" }).show())).toEqual([
    "AbortError",
    "itemAlreadyOwned",
  ]);
  await goods.consume(token);
  expect(await goods.listPurchases()).toEqual([]);
  expect(await reason(goods.consume(token))).toEqual([
    "OperationError",
    "itemNotOwned",
  ]);
  expect(await reason(goods.consume(""))).toEqual([
    "TypeError",
    "Must specify purchase token.",
  ]);
});

it("rejects a canceled purchase with AbortError and can't abort the store's sheet", async () => {
  const app = store();
  const pending = request({ sku: "monthly" });
  const buying = reason(pending.show());
  await Promise.resolve();
  expect(await reason(pending.abort())).toEqual([
    "InvalidStateError",
    "Failed to execute 'abort' on 'PaymentRequest': Unable to abort the payment",
  ]);
  app.digitalGoods.cancel();
  expect(await buying).toEqual(["AbortError", "Request cancelled"]);
  expect(await reason(pending.show())).toEqual([
    "InvalidStateError",
    "Failed to execute 'show' on 'PaymentRequest': Already called show() once",
  ]);
  expect(await reason(request({}).show())).toEqual([
    "AbortError",
    "Could not parse product ID.",
  ]);
});

it("answers canMakePayment from the store and refuses other payment methods", async () => {
  const app = store();
  expect(await request({ sku: "coins" }).canMakePayment()).toBe(true);
  app.digitalGoods.isAvailable = false;
  expect(await request({ sku: "coins" }).canMakePayment()).toBe(false);
  const PaymentRequest = Reflect.get(globalThis, "PaymentRequest") as new (
    methods: unknown,
    details: unknown,
  ) => Request;
  const card = new PaymentRequest([{ supportedMethods: "https://pay.test" }], {
    total: { label: "Total", amount: { currency: "USD", value: "1" } },
  });
  expect(await card.canMakePayment()).toBe(false);
  expect(
    await reason(
      new PaymentRequest([{ supportedMethods: "https://pay.test" }], {
        total: { label: "Total", amount: { currency: "USD", value: "1" } },
      }).show(),
    ),
  ).toEqual([
    "NotSupportedError",
    'The payment method "https://pay.test" is not supported.',
  ]);
});

it("passes store failures through as OperationError, and as AbortError from show()", async () => {
  const app = store();
  const goods = await service();
  app.digitalGoods.failure = "clientAppUnavailable";
  expect(await reason(goods.listPurchases())).toEqual([
    "OperationError",
    "clientAppUnavailable",
  ]);
  expect(await reason(request({ sku: "coins" }).show())).toEqual([
    "AbortError",
    "clientAppUnavailable",
  ]);
});

it("leaves the store module unbound in a build that doesn't link it", async () => {
  Reflect.set(globalThis, LINKED_FAMILIES, []);
  try {
    const app = launch(Counter);
    session.app = app;
    expect((app.natives as HeadlessNatives).isBound("sn.digitalGoods")).toBe(
      false,
    );
  } finally {
    Reflect.deleteProperty(globalThis, LINKED_FAMILIES);
  }
});
