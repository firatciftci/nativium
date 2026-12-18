import { afterAll, expect, it } from "vitest";
import { parseSms } from "#web/parts/credentials/credentials";
import { launch } from "@nativium/core/headless";
import { sharedChromium } from "./fixtures/chromium.ts";
import Counter from "./fixtures/Counter.ts";

const ORIGIN = "https://app.test";

const browser = await sharedChromium({ channel: "chromium" });

afterAll(async () => {
  await browser.close();
});

type Otp = Credential & { code: string };
type Get = (options: unknown) => Promise<Otp | null>;

async function probe(): Promise<unknown> {
  const out: Record<string, unknown> = {};
  const get = navigator.credentials.get.bind(navigator.credentials) as Get;
  const finished = async (promise: Promise<Otp | null>): Promise<unknown> => {
    try {
      const value = await promise;
      return ["resolved", value?.type, value?.code];
    } catch (error) {
      return [
        "rejected",
        (error as Error).name,
        (error as Error).message,
        String(error),
      ];
    }
  };
  const outcome = async (promise: Promise<Otp | null>): Promise<unknown> =>
    Promise.race([
      finished(promise),
      new Promise((resolve) => {
        setTimeout(() => {
          resolve(["pending"]);
        }, 200);
      }),
    ]);
  const settle = async (options: unknown): Promise<unknown> => {
    try {
      return await outcome(get(options));
    } catch (error) {
      return ["threw", (error as Error).name, (error as Error).message];
    }
  };
  const type = Reflect.get(globalThis, "OTPCredential") as {
    prototype: object;
    length: number;
  } & (new () => object);
  const prototype = type.prototype;
  out.interface = [
    type.length,
    Object.getOwnPropertyNames(prototype).toSorted((a, b) =>
      a.localeCompare(b),
    ),
    (Reflect.getPrototypeOf(prototype) as { constructor: { name: string } })
      .constructor.name,
    typeof Object.getOwnPropertyDescriptor(prototype, "code")?.get,
  ];
  try {
    Reflect.construct(type, []);
  } catch (error) {
    out.construct = [(error as Error).name, (error as Error).message];
  }
  out.errors = [
    await settle({ otp: {} }),
    await settle({ otp: null }),
    await settle({ otp: "x" }),
    await settle({ otp: { transport: ["x"] } }),
    await settle({ otp: { transport: "sms" } }),
    await settle({ otp: { transport: 5 } }),
    await settle({
      otp: { transport: ["sms"] },
      signal: AbortSignal.abort("why"),
    }),
    await settle({}),
  ];
  const first = outcome(get({ otp: { transport: ["sms"] } }));
  const controller = new AbortController();
  const second = get({
    otp: { transport: ["sms"] },
    signal: controller.signal,
  });
  out.first = await first;
  controller.abort("stopped");
  out.second = await outcome(second);
  const third = new AbortController();
  out.third = await outcome(
    get({ otp: { transport: ["sms"] }, signal: third.signal }),
  );
  third.abort("done");
  return out;
}

it("matches Chromium's WebOTP surface, errors, and pending requests", async () => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.route(`${ORIGIN}/**`, async (route) =>
    route.fulfill({
      body: "<!doctype html><html><body></body></html>",
      contentType: "text/html",
    }),
  );
  await page.goto(`${ORIGIN}/`);
  const expected = await page.evaluate(probe);
  await context.close();
  const app = launch(Counter, { url: `${ORIGIN}/` });
  try {
    expect(await probe()).toEqual(expected);
  } finally {
    await app.destroy();
  }
}, 60_000);

it("reads a one-time code from an SMS bound to the app's origin", async () => {
  const app = launch(Counter, { url: `${ORIGIN}/` });
  const get = navigator.credentials.get.bind(navigator.credentials) as Get;
  try {
    const wrong = get({ otp: { transport: ["sms"] } });
    expect(app.credentials.isWaitingForSms).toBe(true);
    app.credentials.sms("Your code is 123456.\n\n@other.test #123456");
    const matched = get({ otp: { transport: ["sms"] } });
    await expect(wrong).rejects.toThrow("OTP retrieval was cancelled.");
    app.credentials.sms("Your code is 654321.\n\n@app.test #654321");
    const credential = await matched;
    expect([credential?.type, credential?.id, credential?.code]).toEqual([
      "otp",
      "",
      "654321",
    ]);
    expect(app.credentials.isWaitingForSms).toBe(false);
    const declined = get({ otp: { transport: ["sms"] } });
    app.credentials.declineSms();
    const controller = new AbortController();
    const aborted = get({
      otp: { transport: ["sms"] },
      signal: controller.signal,
    });
    await expect(declined).rejects.toThrow("OTP retrieval was cancelled.");
    controller.abort("stop");
    await expect(aborted).rejects.toBe("stop");
    expect(app.credentials.isWaitingForSms).toBe(false);
    app.credentials.hasSmsBackend = false;
    await expect(get({ otp: { transport: ["sms"] } })).rejects.toThrow(
      "OTP backend unavailable.",
    );
  } finally {
    app.credentials.hasSmsBackend = true;
    await app.destroy();
  }
});

it("parses SMS messages with Chromium's WebOTP format", () => {
  expect(
    [
      "@app.test #123",
      "Code: 123\n@app.test #123 @frame.test",
      "@localhost #9",
      "@sub.localhost #9",
      "@127.0.0.1 #9",
      "x@app.test #123",
      "@app.test#123",
      "@app.test #12#3",
      "@app_test.com #1",
      "@localhost:5173 #1",
      "text\n @APP.test #abc",
    ].map((sms) => parseSms(sms)),
  ).toEqual([
    { origins: ["https://app.test"], code: "123" },
    { origins: ["https://frame.test", "https://app.test"], code: "123" },
    { origins: ["http://localhost"], code: "9" },
    { origins: ["http://sub.localhost"], code: "9" },
    { origins: ["http://127.0.0.1"], code: "9" },
    null,
    null,
    { origins: ["https://app.test"], code: "12" },
    null,
    null,
    { origins: ["https://app.test"], code: "abc" },
  ]);
});

it("leaves WebOTP out on iOS, as Safari does", async () => {
  const app = launch(Counter, { url: `${ORIGIN}/`, profile: "ios" });
  try {
    expect(Reflect.has(globalThis, "OTPCredential")).toBe(false);
    await expect(
      navigator.credentials.get({
        otp: { transport: ["x"] },
      } as CredentialRequestOptions),
    ).rejects.toThrow("No credential type was specified in the request.");
    expect(app.credentials.isWaitingForSms).toBe(false);
  } finally {
    await app.destroy();
  }
});
