import { beforeEach, expect, it, vi } from "vitest";
import type { NotificationToShow } from "#web/notification-objects";
import type { NotificationRequest } from "#web/notifications.native";
import { screenOrientation } from "#web/device";
import {
  closeNotification,
  forgetNotifications,
  listNotifications,
  showNotification,
} from "#web/notifications";
import { isUnsubscribed, pushSubscription, subscribePush } from "#web/push";

type Call = { name: string; end: (error?: Error) => void };

const host = vi.hoisted(() => {
  const calls: Array<Call> = [];
  const ids = new Map<string, string>();
  const sync = (name: string): void => {
    calls.push({ name, end: () => {} });
  };
  const call = async (name: string): Promise<void> =>
    new Promise((resolve, reject) => {
      calls.push({
        name,
        end: (error) => {
          if (error == null) resolve();
          else reject(error);
        },
      });
    });
  return {
    calls,
    ids,
    notifications: {
      supported: true,
      permission: () => "granted",
      show: async (request: NotificationRequest) => {
        ids.set(request.title, request.id);
        await call(`show ${request.title}`);
      },
      close: (keys: Array<string>) => {
        sync(`close ${keys.map((key) => key.split("#").at(-1)).join(",")}`);
      },
      displayed: async () => [],
      scheduled: async () => [],
    },
    device: {
      supported: true,
      lockOrientation: async (type: string) => call(`lock ${type}`),
      unlockOrientation: () => {
        sync("unlock");
      },
    },
    push: {
      supported: true,
      register: async () => {
        await call("register");
        return "test:push";
      },
      unregister: async () => call("unregister"),
    },
  };
});

vi.mock("#web/notifications.native", () => ({ default: host.notifications }));
vi.mock("#web/device.native", () => ({ default: host.device }));
vi.mock("#web/push.native", () => ({ default: host.push }));

beforeEach(() => {
  host.calls.length = 0;
});

function names(): Array<string> {
  return host.calls.map(({ name }) => name);
}

async function turn(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, 20);
  });
}

async function end(name: string, error?: Error): Promise<void> {
  await turn();
  host.calls.findLast((call) => call.name === name)?.end(error);
  await turn();
}

function record(title: string, tag: string): NotificationToShow {
  return {
    id: "",
    scope: "/",
    title,
    dir: "auto",
    lang: "",
    body: "",
    tag,
    icon: "",
    image: "",
    badge: "",
    vibrate: [],
    timestamp: 0,
    requireInteraction: false,
    silent: null,
    renotify: false,
    showTrigger: null,
    data: new Uint8Array(0),
    actions: [],
    shown: { icon: "", image: "", badge: "", actions: [] },
  };
}

it("shows the later of two notifications with one tag last, and doesn't hold up another tag", async () => {
  const first = showNotification("/", record("first", "a"));
  const second = showNotification("/", record("second", "a"));
  const other = showNotification("/", record("other", "b"));
  await turn();
  expect(names()).toEqual(["show first", "show other"]);
  const failed = expect(first).rejects.toThrow("no pictures");
  await end("show first", new Error("no pictures"));
  await failed;
  expect(names().slice(2)).toEqual(["show second"]);
  await end("show second");
  await end("show other");
  await Promise.all([second, other]);
});

it("closes a notification only after the host has shown it", async () => {
  const shown = showNotification("/", record("brief", "c"));
  closeNotification(host.ids.get("brief") ?? "");
  await turn();
  expect(names()).toEqual(["show brief"]);
  await end("show brief");
  await shown;
  expect(names()).toEqual(["show brief", "close c"]);
});

it("closes at once when nothing is pending", async () => {
  const shown = showNotification("/", record("kept", "d"));
  await end("show kept");
  await shown;
  closeNotification(host.ids.get("kept") ?? "");
  expect(names()).toEqual(["show kept", "close d"]);
});

it("never shows a notification that was replaced or closed before its turn", async () => {
  const shows = [
    showNotification("/", record("one", "e")),
    showNotification("/", record("two", "e")),
    showNotification("/", record("three", "e")),
  ];
  forgetNotifications("/");
  await end("show one");
  await Promise.all(shows);
  expect(names()[0]).toBe("show one");
  expect(names().filter((name) => name.startsWith("show"))).toHaveLength(1);
  expect(names()).toContain("close e");
});

it("keeps the record of a notification that is still being shown when the app lists them", async () => {
  const shown = showNotification("/", record("pending", "f"));
  expect(await listNotifications("/", "", true)).toEqual([]);
  closeNotification(host.ids.get("pending") ?? "");
  await end("show pending");
  await shown;
  expect(names()).toEqual(["show pending", "close f"]);
});

it("unlocks the screen orientation after the lock before it, and locks it in the order of the calls", async () => {
  vi.stubGlobal("document", { visibilityState: "visible" });
  const orientation = screenOrientation();
  const locked = orientation.lock("landscape");
  const canceled = expect(locked).rejects.toMatchObject({ name: "AbortError" });
  orientation.unlock();
  await canceled;
  await turn();
  expect(names()).toEqual(["lock landscape"]);
  await end("lock landscape");
  expect(names()).toEqual(["lock landscape", "unlock"]);
  const first = expect(orientation.lock("portrait")).rejects.toMatchObject({
    name: "AbortError",
  });
  const second = orientation.lock("any");
  await first;
  expect(names().slice(2)).toEqual(["lock portrait"]);
  await end("lock portrait", new Error("can't lock"));
  expect(names().slice(3)).toEqual(["lock any"]);
  await end("lock any");
  await second;
  orientation.unlock();
  expect(names().slice(4)).toEqual(["unlock"]);
  vi.unstubAllGlobals();
});

it("registers for push only after the unregistration before it, and never unregisters under a new subscription", async () => {
  const options = { userVisibleOnly: true, key: new Uint8Array(65) };
  const first = subscribePush("/", options, false, () => true);
  await end("register");
  await first;
  const removed = isUnsubscribed("/");
  const second = subscribePush("/", options, false, () => true);
  await turn();
  expect(names()).toEqual(["register", "unregister"]);
  expect(await pushSubscription("/")).toBeNull();
  await end("unregister");
  expect(await removed).toBe(true);
  expect(names()).toEqual(["register", "unregister", "register"]);
  await end("register");
  expect(await pushSubscription("/")).toEqual(await second);
  const other = subscribePush("/other/", options, false, () => true);
  await turn();
  expect(await isUnsubscribed("/")).toBe(true);
  await end("register");
  await other;
  expect(names().slice(3)).toEqual(["register"]);
});
