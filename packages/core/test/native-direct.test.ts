import { expect, it } from "vitest";
import Storage from "#web/storage.native";
import Clock from "./fixtures/native/clock.native.ts";

it("calls the built-in storage module without rendering first, and every other module after rendering", () => {
  const entries: Array<string> = [];
  const host = {
    platform: "ios",
    nativeModule: (name: string) => (name === "sn.storage" ? 100 : 200),
    nativeScratch: (size: number) => new ArrayBuffer(size),
    nativeCall: () => {
      entries.push("rendered");
      return 0;
    },
    nativeCallDirect: () => {
      entries.push("direct");
    },
  };
  Reflect.set(globalThis, "__nativium", host);
  try {
    Storage.setSession("https://app.test", "key", "value");
    Clock.now();
    expect(entries).toEqual(["direct", "rendered"]);
  } finally {
    Reflect.deleteProperty(globalThis, "__nativium");
  }
});
