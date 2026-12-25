import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { Headless } from "@nativium/core/headless";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

setFlagsFromString("--expose-gc");
const gc = runInNewContext("gc") as () => void;
const DARK = "(prefers-color-scheme: dark)";

const session: { app: Headless | null } = { app: null };

beforeEach(() => {
  session.app = launch(Counter);
});

afterEach(async () => {
  await session.app?.destroy();
});

async function collect(): Promise<void> {
  for (let round = 0; round < 5; round++) {
    gc();
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function changeDocument(): Promise<void> {
  document.body.append(document.createElement("p"));
  session.app?.settle();
  await Promise.resolve();
}

function ignore(): void {}

function call(
  list: MediaQueryList,
  method: "addListener" | "removeListener",
  listener: () => void,
): void {
  Reflect.apply(Reflect.get(list, method) as () => void, list, [listener]);
}

function listen(
  add: (list: MediaQueryList) => void,
  view: Pick<Window, "matchMedia"> = globalThis,
): WeakRef<MediaQueryList> {
  const list = view.matchMedia(DARK);
  add(list);
  return new WeakRef(list);
}

async function watch(
  add: (status: PermissionStatus) => void,
): Promise<WeakRef<PermissionStatus>> {
  const status = await navigator.permissions.query({ name: "geolocation" });
  add(status);
  return new WeakRef(status);
}

it("keeps a media query list that only its change listener refers to", async () => {
  const heard: Array<string> = [];
  const hear = (name: string) => (): void => {
    heard.push(name);
  };
  listen((list) => {
    list.addEventListener("change", hear("addEventListener"));
  });
  listen((list) => {
    call(list, "addListener", hear("addListener"));
  });
  listen((list) => {
    Reflect.set(list, "onchange", hear("onchange"));
  });
  await collect();
  session.app?.prefer({ dark: true });
  await changeDocument();
  expect(heard).toEqual(["addEventListener", "addListener", "onchange"]);
});

it("lets a media query list go once nothing listens to it", async () => {
  const lists = [
    listen(ignore),
    listen((list) => {
      list.addEventListener("click", ignore);
    }),
    listen((list) => {
      list.addEventListener("change", ignore);
      list.removeEventListener("change", ignore);
    }),
    listen((list) => {
      call(list, "addListener", ignore);
      call(list, "removeListener", ignore);
    }),
    listen((list) => {
      Reflect.set(list, "onchange", ignore);
      Reflect.set(list, "onchange", null);
    }),
    listen((list) => {
      list.addEventListener("change", ignore, { once: true });
      list.dispatchEvent(new Event("change"));
    }),
  ];
  const kept = listen((list) => {
    list.addEventListener("change", ignore);
    Reflect.set(list, "onchange", ignore);
    Reflect.set(list, "onchange", null);
  });
  await collect();
  expect(lists.filter((list) => list.deref() != null)).toEqual([]);
  expect(kept.deref()).toBeDefined();
});

it("lets a removed frame's media query lists go", async () => {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  const view = frame.contentWindow;
  if (view == null) throw new Error("no frame window");
  const list = listen((found) => {
    found.addEventListener("change", ignore);
  }, view);
  await collect();
  expect(list.deref()).toBeDefined();
  frame.remove();
  await collect();
  expect(view.closed).toBe(true);
  expect(list.deref()).toBeUndefined();
});

it("lets a closed page's lists and permission statuses go", async () => {
  const list = listen((found) => {
    found.addEventListener("change", ignore);
  });
  const status = await watch((found) => {
    found.addEventListener("change", ignore);
  });
  await session.app?.destroy();
  session.app = launch(Counter);
  await collect();
  expect(list.deref()).toBeUndefined();
  expect(status.deref()).toBeUndefined();
});

it("keeps a permission status while something listens to it", async () => {
  const heard: Array<string> = [];
  await watch((status) => {
    status.addEventListener("change", () => {
      heard.push(status.state);
    });
  });
  const removed = await watch((status) => {
    status.addEventListener("change", ignore);
    status.removeEventListener("change", ignore);
  });
  await collect();
  expect(removed.deref()).toBeUndefined();
  session.app?.permissions.set("geolocation", "denied");
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(heard).toEqual(["denied"]);
});
