import { render } from "@nativium/svelte/headless";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import Counter from "./fixtures/Counter.svelte";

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
  type Manager = Record<string, (...args: Array<unknown>) => Promise<unknown>>;
  const out: Record<string, unknown> = {};
  const global = (name: string): { prototype: object } =>
    Reflect.get(globalThis, name) as { prototype: object };
  const own = (target: object): Array<string> =>
    Reflect.ownKeys(target)
      .map(String)
      .toSorted((a, b) => a.localeCompare(b));
  out.interfaces = ["ContactsManager", "ContactAddress", "PaymentAddress"].map(
    (name) => {
      const type = global(name) as unknown as new () => object;
      let error = "";
      try {
        Reflect.construct(type, []);
      } catch (error_) {
        error = (error_ as Error).message;
      }
      return [name, own(global(name).prototype), error];
    },
  );
  out.inherits =
    Object.getPrototypeOf(global("ContactAddress").prototype) ===
    global("PaymentAddress").prototype;
  const contacts = (navigator as unknown as { contacts: Manager }).contacts;
  out.navigator = [
    Object.prototype.toString.call(contacts),
    contacts === (navigator as unknown as { contacts: Manager }).contacts,
    typeof Object.getOwnPropertyDescriptor(Navigator.prototype, "contacts")
      ?.get,
    contacts.select?.length,
    contacts.getProperties?.length,
  ];
  out.properties = await contacts.getProperties?.();
  const settle = async (body: () => unknown): Promise<unknown> => {
    try {
      const value = body();
      if (!(value instanceof Promise)) return ["sync", typeof value];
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
  const select =
    (...args: Array<unknown>) =>
    async () =>
      contacts.select?.(...args);
  const options = {
    get multiple(): boolean {
      throw new Error("read multiple");
    },
  };
  out.idle = await settle(select(["name"]));
  out.errors = [
    await settle(select()),
    await settle(select(5)),
    await settle(select("name")),
    await settle(select(["bogus"])),
    await settle(select([], options)),
    await settle(select(["name"], 5)),
    await settle(async () => Reflect.apply(contacts.select!, {}, [["name"]])),
  ];
  return JSON.stringify(out);
}

async function gestured(): Promise<string> {
  type Manager = Record<string, (...args: Array<unknown>) => Promise<unknown>>;
  const contacts = (navigator as unknown as { contacts: Manager }).contacts;
  const out: Array<unknown> = [navigator.userActivation.isActive];
  const reason = async (
    promise: Promise<unknown> | undefined,
  ): Promise<Array<string>> => {
    try {
      await promise;
      return ["resolved"];
    } catch (error) {
      return [(error as Error).name, (error as Error).message];
    }
  };
  out.push(await reason(contacts.select?.([])));
  const first = reason(contacts.select?.(["name", "email"]));
  out.push(navigator.userActivation.isActive);
  out.push(await reason(contacts.select?.(["tel"])));
  void first;
  return JSON.stringify(out);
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

it("matches Chromium's Contact Picker API surface and errors", async () => {
  const app = render(Counter);
  expect(JSON.parse(await probe())).toEqual(await chromiumAnswer(probe, false));
  app.tap(app.byText("Count: 0"));
  expect(JSON.parse(await gestured())).toEqual(
    await chromiumAnswer(gestured, true),
  );
  app.contacts.cancel();
  await app.destroy();
});
