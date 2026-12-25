import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import type { Headless } from "@nativium/core/headless";
import { nativeHost } from "#renderer";
import { grantActivation, resetActivation } from "#web/events";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

const requests: Array<string> = [];
const servers = Array.from({ length: 2 }, () =>
  createServer((request, response) => {
    const { pathname, searchParams } = new URL(
      request.url ?? "/",
      "http://localhost",
    );
    let body = "";
    request.on("data", (chunk: Uint8Array) => {
      body += new TextDecoder().decode(chunk);
    });
    request.on("end", () => {
      requests.push(
        `${String(request.headers.host)} ${request.method} ${pathname} ${body}`,
      );
      const status = searchParams.get("status");
      const location = searchParams.get("to");
      if (status != null) response.statusCode = Number(status);
      if (location != null) response.setHeader("location", location);
      const type = searchParams.get("type") ?? "text/html";
      if (type !== "") response.setHeader("content-type", type);
      response.setHeader("access-control-allow-origin", "*");
      response.end(searchParams.get("body") ?? `<body>${pathname}</body>`);
    });
  }),
);
for (const server of servers)
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
const [own = "", other = ""] = servers.map(
  (server) => `127.0.0.1:${(server.address() as AddressInfo).port}`,
);

beforeEach(() => {
  requests.length = 0;
});

afterAll(async () => {
  for (const server of servers) {
    server.closeAllConnections();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
});

async function settle(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, 60);
  });
}

async function withFrame(
  attributes: Record<string, string>,
  run: (
    frame: HTMLIFrameElement,
    app: Headless,
    outside: Array<string>,
  ) => Promise<void> | void,
): Promise<void> {
  const app = launch(Counter, { url: `http://${own}/` });
  const outside: Array<string> = [];
  const host = nativeHost();
  if (host != null)
    host.openURL = (url) => {
      outside.push(url);
    };
  const frame = document.createElement("iframe");
  for (const [name, value] of Object.entries(attributes))
    frame.setAttribute(name, value);
  document.body.append(frame);
  await settle();
  try {
    await run(frame, app, outside);
  } finally {
    await app.destroy();
  }
}

function contentOf(frame: HTMLIFrameElement): Document {
  if (frame.contentDocument == null) throw new Error("the frame is isolated");
  return frame.contentDocument;
}

it("gives a frame without allow-same-origin to the web view, with its content and its sandbox", async () => {
  const errors = vi.spyOn(console, "error").mockReturnValue();
  await withFrame(
    { sandbox: "allow-scripts", srcdoc: "<p>hi</p>" },
    async (frame, app) => {
      const view = app.natives.frame(frame);
      expect(Object.fromEntries(view.attributes)).toEqual({
        sandbox: "allow-scripts",
        srcdoc: "<p>hi</p>",
      });
      const received: Array<string> = [];
      addEventListener(
        "message",
        ({ origin }) => {
          received.push(origin);
        },
        { once: true },
      );
      view.reply("hello");
      frame.contentWindow?.postMessage(1, `http://${own}`);
      frame.contentWindow?.postMessage(2, "*");
      await settle();
      expect(received).toEqual(["null"]);
      expect(view.messages.map(({ data }) => data)).toEqual([2]);
      frame.setAttribute("sandbox", "allow-scripts allow-same-origin");
      await settle();
      expect(app.natives.frame(frame)).toBe(view);
      expect(view.attributes.get("sandbox")).toBe(
        "allow-scripts allow-same-origin",
      );
      expect(frame.contentDocument).toBeNull();
    },
  );
  errors.mockRestore();
});

it("warns that a page of the app in an isolated frame loads from the network", async () => {
  const warn = vi.spyOn(console, "warn").mockReturnValue();
  for (const [attributes, count] of [
    [{ sandbox: "", src: "/page" }, 1],
    [{ sandbox: "", src: `http://${other}/page` }, 0],
    [{ sandbox: "", srcdoc: "x", src: "/page" }, 0],
    [{ sandbox: "" }, 0],
    [{ sandbox: "allow-same-origin", src: "/page" }, 0],
  ] as const)
    await withFrame(attributes, () => {
      expect(warn.mock.calls).toHaveLength(count);
      warn.mockClear();
    });
  warn.mockRestore();
});

