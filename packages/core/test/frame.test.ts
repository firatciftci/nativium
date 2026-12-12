import { expect, it, vi } from "vitest";
import { decode, encode } from "#dom/frame-wire";
import { installWindow } from "#dom/window";
import { dom, internals, nodeIdOf } from "#headless-internals";
import { html, nativeHost } from "#renderer";
import { render } from "@sveltenative/core/headless";
import Frames from "./fixtures/frame/Frames.svelte";

type App = ReturnType<typeof render>;
type FrameWindow = {
  postMessage: (
    message: unknown,
    options?: unknown,
    transfer?: unknown,
  ) => void;
  closed: boolean;
  parent: unknown;
  document: unknown;
};

function setup(): { app: App; remote: HTMLElement } {
  const app = render(Frames);
  const host = nativeHost();
  if (host == null) throw new Error("the headless host is not connected");
  host.url = "http://app.test/page";
  installWindow();
  return {
    app,
    remote: app.find((element) => element.classList.contains("remote")),
  };
}

function windowOf(element: HTMLElement): FrameWindow {
  return Reflect.get(element, "contentWindow") as FrameWindow;
}

async function tick(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

it("sizes an iframe like Chromium and reflects its attributes", async () => {
  const { app, remote } = setup();
  expect(app.rect(remote)).toMatchObject({ width: 304, height: 154 });
  expect(app.style(remote, "border-top-style")).toBe("inset");
  expect(Reflect.get(remote, "contentDocument")).toBeNull();
  expect(Reflect.get(remote, "referrerPolicy")).toBe("no-referrer");
  expect(Reflect.get(remote, "allow")).toBe("fullscreen");
  const sandbox = Reflect.get(remote, "sandbox") as DOMTokenList;
  expect(sandbox.contains("allow-scripts")).toBe(true);
  expect(Reflect.get(remote, "sandbox")).toBe(sandbox);
  expect(Reflect.get(app.byTag("p"), "contentWindow")).toBeUndefined();
  const detached = document.createElement("iframe");
  expect(Reflect.get(detached, "contentWindow")).toBeNull();
  await app.destroy();
});

it("loads the frame's attributes into a web view and fires load", async () => {
  const { app, remote } = setup();
  const frame = app.natives.frame(remote);
  expect(Object.fromEntries(frame.attributes)).toEqual({
    src: "https://frames.example/widget?id=1",
    sandbox: "allow-scripts allow-same-origin",
    allow: "fullscreen",
    referrerpolicy: "no-referrer",
    title: "Widget",
  });
  expect(
    app.text(app.find((element) => element.classList.contains("loads"))),
  ).toBe("0");
  await tick();
  expect(
    app.text(app.find((element) => element.classList.contains("loads"))),
  ).toBe("1");
  app.tap(app.byText("next"));
  expect(frame.attributes.get("src")).toBe(
    "https://frames.example/widget?id=2",
  );
  await tick();
  expect(frame.loads).toBe(2);
  await app.destroy();
});

it("posts messages to the frame with a target origin check", async () => {
  const { app, remote } = setup();
  const frame = app.natives.frame(remote);
  const target = windowOf(remote);
  target.postMessage("early", "*");
  await tick();
  const data = new Map<string, unknown>([["at", new Date(5)]]);
  target.postMessage(
    { data, list: [1, undefined, -0], bytes: new Uint8Array([1, 2]) },
    "https://frames.example",
  );
  target.postMessage("elsewhere", "https://other.example");
  target.postMessage("options", { targetOrigin: "*" });
  expect(frame.messages).toEqual([
    { data: "early", targetOrigin: "*" },
    {
      data: { data, list: [1, undefined, -0], bytes: new Uint8Array([1, 2]) },
      targetOrigin: "https://frames.example",
    },
    { data: "options", targetOrigin: "*" },
  ]);
  expect(() => {
    target.postMessage("bad", "frames.example");
  }).toThrow(
    "Failed to execute 'postMessage' on 'Window': Invalid target origin 'frames.example' in a call to 'postMessage'.",
  );
  expect(() => {
    target.postMessage(() => {}, "*");
  }).toThrow(expect.objectContaining({ name: "DataCloneError" }));
  await app.destroy();
});

it("delivers the frame's messages to the page with origin and source", async () => {
  const { app, remote } = setup();
  const frame = app.natives.frame(remote);
  await tick();
  const received: Array<MessageEvent<unknown>> = [];
  const listener = (event: MessageEvent<unknown>): void => {
    received.push(event);
    event.source?.postMessage({ echo: event.data }, { targetOrigin: "*" });
  };
  addEventListener("message", listener);
  frame.reply({ token: "XXXX.DUMMY.TOKEN.XXXX", event: "complete" });
  removeEventListener("message", listener);
  expect(received).toHaveLength(1);
  const [event] = received;
  expect(event?.data).toEqual({
    token: "XXXX.DUMMY.TOKEN.XXXX",
    event: "complete",
  });
  expect(event?.origin).toBe("https://frames.example");
  expect(event?.source).toBe(windowOf(remote));
  expect(event?.isTrusted).toBe(true);
  expect(frame.messages.at(-1)?.data).toEqual({
    echo: { token: "XXXX.DUMMY.TOKEN.XXXX", event: "complete" },
  });
  await app.destroy();
});

it("reports a message listener that throws as an uncaught error", async () => {
  const { app, remote } = setup();
  const frame = app.natives.frame(remote);
  await tick();
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  const failure = new Error("boom");
  const fail = (): void => {
    throw failure;
  };
  const errors: Array<ErrorEvent> = [];
  const listener = (event: ErrorEvent): void => {
    errors.push(event);
  };
  addEventListener("message", fail);
  addEventListener("error", listener);
  frame.reply("hi");
  expect(errors).toHaveLength(1);
  expect(errors[0]?.error).toBe(failure);
  expect(errors[0]?.message).toBe("Uncaught Error: boom");
  expect(logged).toHaveBeenCalledWith("Uncaught", failure);
  logged.mockClear();
  const shouldCancel = vi.fn((): boolean => true);
  Reflect.set(globalThis, "onerror", shouldCancel);
  frame.reply("again");
  Reflect.set(globalThis, "onerror", null);
  removeEventListener("message", fail);
  removeEventListener("error", listener);
  expect(shouldCancel).toHaveBeenCalledWith(
    "Uncaught Error: boom",
    expect.any(String),
    expect.any(Number),
    expect.any(Number),
    failure,
  );
  expect(logged).not.toHaveBeenCalled();
  logged.mockRestore();
  await app.destroy();
});

it("renders srcdoc frames itself and loads same-origin src frames from the app's files", async () => {
  const { app, remote } = setup();
  const local = app.find((element) => element.classList.contains("local"));
  expect(() => app.natives.frame(local)).toThrow();
  await tick();
  const content = Reflect.get(local, "contentDocument") as Document;
  expect(content.URL).toBe("about:srcdoc");
  expect(content.body.getHTML()).toBe("<p>hi</p>");
  const before = app.natives.frame(remote);
  expect(before.isLocal).toBe(false);
  remote.setAttribute("src", "/widget.html");
  app.settle();
  const after = app.natives.frame(remote);
  expect(after).not.toBe(before);
  expect(after.isLocal).toBe(true);
  expect(after.attributes.get("src")).toBe("http://app.test/widget.html");
  await app.destroy();
});

it("keeps a cross-origin frame's window opaque", async () => {
  const { app, remote } = setup();
  const target = windowOf(remote);
  expect(target.parent).toBe(globalThis);
  expect(Reflect.get(target, "then")).toBeUndefined();
  expect(() => target.document).toThrow(
    expect.objectContaining({ name: "SecurityError" }),
  );
  await app.destroy();
});

it("routes new windows and top navigations through the app's link handling", async () => {
  const { app, remote } = setup();
  const frame = app.natives.frame(remote);
  const open = vi.spyOn(globalThis, "open").mockReturnValue(null);
  frame.open("https://frames.example/help");
  expect(open).toHaveBeenCalledWith("https://frames.example/help");
  open.mockRestore();
  await app.destroy();
});

it("tears the web view down with the element and loads lazy frames near the viewport", async () => {
  const { app, remote } = setup();
  const target = windowOf(remote);
  const lazy = app.find((element) => element.classList.contains("lazy"));
  expect(() => app.natives.frame(lazy)).toThrow();
  app.scroll(dom(html), 0, 6000);
  await tick();
  expect(app.natives.frame(lazy).attributes.get("src")).toBe(
    "https://frames.example/lazy",
  );
  app.tap(app.byText("hide"));
  expect(target.closed).toBe(true);
  expect(() => app.natives.frame(remote)).toThrow();
  await app.destroy();
});

it("round-trips structured data through the frame wire format", () => {
  const shared = { name: "shared" };
  const cyclic: Record<string, unknown> = { shared, again: shared };
  cyclic.self = cyclic;
  const value = decode(
    encode([cyclic, NaN, 10n, /a+/giu, new Set([1]), new Float64Array([1.5])]),
  ) as Array<unknown>;
  const [first, nan, big, pattern, set, floats] = value;
  const copy = first as Record<string, unknown>;
  expect(copy.self).toBe(copy);
  expect(copy.again).toBe(copy.shared);
  expect(nan).toBeNaN();
  expect(big).toBe(10n);
  expect(pattern).toEqual(/a+/giu);
  expect(set).toEqual(new Set([1]));
  expect(floats).toEqual(new Float64Array([1.5]));
});

it("runs a classic script element with currentScript set", async () => {
  const app = render(Frames);
  installWindow();
  const script = document.createElement("script");
  const seen: Array<unknown> = [];
  Reflect.set(globalThis, "__seen", seen);
  script.setAttribute(
    "src",
    "data:text/javascript,__seen.push(document.currentScript.getAttribute('data-id'))",
  );
  script.dataset.id = "turnstile";
  const loaded = new Promise((resolve) => {
    script.addEventListener("load", resolve);
  });
  document.head.append(script);
  app.settle();
  await loaded;
  expect(seen).toEqual(["turnstile"]);
  expect(Reflect.get(document, "currentScript")).toBeNull();
  Reflect.deleteProperty(globalThis, "__seen");
  await app.destroy();
});

it("gives a frame with tall content a native scroller unless scrolling is no", () => {
  const app = render(Frames);
  try {
    const axes = (scrolling: string | null): number => {
      const frame = document.createElement("iframe");
      if (scrolling != null) frame.setAttribute("scrolling", scrolling);
      document.body.append(frame);
      const content = frame.contentDocument;
      if (content == null) throw new Error("the frame has no document");
      content.body.innerHTML = '<div style="height: 1000px"></div>';
      app.settle();
      return internals(app).core.scroll(nodeIdOf(frame))?.[0] ?? -1;
    };
    expect([axes(null), axes("no")]).toEqual([2, 0]);
  } finally {
    void app.destroy();
  }
});
