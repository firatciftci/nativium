import { expect, it } from "vitest";
import Device from "#web/device.native";
import Storage from "#web/storage.native";
import Clock from "./fixtures/native/clock.native.ts";

it("calls and observes built-in modules that never read views without rendering first, and every other module after rendering", () => {
  const entries: Array<string> = [];
  const bases = new Map([
    ["sn.storage", 100],
    ["sn.device", 200],
    ["Clock", 300],
  ]);
  const host = {
    platform: "ios",
    nativeModule: (name: string) => bases.get(name) ?? 400,
    nativeScratch: (size: number) => new ArrayBuffer(size),
    nativeCall: () => {
      entries.push("call rendered");
      return 0;
    },
    nativeCallDirect: () => {
      entries.push("call direct");
    },
    nativeObserve: () => {
      entries.push("observe rendered");
    },
    nativeObserveDirect: () => {
      entries.push("observe direct");
    },
  };
  Reflect.set(globalThis, "__nativium", host);
  try {
    Storage.setSession("https://app.test", "key", "value");
    Device.on("networkChanged", () => {});
    Clock.now();
    Clock.on("tick", () => {});
    expect(entries).toEqual([
      "call direct",
      "observe direct",
      "call rendered",
      "observe rendered",
    ]);
  } finally {
    Reflect.deleteProperty(globalThis, "__nativium");
  }
});