it("keeps a parent's sandbox on a web view frame inside it", async () => {
  await withFrame(
    {
      sandbox: "allow-same-origin allow-forms",
      srcdoc: `<iframe src="http://${other}/a"></iframe><iframe sandbox="allow-scripts allow-forms" src="http://${other}/b"></iframe>`,
    },
    async (frame, app) => {
      await settle();
      const flags = [...contentOf(frame).querySelectorAll("iframe")].map(
        (inner) => app.natives.frame(inner).attributes.get("sandbox"),
      );
      expect(flags).toEqual(["allow-same-origin allow-forms", "allow-forms"]);
    },
  );
});

it("opens a sandboxed frame's window in the browser only after a tap, and never on the app's origin", async () => {
  const warn = vi.spyOn(console, "warn").mockReturnValue();
  const errors = vi.spyOn(console, "error").mockReturnValue();
  const FLAGS = "allow-scripts allow-same-origin";
  const open = async (
    flags: string,
    href: string,
    isUser: boolean,
  ): Promise<Array<string>> => {
    const opened: Array<string> = [];
    await withFrame(
      { sandbox: `${FLAGS} ${flags}`, srcdoc: "x" },
      async (frame, _, outside) => {
        if (isUser) grantActivation();
        const link = contentOf(frame).createElement("a");
        link.href = href;
        link.target = "_blank";
        contentOf(frame).body.append(link);
        link.click();
        await settle();
        opened.push(...outside);
      },
    );
    return opened;
  };
  const page = `http://${other}/page`;
  const mine = `http://${own}/page`;
  const ESCAPES = "allow-popups allow-popups-to-escape-sandbox";
  expect(await open("allow-popups", page, false)).toEqual([]);
  expect(warn).not.toHaveBeenCalled();
  expect(await open("allow-popups", page, true)).toEqual([page]);
  expect(await open("allow-popups", page, true)).toEqual([page]);
  expect(warn).toHaveBeenCalledTimes(1);
  expect(await open("allow-popups", mine, true)).toEqual([]);
  expect(await open("", page, true)).toEqual([]);
  expect(await open(ESCAPES, mine, true)).toEqual([mine]);
  expect(await open("allow-popups", "tel:1", false)).toEqual(["tel:1"]);
  expect(await open("", "tel:1", true)).toEqual([]);
  warn.mockRestore();
  errors.mockRestore();
});

it("applies the same rule to windows that a web view frame opens", async () => {
  const warn = vi.spyOn(console, "warn").mockReturnValue();
  const errors = vi.spyOn(console, "error").mockReturnValue();
  for (const [sandbox, url, isOpened] of [
    ["allow-popups", `http://${other}/`, true],
    ["allow-popups", `http://${own}/`, false],
    ["allow-scripts", `http://${other}/`, false],
    ["allow-scripts", "tel:1", false],
    ["allow-top-navigation-to-custom-protocols", "tel:1", true],
    ["allow-top-navigation-by-user-activation", "tel:1", false],
  ] as const)
    await withFrame({ sandbox, srcdoc: "x" }, (frame, app) => {
      const open = vi.spyOn(globalThis, "open").mockReturnValue(null);
      app.natives.frame(frame).open(url);
      expect(open.mock.calls).toEqual(isOpened ? [[url]] : []);
      open.mockRestore();
    });
  expect(
    warn.mock.calls.filter(([text]) => String(text).includes("was tapped")),
  ).toHaveLength(1);
  expect(
    errors.mock.calls.filter(([text]) => String(text).includes("tel:1")),
  ).toHaveLength(1);
  warn.mockRestore();
  errors.mockRestore();
});

