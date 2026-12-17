import { afterEach, expect, it } from "vitest";
import type { Headless } from "@nativium/core/headless";
import { launch } from "@nativium/core/headless";
import { appleSignIn } from "@nativium/core/native";
import Counter from "./fixtures/Counter.ts";

const SERVICE = "dev.nativium.check.web";
const RETURN = "https://example.com/apple/callback";

const session: { app: Headless | null } = { app: null };

afterEach(async () => {
  await session.app?.destroy();
  session.app = null;
  Reflect.deleteProperty(globalThis, "AppleID");
});

function start(profile: "android" | "ios"): Headless {
  const app = launch(Counter, { profile });
  session.app = app;
  app.auth.followsRedirects = false;
  return app;
}

async function opened(app: Headless): Promise<URL> {
  await expect.poll(() => app.auth.sessions.length).toBe(1);
  const [opening] = app.auth.sessions;
  if (opening == null) throw new Error("no sign-in session");
  return new URL(opening.url);
}

function relay(app: Headless, fields: Record<string, string>): void {
  const [opening] = app.auth.sessions;
  opening?.finish(
    `${app.auth.scheme}://apple?${new URLSearchParams(fields).toString()}`,
  );
}

it("runs Apple's web flow through the sign-in browser outside iOS", async () => {
  const app = start("android");
  expect(appleSignIn.supported).toBe(true);
  const signedIn = appleSignIn.signIn({
    clientId: SERVICE,
    redirectURI: RETURN,
    scope: "name email",
    state: "s1",
    nonce: "n1",
  });
  const url = await opened(app);
  expect(`${url.origin}${url.pathname}`).toBe(
    "https://appleid.apple.com/auth/authorize",
  );
  expect(Object.fromEntries(url.searchParams)).toEqual({
    client_id: SERVICE,
    redirect_uri: RETURN,
    response_type: "code id_token",
    response_mode: "form_post",
    state: "s1",
    scope: "name email",
    nonce: "n1",
  });
  expect(app.auth.sessions[0]?.callback).toBe(`${app.auth.scheme}:`);
  relay(app, {
    code: "c1",
    id_token: "t1",
    state: "s1",
    user: JSON.stringify({
      name: { firstName: "Ada", lastName: "Lovelace" },
      email: "ada@example.com",
    }),
  });
  await expect(signedIn).resolves.toEqual({
    authorization: { code: "c1", id_token: "t1", state: "s1" },
    user: {
      email: "ada@example.com",
      name: { firstName: "Ada", lastName: "Lovelace" },
    },
  });
});

it("checks the state it generates and leaves out the user after the first sign-in", async () => {
  const app = start("android");
  const signedIn = appleSignIn.signIn({
    clientId: SERVICE,
    redirectURI: RETURN,
  });
  const url = await opened(app);
  const state = url.searchParams.get("state") ?? "";
  expect(state).not.toBe("");
  expect(url.searchParams.has("scope")).toBe(false);
  relay(app, { code: "c2", id_token: "t2", state });
  await expect(signedIn).resolves.toEqual({
    authorization: { code: "c2", id_token: "t2" },
  });

  const forged = appleSignIn.signIn({ clientId: SERVICE, redirectURI: RETURN });
  await expect.poll(() => app.auth.sessions.length).toBe(2);
  app.auth.sessions[1]?.finish(
    `${app.auth.scheme}://apple?code=c3&id_token=t3&state=other`,
  );
  await expect(forged).rejects.toMatchObject({ name: "NotAllowedError" });
});

