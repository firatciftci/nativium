import { afterEach, expect, it } from "vitest";
import type { Headless } from "@nativium/core/headless";
import { launch } from "@nativium/core/headless";
import { secureStorage } from "@nativium/core/native";
import Counter from "./fixtures/Counter.ts";

const session: { app: Headless | null } = { app: null };

afterEach(async () => {
  await session.app?.destroy();
  session.app = null;
});

function start(): Headless {
  const app = launch(Counter);
  session.app = app;
  return app;
}

async function failure(run: () => Promise<unknown>): Promise<string | null> {
  try {
    await run();
    return null;
  } catch (error) {
    return error instanceof DOMException ? error.name : String(error);
  }
}

it("keeps values across writes and deletes", async () => {
  start();
  expect(secureStorage.supported).toBe(true);
  expect(await secureStorage.get("token")).toBeNull();
  await secureStorage.set("token", "first");
  await secureStorage.set("token", "second");
  expect(await secureStorage.get("token")).toBe("second");
  await secureStorage.delete("token");
  expect(await secureStorage.get("token")).toBeNull();
  await secureStorage.delete("token");
});

it("asks for biometrics to read a protected value", async () => {
  const app = start();
  expect(secureStorage.authenticationSupported).toBe(true);
  await secureStorage.set("token", "secret", { requireAuthentication: true });
  expect(app.secureStorage.isProtected("token")).toBe(true);
  expect(app.secureStorage.prompts).toEqual([]);
  expect(await secureStorage.get("token", { prompt: "Sign in" })).toBe(
    "secret",
  );
  expect(app.secureStorage.prompts).toEqual(["Sign in"]);
  app.secureStorage.authentication = "cancel";
  expect(await failure(async () => secureStorage.get("token"))).toBe(
    "NotAllowedError",
  );
  await secureStorage.set("token", "plain");
  expect(app.secureStorage.isProtected("token")).toBe(false);
  expect(await secureStorage.get("token")).toBe("plain");
});

it("drops protected values when the enrolled biometrics change", async () => {
  const app = start();
  await secureStorage.set("token", "secret", { requireAuthentication: true });
  await secureStorage.set("name", "plain");
  app.secureStorage.changeEnrollment();
  expect(await secureStorage.get("token")).toBeNull();
  expect(await secureStorage.get("name")).toBe("plain");
});

it("refuses protection without enrolled biometrics", async () => {
  const app = start();
  app.secureStorage.canAuthenticate = false;
  expect(secureStorage.authenticationSupported).toBe(false);
  expect(
    await failure(async () =>
      secureStorage.set("token", "secret", { requireAuthentication: true }),
    ),
  ).toBe("NotSupportedError");
  expect(await secureStorage.get("token")).toBeNull();
});
