import { render } from "@nativium/svelte/headless";
import { afterEach, expect, it } from "vitest";
import type { Headless } from "@nativium/core/headless";
import { profile } from "#profile";
import { nativeHost } from "#renderer";
import Counter from "./fixtures/Counter.svelte";

const apps: Array<Headless> = [];

afterEach(async () => {
  for (const app of apps.splice(0)) await app.destroy();
});

it("follows Chrome on Android unless a test picks iOS", () => {
  const app = render(Counter);
  apps.push(app);
  expect(profile()).toBe("android");
  app.profile = "ios";
  expect(profile()).toBe("ios");
  apps.push(render(Counter, { profile: "ios" }));
  expect(profile()).toBe("ios");
});

it("takes the profile from the platform of a device host", () => {
  apps.push(render(Counter));
  const host = nativeHost();
  if (host == null) throw new Error("the headless host is not connected");
  delete host.profile;
  host.platform = "ios";
  expect(profile()).toBe("ios");
  host.platform = "android";
  expect(profile()).toBe("android");
});