it("rejects with AbortError when the user cancels or the app aborts", async () => {
  const app = start("android");
  const declined = appleSignIn.signIn({
    clientId: SERVICE,
    redirectURI: RETURN,
    state: "s4",
  });
  await opened(app);
  relay(app, { error: "user_cancelled_authorize", state: "s4" });
  await expect(declined).rejects.toMatchObject({ name: "AbortError" });

  const dismissed = appleSignIn.signIn({
    clientId: SERVICE,
    redirectURI: RETURN,
  });
  await expect.poll(() => app.auth.sessions.length).toBe(2);
  app.auth.sessions[1]?.cancel();
  await expect(dismissed).rejects.toMatchObject({ name: "AbortError" });

  const controller = new AbortController();
  const aborted = appleSignIn.signIn({
    clientId: SERVICE,
    redirectURI: RETURN,
    signal: controller.signal,
  });
  await expect.poll(() => app.auth.sessions.length).toBe(3);
  controller.abort(new Error("stop"));
  await expect(aborted).rejects.toThrow("stop");
  expect(app.auth.sessions[2]?.state).toBe("canceled");

  await expect(
    appleSignIn.signIn({
      clientId: SERVICE,
      redirectURI: RETURN,
      signal: controller.signal,
    }),
  ).rejects.toThrow("stop");
  await expect(appleSignIn.signIn()).rejects.toBeInstanceOf(TypeError);
});

it("uses the system sheet on iOS", async () => {
  const app = start("ios");
  expect(appleSignIn.supported).toBe(true);
  const signedIn = appleSignIn.signIn({
    clientId: SERVICE,
    redirectURI: RETURN,
    scope: "name email",
    state: "s5",
    nonce: "n5",
  });
  await expect
    .poll(() => app.appleSignIn.request)
    .toEqual({ scopes: ["name", "email"], state: "s5", nonce: "n5" });
  app.appleSignIn.approve({
    code: "c5",
    idToken: "t5",
    email: "ada@privaterelay.appleid.com",
    givenName: "Ada",
  });
  await expect(signedIn).resolves.toEqual({
    authorization: { code: "c5", id_token: "t5", state: "s5" },
    user: {
      email: "ada@privaterelay.appleid.com",
      name: { firstName: "Ada", lastName: "" },
    },
  });
  expect(app.auth.sessions).toHaveLength(0);

  const repeat = appleSignIn.signIn();
  await expect.poll(() => app.appleSignIn.request).not.toBeNull();
  app.appleSignIn.approve({ code: "c6", idToken: "t6" });
  await expect(repeat).resolves.toEqual({
    authorization: { code: "c6", id_token: "t6" },
  });

  const declined = appleSignIn.signIn();
  await expect.poll(() => app.appleSignIn.request).not.toBeNull();
  app.appleSignIn.cancel();
  await expect(declined).rejects.toMatchObject({ name: "AbortError" });

  const controller = new AbortController();
  const aborted = appleSignIn.signIn({ signal: controller.signal });
  await expect.poll(() => app.appleSignIn.request).not.toBeNull();
  controller.abort(new Error("stop"));
  await expect(aborted).rejects.toThrow("stop");
  expect(app.appleSignIn.request).toBeNull();
});

it("uses Sign in with Apple JS in its popup mode on the web", async () => {
  const { appleSignIn: web } =
    await import("../src/native/web-apple-sign-in.ts");
  const configs: Array<Record<string, unknown>> = [];
  const outcomes: Array<() => Promise<unknown>> = [
    async () => ({
      authorization: { code: "c7", id_token: "t7", state: "s7" },
    }),
    async () => {
      throw Object.assign(new Error("closed"), {
        error: "popup_closed_by_user",
      });
    },
  ];
  let call = 0;
  Reflect.set(globalThis, "AppleID", {
    auth: {
      init: (config: Record<string, unknown>) => {
        configs.push(config);
      },
      signIn: async () => outcomes[call++]?.(),
    },
  });
  await expect(
    web.signIn({
      clientId: SERVICE,
      redirectURI: RETURN,
      scope: "email",
      state: "s7",
    }),
  ).resolves.toEqual({
    authorization: { code: "c7", id_token: "t7", state: "s7" },
  });
  expect(configs[0]).toEqual({
    clientId: SERVICE,
    redirectURI: RETURN,
    scope: "email",
    state: "s7",
    nonce: "",
    usePopup: true,
  });
  await expect(
    web.signIn({ clientId: SERVICE, redirectURI: RETURN }),
  ).rejects.toMatchObject({
    name: "AbortError",
    message: "popup_closed_by_user",
  });
  await expect(web.signIn()).rejects.toBeInstanceOf(TypeError);
});
