import type { AddressInfo } from "node:net";
import type { CDPSession, Page } from "playwright-core";
import { createServer } from "node:http";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import type { HeadlessIdentityAnswer } from "@nativium/core/headless";
import { loginStatusOf } from "#web/parts/credentials/identity";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

type IdpAccount = {
  id: string;
  name: string;
  given_name?: string;
  email?: string;
  picture?: string;
  approved_clients?: Array<string>;
  login_hints?: Array<string>;
};
type Idp = { accounts: Array<IdpAccount>; assertion: unknown };
type Step = {
  call: "get" | "disconnect";
  options: unknown;
  answers?: Array<HeadlessIdentityAnswer>;
  idp?: Partial<Idp>;
};
type Outcome = { result: unknown; requests: Array<string> };

const JOHN: IdpAccount = {
  id: "1234",
  name: "John Doe",
  given_name: "John",
  email: "john@idp.example",
  picture: "",
};
const JANE: IdpAccount = {
  id: "5678",
  name: "Jane Roe",
  given_name: "Jane",
  email: "jane@idp.example",
  picture: "",
};

const idp: Idp = { accounts: [], assertion: { token: "token-1" } };
const seen: Array<string> = [];

const provider = createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://localhost");
  const json = (body: unknown): void => {
    response.writeHead(200, {
      "content-type": "application/json",
      "access-control-allow-origin": request.headers.origin ?? "*",
      "access-control-allow-credentials": "true",
    });
    response.end(JSON.stringify(body));
  };
  let body = "";
  request.on("data", (chunk) => {
    body += String(chunk);
  });
  request.on("end", () => {
    seen.push(
      [
        request.method,
        `${url.pathname}${url.search}`,
        `dest=${String(request.headers["sec-fetch-dest"])}`,
        `origin=${String(request.headers.origin)}`,
        `referer=${String(request.headers.referer)}`,
        body,
      ].join(" "),
    );
    if (url.pathname === "/.well-known/web-identity")
      return json({
        provider_urls: [`http://${String(request.headers.host)}/config.json`],
      });
    if (url.pathname === "/config.json")
      return json({
        accounts_endpoint: "/accounts",
        client_metadata_endpoint: "/client",
        id_assertion_endpoint: "/assert",
        login_url: "/login",
        disconnect_endpoint: "/disconnect",
      });
    if (url.pathname === "/accounts") return json({ accounts: idp.accounts });
    if (url.pathname === "/client") return json({});
    if (url.pathname === "/assert") return json(idp.assertion);
    if (url.pathname === "/disconnect") return json({ account_id: "1234" });
    response.writeHead(404);
    response.end();
  });
});

const app = createServer((_, response) => {
  response.writeHead(200, { "content-type": "text/html" });
  response.end("<!doctype html><html><body></body></html>");
});

for (const server of [provider, app])
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });

const idpOrigin = `http://localhost:${(provider.address() as AddressInfo).port}`;
const appOrigin = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
const configURL = `${idpOrigin}/config.json`;
const browser = await chromium.connect(inject("chromium"));

afterAll(async () => {
  await browser.close();
  for (const server of [provider, app])
    await new Promise((resolve) => {
      server.close(resolve);
    });
});

async function call(step: Step): Promise<unknown> {
  try {
    if (step.call === "disconnect") {
      const disconnect = Reflect.get(
        Reflect.get(globalThis, "IdentityCredential") as object,
        "disconnect",
      ) as (options: unknown) => Promise<void>;
      await disconnect(step.options);
      return "disconnected";
    }
    const credential = (await navigator.credentials.get(
      step.options as CredentialRequestOptions,
    )) as unknown as Record<string, unknown> | null;
    return {
      kind: credential?.constructor.name,
      type: credential?.type,
      id: credential?.id,
      token: credential?.token,
      isAutoSelected: credential?.isAutoSelected,
      configURL: credential?.configURL,
    };
  } catch (error) {
    const caught = error as Record<string, unknown>;
    return {
      kind: (error as object).constructor.name,
      name: caught.name,
      message: caught.message,
      error: caught.error,
      code: caught.code,
      url: caught.url,
    };
  }
}