it("sends a form in a frame once, and never to another origin without its data", async () => {
  const warn = vi.spyOn(console, "warn").mockReturnValue();
  const away = encodeURIComponent(`http://${other}/away`);
  const submit = async (action: string): Promise<[string | null, boolean]> => {
    const found: Array<[string | null, boolean]> = [];
    warn.mockClear();
    requests.length = 0;
    await withFrame(
      {
        srcdoc: `<form method=post action="${action}"><input name=a value=1></form>`,
      },
      async (frame, app) => {
        contentOf(frame).forms[0]?.submit();
        await settle();
        await settle();
        found.push([
          frame.contentDocument == null
            ? (app.natives.frame(frame).attributes.get("src") ?? "")
            : null,
          warn.mock.calls.length > 0,
        ]);
      },
    );
    return found[0] ?? [null, false];
  };
  const post = `${own} POST /post a=1`;
  expect(await submit(`/post?status=302&to=${away}`)).toEqual([
    `http://${other}/away`,
    false,
  ]);
  expect(requests).toEqual([post]);
  for (const status of [307, 308]) {
    expect(await submit(`/post?status=${status}&to=${away}`)).toEqual([
      null,
      true,
    ]);
    expect(requests).toEqual([post]);
  }
  expect(await submit(`http://${other}/direct`)).toEqual([null, true]);
  expect(requests).toEqual([]);
  expect(await submit("/post?status=307&to=/kept")).toEqual([null, false]);
  expect(requests.slice(0, 2)).toEqual([post, `${own} POST /kept a=1`]);
  warn.mockRestore();
});

it("blocks modals by the flags the frame's document was loaded with", async () => {
  const errors = vi.spyOn(console, "error").mockReturnValue();
  for (const [before, after, count] of [
    ["allow-same-origin", "allow-same-origin allow-modals", 2],
    ["allow-same-origin allow-modals", "allow-same-origin", 0],
  ] as const)
    await withFrame({ sandbox: before, srcdoc: "x" }, async (frame) => {
      frame.setAttribute("sandbox", after);
      await settle();
      errors.mockClear();
      frame.contentWindow?.confirm("x");
      frame.contentWindow?.print();
      const ignored = errors.mock.calls.filter(([message]) =>
        String(message).includes("'allow-modals' keyword is not set"),
      );
      expect(ignored).toHaveLength(count);
    });
  errors.mockRestore();
});

it("lets a frame navigate the page after a tap only with allow-top-navigation-by-user-activation", async () => {
  const errors = vi.spyOn(console, "error").mockReturnValue();
  for (const [flags, isTapped, hash] of [
    ["", true, ""],
    [" allow-top-navigation-by-user-activation", false, ""],
    [" allow-top-navigation-by-user-activation", true, "#moved"],
  ] as const)
    await withFrame(
      { sandbox: `allow-same-origin${flags}`, srcdoc: "x" },
      async (frame) => {
        if (isTapped) grantActivation();
        else resetActivation();
        frame.contentWindow?.open(`http://${own}/#moved`, "_top");
        await settle();
        expect(location.hash).toBe(hash);
      },
    );
  errors.mockRestore();
});

it("blocks a download from a sandboxed frame without allow-downloads", async () => {
  const errors = vi.spyOn(console, "error").mockReturnValue();
  for (const flags of ["", " allow-downloads"])
    await withFrame(
      {
        sandbox: `allow-same-origin${flags}`,
        srcdoc: "<a href='/file' download>x</a>",
      },
      async (frame) => {
        requests.length = 0;
        contentOf(frame).querySelector("a")?.click();
        await settle();
        expect(requests).toHaveLength(flags === "" ? 0 : 1);
      },
    );
  errors.mockRestore();
});

