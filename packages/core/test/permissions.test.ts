import { render } from "@nativium/svelte/headless";
import { expect, it } from "vitest";
import {
  openPermissionSettings,
  permissionDetails,
  requestPermission,
} from "@nativium/core/native";
import Contacts from "./fixtures/native/contacts.native.ts";
import Native from "./fixtures/native/Native.svelte";

const STUBS = {
  views: { Dial: {} },
  modules: { Contacts: { count: async () => 3 } },
};

async function failure(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
    return null;
  } catch (error) {
    return error;
  }
}

it("answers queries and rejects descriptors the way Chrome does", async () => {
  const app = render(Native, STUBS);
  const geolocation = await navigator.permissions.query({
    name: "geolocation",
  });
  expect(geolocation).toBeInstanceOf(PermissionStatus);
  expect([geolocation.name, geolocation.state]).toEqual([
    "geolocation",
    "prompt",
  ]);
  const camera = await navigator.permissions.query({ name: "camera" });
  expect(camera.name).toBe("video_capture");
  expect(await navigator.permissions.query({ name: "geolocation" })).not.toBe(
    geolocation,
  );
  const push = await navigator.permissions.query({
    name: "push",
    userVisibleOnly: true,
  } as PermissionDescriptor);
  expect(push.name).toBe("notifications");
  const storage = await navigator.permissions.query({
    name: "persistent-storage",
  });
  expect(storage.state).toBe("granted");
  const query = async (descriptor: unknown): Promise<PermissionStatus> =>
    navigator.permissions.query(descriptor as PermissionDescriptor);
  const unknown = await failure(async () => query({ name: "bluetooth" }));
  expect(unknown).toBeInstanceOf(TypeError);
  expect((unknown as Error).message).toBe(
    "Failed to execute 'query' on 'Permissions': Failed to read the 'name' property from 'PermissionDescriptor': The provided value 'bluetooth' is not a valid enum value of type PermissionName.",
  );
  const pushed = await failure(async () => query({ name: "push" }));
  expect((pushed as DOMException).name).toBe("NotSupportedError");
  const missing = await failure(async () => query(undefined));
  expect((missing as Error).message).toBe(
    "Failed to execute 'query' on 'Permissions': parameter 1 is not of type 'object'.",
  );
  expect(() => new PermissionStatus()).toThrow("Illegal constructor");
  await app.destroy();
});

it("fires change on every live status when a test sets the state", async () => {
  const app = render(Native, STUBS);
  const status = await navigator.permissions.query({ name: "geolocation" });
  const seen: Array<string> = [];
  status.addEventListener("change", () => {
    seen.push(`listener ${status.state}`);
  });
  Reflect.set(status, "onchange", () => {
    seen.push(`handler ${status.state}`);
  });
  app.permissions.set("geolocation", "denied");
  app.permissions.set("camera", "granted");
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(seen).toEqual(["listener denied", "handler denied"]);
  expect(status.state).toBe("denied");
  await app.destroy();
});

it("answers a worker's queries from the page and fires change there", async () => {
  const app = render(Native, STUBS);
  app.permissions.set("geolocation", "granted");
  const evaluate = Reflect.get(globalThis, "eval") as (
    source: string,
  ) => unknown;
  const body = `
    const status = await navigator.permissions.query({ name: "geolocation" });
    const storage = await navigator.permissions.query({ name: "persistent-storage" });
    status.onchange = () => postMessage(["change", status.state, Notification.permission]);
    postMessage(["start", status.state, storage.state, Notification.permission]);
  `;
  const messages: Array<unknown> = [];
  const worker = evaluate(
    `new Worker(URL.createObjectURL(new Blob([${JSON.stringify(body)}], { type: "text/javascript" })), { type: "module" })`,
  ) as Worker;
  const waiting: { count: number; resolve: () => void } = {
    count: 0,
    resolve: () => {},
  };
  worker.addEventListener("message", (event) => {
    messages.push(event.data);
    if (messages.length === waiting.count) waiting.resolve();
  });
  const received = async (count: number): Promise<void> =>
    new Promise((resolve) => {
      Object.assign(waiting, { count, resolve });
    });
  await received(1);
  app.permissions.set("notifications", "granted");
  app.permissions.set("geolocation", "denied");
  await received(2);
  worker.terminate();
  expect(messages).toEqual([
    ["start", "granted", "granted", "denied"],
    ["change", "denied", "granted"],
  ]);
  await app.destroy();
});

it("asks for a spec's permission before a member that requires it runs", async () => {
  const app = render(Native, STUBS);
  const status = await navigator.permissions.query({
    name: "contacts" as PermissionName,
  });
  expect([status.name, status.state]).toEqual(["contacts", "prompt"]);
  const refused = await failure(async () => Contacts.count());
  expect((refused as DOMException).name).toBe("NotAllowedError");
  expect(app.permissions.prompted).toEqual(["contacts"]);
  app.permissions.set("contacts", "granted");
  expect(await Contacts.count()).toBe(3);
  expect(app.permissions.prompted).toEqual(["contacts"]);
  expect(status.state).toBe("granted");
  app.permissions.set("contacts", "denied");
  expect(((await failure(async () => Contacts.count())) as Error).name).toBe(
    "NotAllowedError",
  );
  expect(app.permissions.prompted).toEqual(["contacts"]);
  await app.destroy();
});

it("reports details, requests, and opens settings through the native module", async () => {
  const app = render(Native, STUBS);
  expect(await permissionDetails("contacts")).toEqual({
    state: "prompt",
    canAsk: true,
    limited: false,
    provisional: false,
    precise: false,
    background: false,
  });
  expect(await requestPermission("geolocation")).toBe("prompt");
  app.permissions.set("geolocation", "granted");
  expect(await requestPermission("geolocation")).toBe("granted");
  expect(app.permissions.prompted).toEqual(["geolocation"]);
  await openPermissionSettings();
  expect(app.permissions.settingsOpened).toBe(1);
  await app.destroy();
});