function answer(
  session: CDPSession,
  answers: Array<HeadlessIdentityAnswer>,
): void {
  session.on("FedCm.dialogShown", (event: { dialogId: string }) => {
    const next = answers.shift() ?? "dismiss";
    if (next === "wait") return;
    void (
      next === "dismiss"
        ? session.send("FedCm.dismissDialog", { dialogId: event.dialogId })
        : next === "continue"
          ? session.send("FedCm.clickDialogButton", {
              dialogId: event.dialogId,
              dialogButton: "ConfirmIdpLoginContinue",
            })
          : session.send("FedCm.selectAccount", {
              dialogId: event.dialogId,
              accountIndex: next.select,
            })
    ).catch(() => {});
  });
  session.on(
    "FedCm.dialogShown",
    (event: { dialogId: string; dialogType: string }) => {
      if (event.dialogType === "Error")
        void session
          .send("FedCm.clickDialogButton", {
            dialogId: event.dialogId,
            dialogButton: "ErrorGotIt",
          })
          .catch(() => {});
    },
  );
}

async function inChromium(steps: Array<Step>): Promise<Array<Outcome>> {
  const page: Page = await browser.newPage();
  const session = await page.context().newCDPSession(page);
  await session.send("FedCm.enable", { disableRejectionDelay: true });
  const answers: Array<HeadlessIdentityAnswer> = [];
  answer(session, answers);
  const outcomes: Array<Outcome> = [];
  try {
    await page.goto(`${appOrigin}/`);
    for (const step of steps) {
      Object.assign(idp, step.idp);
      answers.splice(0, answers.length, ...(step.answers ?? []));
      seen.length = 0;
      const result = await page.evaluate(call, step);
      outcomes.push({ result, requests: seen.toSorted() });
    }
  } finally {
    await page.context().close();
  }
  return outcomes;
}

async function inNativium(steps: Array<Step>): Promise<Array<Outcome>> {
  const nativium = launch(Counter, { url: `${appOrigin}/` });
  const answers: Array<HeadlessIdentityAnswer> = [];
  nativium.identity.answer = () => answers.shift() ?? "dismiss";
  const outcomes: Array<Outcome> = [];
  try {
    for (const step of steps) {
      Object.assign(idp, step.idp);
      answers.splice(0, answers.length, ...(step.answers ?? []));
      seen.length = 0;
      const result = await call(step);
      outcomes.push({ result, requests: seen.toSorted() });
    }
  } finally {
    await nativium.destroy();
  }
  return outcomes;
}

async function compare(steps: Array<Step>): Promise<Array<Outcome>> {
  const reset: Idp = { accounts: [JOHN], assertion: { token: "token-1" } };
  Object.assign(idp, reset);
  const expected = await inChromium(steps);
  Object.assign(idp, reset);
  const actual = await inNativium(steps);
  expect(actual).toEqual(expected);
  return actual;
}

const identity = (extra: Record<string, unknown> = {}): unknown => ({
  identity: {
    providers: [{ configURL, clientId: "rp1", nonce: "n1", ...extra }],
  },
});

it("rejects malformed identity requests as Chromium does", async () => {
  await compare(
    [
      { identity: {} },
      { identity: { providers: [] } },
      { identity: { providers: [{ clientId: "rp1" }] } },
      { identity: { providers: [{ configURL }] } },
      { identity: { providers: [{ configURL: "http://[", clientId: "x" }] } },
      {
        identity: {
          providers: [
            { configURL, clientId: "x" },
            { configURL: "http://[", clientId: "x" },
          ],
        },
      },
      {
        identity: {
          providers: [
            { configURL: "https://example.com/c.json", clientId: "x" },
          ],
        },
      },
      { ...(identity() as object), mediation: "conditional" },
      { ...(identity() as object), mediation: "silent" },
    ].map((options) => ({ call: "get" as const, options })),
  );
});

it("fetches the well-known file, config, accounts, and client metadata, then posts the assertion", async () => {
  const outcomes = await compare([
    { call: "get", options: identity(), answers: ["dismiss"] },
    { call: "get", options: identity(), answers: [{ select: 0 }] },
    {
      call: "get",
      options: identity({ params: { scope: "profile" }, fields: ["email"] }),
      idp: { accounts: [JOHN, JANE] },
      answers: [{ select: 1 }],
    },
    {
      call: "get",
      options: identity({ nonce: undefined, loginHint: "jane" }),
      idp: { accounts: [JOHN, { ...JANE, login_hints: ["jane"] }] },
      answers: [{ select: 0 }],
    },
  ]);
  expect(outcomes[1]?.result).toMatchObject({ token: "token-1" });
});