it("hands a redirect to another app's scheme to that app, and loads no other scheme", async () => {
  for (const [to, isOpened] of [
    ["mailto:a@b.c", true],
    ["javascript:parent.x=1", false],
    ["data:text/html,x", false],
    ["file:///x", false],
  ] as const)
    await withFrame({ srcdoc: "kept" }, async (frame, _, outside) => {
      const before = contentOf(frame);
      if (frame.contentWindow != null)
        frame.contentWindow.location.href = `http://${own}/start?status=302&to=${encodeURIComponent(to)}`;
      await settle();
      await settle();
      expect(outside).toEqual(isOpened ? [to] : []);
      expect(contentOf(frame) === before).toBe(isOpened);
      expect(contentOf(frame).body.textContent).toBe(isOpened ? "kept" : "");
    });
});

it("doesn't open a frame's link to a file: URL, and keeps its page", async () => {
  const errors = vi.spyOn(console, "error").mockReturnValue();
  await withFrame(
    { srcdoc: "<a href='file:///x'>kept</a>" },
    async (frame, _, outside) => {
      const before = contentOf(frame);
      before.querySelector("a")?.click();
      await settle();
      expect(outside).toEqual([]);
      expect(contentOf(frame)).toBe(before);
      expect(errors.mock.calls).toEqual([
        ["Not allowed to load local resource: file:///x"],
      ]);
    },
  );
  errors.mockRestore();
});

it("gives a sandboxed frame the page of a blob: URL, also after the URL is revoked", async () => {
  const warn = vi.spyOn(console, "warn").mockReturnValue();
  const open = async (
    type: string,
    text: string,
  ): Promise<Record<string, string>> => {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const found: Array<Record<string, string>> = [];
    await withFrame(
      { sandbox: "allow-scripts", src: url },
      async (frame, app) => {
        URL.revokeObjectURL(url);
        frame.setAttribute("sandbox", "allow-scripts allow-forms");
        await settle();
        const view = app.natives.frame(frame);
        expect(view.origin).toBe("null");
        expect(view.loads).toBe(1);
        found.push(Object.fromEntries(view.attributes));
      },
    );
    return found[0] ?? {};
  };
  const sandbox = "allow-scripts allow-forms";
  expect(await open("text/html", "<p>é</p>")).toEqual({
    sandbox,
    srcdoc: "<p>é</p>",
  });
  const plain = await open("text/plain", "<p>");
  expect(plain.srcdoc).toContain("&lt;p></pre>");
  expect(warn).not.toHaveBeenCalled();
  const image = await open("image/png", "x");
  expect(image.src).toMatch(/^blob:/u);
  expect(warn).toHaveBeenCalledTimes(1);
  expect(warn.mock.calls[0]?.[0]).toContain("from a blob: URL");
  warn.mockRestore();
});

it("never treats a data: frame as the page's own, whether or not the app has an origin", async () => {
  for (const url of [`http://${own}/`, "about:blank"]) {
    const app = launch(Counter, { url });
    const frame = document.createElement("iframe");
    frame.src = "data:text/html,x";
    document.body.append(frame);
    await settle();
    expect(frame.contentDocument).toBeNull();
    await app.destroy();
  }
});

it("leaves a frame blank, with a warning, when its page has a type that a frame can't show", async () => {
  const warn = vi.spyOn(console, "warn").mockReturnValue();
  for (const [type, body, isShown] of [
    ["text/csv", "a,b", false],
    ["text/xml", "<a>b</a>", false],
    ["application/zip", "b", false],
    ["", "a\0b", false],
    ["", "<?xml version='1.0'?><a>b</a>", false],
    ["*/*", "b", true],
    ["text/plain", "b", true],
  ] as const)
    await withFrame(
      {
        src: `/page?type=${encodeURIComponent(type)}&body=${encodeURIComponent(body)}`,
      },
      (frame) => {
        expect([
          contentOf(frame).body.textContent,
          warn.mock.calls.length,
        ]).toEqual(isShown ? ["b", 0] : ["", 1]);
        warn.mockClear();
      },
    );
  warn.mockRestore();
});