it("signs a returning account in without the chooser, and honors mediation", async () => {
  const returning = { ...JOHN, approved_clients: ["rp1"] };
  await compare([
    { call: "get", options: identity(), idp: { accounts: [returning] } },
    { call: "get", options: identity() },
    {
      call: "get",
      options: { ...(identity() as object), mediation: "silent" },
    },
    {
      call: "get",
      options: { ...(identity() as object), mediation: "required" },
      answers: [{ select: 0 }],
    },
    {
      call: "get",
      options: identity(),
      idp: { accounts: [returning, { ...JANE, approved_clients: ["rp1"] }] },
      answers: [{ select: 1 }],
    },
  ]);
});

it("turns assertion errors into IdentityCredentialError", async () => {
  await compare([
    {
      call: "get",
      options: identity(),
      idp: { assertion: { error: { code: "invalid_request", url: "/why" } } },
      answers: [{ select: 0 }],
    },
    {
      call: "get",
      options: identity(),
      idp: { assertion: { error: { code: "temporarily_unavailable" } } },
      answers: [{ select: 0 }],
    },
    {
      call: "get",
      options: identity(),
      idp: { assertion: {} },
      answers: [{ select: 0 }],
    },
  ]);
});

it("remembers that the person is signed out of a provider with no accounts", async () => {
  await compare([
    { call: "get", options: identity(), idp: { accounts: [] } },
    { call: "get", options: identity() },
  ]);
});

it("disconnects an account", async () => {
  await compare([
    { call: "get", options: identity(), answers: [{ select: 0 }] },
    {
      call: "disconnect",
      options: { configURL, clientId: "rp1", accountHint: "1234" },
    },
    { call: "get", options: identity(), answers: [{ select: 0 }] },
    { call: "disconnect", options: { configURL, clientId: "rp1" } },
  ]);
});

it("shapes the FedCM interfaces as Chromium does", async () => {
  const probe = async (): Promise<unknown> => {
    const names = (target: object | undefined): Array<string> | null =>
      target == null ? null : Object.getOwnPropertyNames(target).toSorted();
    const global = globalThis as unknown as Record<
      string,
      { prototype: object } | undefined
    >;
    const ErrorClass = global.IdentityCredentialError as unknown as new (
      message?: string,
      options?: unknown,
    ) => Record<string, unknown>;
    const error = new ErrorClass("m", { error: "c", url: "/u" });
    const provider = global.IdentityProvider as unknown as Record<
      string,
      (...args: Array<unknown>) => unknown
    >;
    const outcome = async (work: () => unknown): Promise<string> => {
      try {
        return String(await work());
      } catch (error_) {
        return error_ instanceof Error
          ? `${error_.name}: ${error_.message}`
          : String(error_);
      }
    };
    const statics = [
      await outcome(() => provider.close?.()),
      await outcome(async () => provider.resolve?.("t")),
      await outcome(async () => provider.getUserInfo?.()),
      await outcome(async () =>
        provider.getUserInfo?.({
          configURL: "https://idp.test/c",
          clientId: "c",
        }),
      ),
      await outcome(() => new (provider as unknown as new () => unknown)()),
    ];
    return {
      statics,
      credential: names(global.IdentityCredential),
      prototype: names(global.IdentityCredential?.prototype),
      provider: names(global.IdentityProvider),
      error: names(global.IdentityCredentialError?.prototype),
      fields: [error.name, error.message, error.error, error.code, error.url],
      login: names(
        Object.getPrototypeOf(Reflect.get(navigator, "login")) as object,
      ),
    };
  };
  const page = await browser.newPage();
  try {
    await page.goto(`${appOrigin}/`);
    const expected = await page.evaluate(probe);
    const nativium = launch(Counter, { url: `${appOrigin}/` });
    try {
      expect(await probe()).toEqual(expected);
    } finally {
      await nativium.destroy();
    }
  } finally {
    await page.context().close();
  }
});

it("words the account chooser, signs in through the login URL, and follows continue_on", async () => {
  Object.assign(idp, { accounts: [JOHN], assertion: { token: "token-1" } });
  const nativium = launch(Counter, { url: `${appOrigin}/` });
  try {
    const answers: Array<HeadlessIdentityAnswer> = ["continue", { select: 0 }];
    nativium.identity.answer = () => answers.shift() ?? "dismiss";
    nativium.identity.signIn = async () => {
      idp.accounts = [JANE];
      return { status: "logged-in" };
    };
    const first = (await navigator.credentials.get(
      identity({ fields: ["name", "email"] }) as CredentialRequestOptions,
    )) as unknown as { token: string };
    expect(first.token).toBe("token-1");
    expect(nativium.identity.signIns).toEqual([`${idpOrigin}/login`]);
    expect(nativium.identity.sheets[0]).toMatchObject({
      title: "Sign in to 127.0.0.1 with localhost",
      accounts: [{ name: "John Doe", email: "john@idp.example", picture: "" }],
      button: "Continue as John",
      disclosure:
        "localhost will share your name and email address with this site to continue.",
    });
    expect(nativium.identity.sheets[1]?.button).toBe("Continue as Jane");
    idp.assertion = { continue_on: "/continue" };
    nativium.identity.signIn = async () => ({ token: "token-2" });
    nativium.identity.answer = () => ({ select: 0 });
    const second = (await navigator.credentials.get({
      ...(identity() as object),
      mediation: "required",
    })) as unknown as { token: string };
    expect(second.token).toBe("token-2");
    expect(nativium.identity.signIns.at(-1)).toBe(`${idpOrigin}/continue`);
    nativium.identity.answer = () => "wait";
    const controller = new AbortController();
    const pending = navigator.credentials.get({
      ...(identity() as object),
      mediation: "required",
      signal: controller.signal,
    });
    await expect.poll(() => nativium.identity.sheets.length).toBe(4);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  } finally {
    await nativium.destroy();
  }
});

it("takes a login status only from a frame whose surrounding pages are on the provider's site", async () => {
  const nativium = launch(Counter, { url: `${appOrigin}/` });
  const idpPage = new URL("https://idp.example.co.uk/login");
  const insecure = new URL("https://login.example.co.uk");
  insecure.protocol = "http:";
  const statusAmong = (...around: Array<string>): string | null =>
    loginStatusOf([{ status: "logged-in", around }], idpPage);
  try {
    expect([
      statusAmong(),
      statusAmong("https://idp.example.co.uk"),
      statusAmong("https://login.example.co.uk", "https://example.co.uk:8443"),
      statusAmong("https://other.co.uk"),
      statusAmong("https://login.example.co.uk", "https://other.co.uk"),
      statusAmong(insecure.origin),
      statusAmong("null"),
    ]).toEqual(["logged-in", "logged-in", "logged-in", null, null, null, null]);
    expect(
      loginStatusOf(
        [
          { status: "logged-out", around: [] },
          { status: "logged-in", around: ["https://other.co.uk"] },
          { status: "unknown", around: [] },
        ],
        idpPage,
      ),
    ).toBe("logged-out");
  } finally {
    await nativium.destroy();
  }
});

it("asks Credential Manager for Google's ID token on Android", async () => {
  const nativium = launch(Counter, {
    url: `${appOrigin}/`,
    profile: "android",
  });
  try {
    const requests: Array<unknown> = [];
    nativium.credentials.google = async (request) => {
      requests.push(request);
      return "google-id-token";
    };
    const options = {
      identity: {
        providers: [
          {
            configURL: "https://accounts.google.com/gsi/fedcm.json",
            clientId: "web-client-id",
            nonce: "n1",
          },
        ],
      },
    };
    const credential = (await navigator.credentials.get(
      options as CredentialRequestOptions,
    )) as unknown as Record<string, unknown>;
    expect([credential.token, credential.configURL]).toEqual([
      "google-id-token",
      "https://accounts.google.com/gsi/fedcm.json",
    ]);
    expect(requests).toEqual([
      {
        clientId: "web-client-id",
        nonce: "n1",
        isAutoSelect: true,
        isAuthorizedOnly: false,
      },
    ]);
    nativium.credentials.google = async () => {
      throw new DOMException("none", "NetworkError");
    };
    await expect(
      navigator.credentials.get(options as CredentialRequestOptions),
    ).rejects.toMatchObject({
      name: "NetworkError",
      message: "Error retrieving a token.",
    });
  } finally {
    await nativium.destroy();
  }
});
