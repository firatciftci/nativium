import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { chromium } from "playwright-core";
import { afterAll, expect, inject, it, vi } from "vitest";
import { nativeHost } from "#connection";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";
import { installLoadFrame } from "./fixtures/frame-load.ts";

const CSP = "content-security-policy";
const reports: Array<string> = [];

const CALLBACK = `<!doctype html><script>
  let read = "none";
  try { if (opener != null) read = String(opener.document.URL); } catch (error) { read = error.name; }
  fetch(new URL("/report?data=" + encodeURIComponent(self.origin + " " + read), location.href), { mode: "no-cors" });
</script>`;
const OPENER = `<!doctype html><script>open(new URL(location).searchParams.get("to"))</script>`;

const APP_SCRIPT = `globalThis.sendOnApp = (frame, url) => { frame.contentWindow.location.href = url; }`;

const servers = [0, 1].map(() =>
  createServer((request, response) => {
    const { pathname, searchParams } = new URL(
      request.url ?? "/",
      "http://host",
    );
    if (pathname === "/fail") {
      request.socket.destroy();
      return;
    }
    if (pathname === "/report") reports.push(searchParams.get("data") ?? "");
    const target = searchParams.get("redirect_uri");
    if (pathname === "/authorize" && target != null) {
      response.writeHead(302, { location: target }).end();
      return;
    }
    const policy =
      pathname === "/sandboxed"
        ? "sandbox allow-scripts"
        : searchParams.get("policy");
    if (policy != null) response.setHeader(CSP, policy);
    response.setHeader("content-type", "text/html");
    const meta = searchParams.get("meta");
    const bodies: Record<string, string> = {
      "/callback": CALLBACK,
      "/opener": OPENER,
      "/app.js": APP_SCRIPT,
    };
    response.end(
      bodies[pathname] ??
        `<!doctype html><head>${meta == null ? "" : `<meta http-equiv="Content-Security-Policy" content="${meta}">`}</head><body><p>${pathname}</p></body>`,
    );
  }),
);
for (const server of servers)
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
const [origin = "", other = ""] = servers.map(
  (server) => `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
);
const browser = await chromium.connect(inject("chromium"));
installLoadFrame();

afterAll(async () => {
  await browser.close();
  for (const server of servers) {
    server.closeAllConnections();
    server.close();
  }
});

type Compared<T> = { expected: T; found: T };

async function compare<T, Given>(
  policy: string | null,
  run: (given: Given) => Promise<T>,
  given: Given,
): Promise<Compared<T>> {
  const url = `${origin}/app${policy == null ? "" : `?policy=${encodeURIComponent(policy)}`}`;
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(url);
  await page.evaluate(installLoadFrame);
  const expected = (await page.evaluate(
    run as (given: unknown) => Promise<T>,
    given,
  )) as T;
  await context.close();
  const app = launch(Counter, {
    url,
    ...(policy != null && { contentSecurityPolicy: policy }),
  });
  const errors = vi.spyOn(console, "error").mockReturnValue();
  const warnings = vi.spyOn(console, "warn").mockReturnValue();
  try {
    return { expected, found: await run(given) };
  } finally {
    errors.mockRestore();
    warnings.mockRestore();
    await app.destroy();
  }
}

async function openWindows(
  openers: Record<string, string | null>,
): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  const shows = async (opened: Window, start: string): Promise<void> =>
    until(
      () =>
        opened.document.URL.startsWith(start) &&
        opened.document.readyState === "complete",
    );
  const ran: Array<string> = [];
  Object.assign(globalThis, { ran });
  const fill = (opened: Window): void => {
    for (const nonce of ["", "app", "page"]) {
      const script = opened.document.createElement("script");
      script.nonce = nonce;
      script.textContent = `opener.top.ran.push("${nonce}")`;
      opened.document.body.append(script);
    }
  };
  const markup = ["", "app", "page"]
    .map(
      (nonce) =>
        `<script nonce="${nonce}">opener.top.ran.push("${nonce}")</script>`,
    )
    .join("");
  const ways: Record<string, (opened: Window) => Promise<void>> = {
    blank: async (opened) => {
      fill(opened);
    },
    blob: async (opened) => {
      const url = URL.createObjectURL(
        new Blob([`<!doctype html><body>${markup}</body>`], {
          type: "text/html",
        }),
      );
      const script = document.createElement("script");
      script.nonce = "app";
      script.textContent = `setTimeout(() => { opened.location.href = ${JSON.stringify(url)}; }, 0)`;
      Object.assign(globalThis, { opened });
      document.body.append(script);
      await shows(opened, "blob:");
    },
    page: async (opened) => {
      const url = `${location.origin}/plain`;
      opened.location.href = url;
      await shows(opened, url);
      fill(opened);
    },
  };
  for (const [name, src] of Object.entries(openers)) {
    const frame = document.createElement("iframe");
    if (src != null) {
      frame.src = src;
      await loadFrame(frame, () => {
        document.body.append(frame);
      });
    }
    for (const [way, use] of Object.entries(ways)) {
      ran.length = 0;
      const opened = (frame.contentWindow ?? globalThis).open("about:blank");
      if (opened == null) continue;
      await use(opened);
      out[`${name}, ${way}`] = [opened.document.URL.slice(0, 5), ...ran];
      opened.close();
    }
    frame.remove();
  }
  return out;
}

it.each([
  "script-src 'nonce-app'",
  "script-src 'nonce-app' 'nonce-page'",
  null,
])(
  "gives a window the policies of the page that opened it or sent it on, as Chromium does: %s",
  async (policy) => {
    const page = encodeURIComponent("script-src 'nonce-page'");
    const { expected, found } = await compare(policy, openWindows, {
      app: null,
      "plain frame": "/plain",
      "meta frame": `/plain?meta=${page}`,
      "header frame": `/plain?policy=${page}`,
    });
    expect(Object.keys(expected)).toHaveLength(12);
    expect(found).toEqual(expected);
  },
);

it("shows the opener nothing of a window's page that failed or that its own header isolates, as Chromium does", async () => {
  const { expected, found } = await compare(
    null,
    async (urls: Array<string>) => {
      const out: Array<string> = [];
      for (const url of urls) {
        const opened = window.open("about:blank");
        if (opened == null) return [];
        opened.location.href = url;
        await until(
          () => {
            try {
              return (
                opened.document.URL !== "about:blank" &&
                opened.document.readyState === "complete"
              );
            } catch {
              return true;
            }
          },
          url.startsWith("data:") ? 300 : 5000,
        );
        for (const read of [
          (): string => opened.document.URL,
          (): string => opened.location.href,
          (): string => typeof opened.localStorage,
          (): string => String(opened.closed),
        ])
          try {
            out.push(read());
          } catch (error) {
            out.push((error as Error).name);
          }
        opened.close();
      }
      return out;
    },
    ["/plain", "/fail", "/sandboxed", "data:text/html,x"],
  );
  expect(expected).toContain("SecurityError");
  expect(found).toEqual(expected);
});

const FLAGS: Array<[string | null, boolean]> = [
  [null, true],
  ["allow-scripts allow-popups", false],
  ["allow-scripts allow-popups allow-same-origin", true],
  ["allow-scripts allow-popups allow-popups-to-escape-sandbox", true],
];

it.each(FLAGS)(
  "never gives a sign-in window from another origin's frame the app's window, and the app's origin only without an opaque sandbox: %s",
  async (sandbox, isShown) => {
    const signIn = `${other}/authorize?client_id=app&redirect_uri=${encodeURIComponent(`${origin}/callback`)}`;
    const add = async ([source, flags]: [
      string,
      string | null,
    ]): Promise<void> => {
      const frame = document.createElement("iframe");
      if (flags != null) frame.setAttribute("sandbox", flags);
      frame.src = source;
      await loadFrame(frame, () => {
        document.body.append(frame);
      });
    };
    const page = await browser.newPage();
    await page.goto(`${origin}/app`);
    await page.evaluate(installLoadFrame);
    reports.length = 0;
    await page.evaluate(add, [
      `${other}/opener?to=${encodeURIComponent(signIn)}`,
      sandbox,
    ] as [string, string | null]);
    await vi.waitFor(() => {
      expect(reports).toHaveLength(1);
    }, 5000);
    const expected = [...reports];
    await page.context().close();
    expect(expected).toEqual([
      isShown ? `${origin} SecurityError` : "null SecurityError",
    ]);
    const app = launch(Counter, { url: `${origin}/app` });
    const warnings = vi.spyOn(console, "warn").mockReturnValue();
    const outside: Array<string> = [];
    const host = nativeHost();
    if (host != null)
      host.openURL = (url) => {
        outside.push(url);
      };
    try {
      reports.length = 0;
      await add([`${other}/opener`, sandbox]);
      const frame = document.querySelector("iframe");
      if (frame == null) throw new Error("the frame is gone");
      app.natives.frame(frame).open(signIn);
      await until(() => reports.length + outside.length > 0);
      expect(reports).toEqual(isShown ? expected : []);
      expect(app.auth.sessions).toHaveLength(isShown ? 1 : 0);
      expect(outside).toEqual(isShown ? [] : [signIn]);
    } finally {
      warnings.mockRestore();
      await app.destroy();
    }
  },
);

async function reach([other, signIn]: [string, string]): Promise<
  Array<unknown>
> {
  const add = async (
    attributes: Record<string, string>,
  ): Promise<HTMLIFrameElement> => {
    const frame = document.createElement("iframe");
    for (const [name, value] of Object.entries(attributes))
      frame.setAttribute(name, value);
    await loadFrame(frame, () => {
      document.body.append(frame);
    });
    return frame;
  };
  const sibling = await add({ src: `${other}/plain` });
  const sandbox = async (flags: string): Promise<HTMLIFrameElement> =>
    add({ srcdoc: "x", sandbox: `allow-scripts allow-same-origin${flags}` });
  const sandboxed = [
    await sandbox(""),
    await sandbox(" allow-popups"),
    await sandbox(" allow-popups allow-popups-to-escape-sandbox"),
  ];
  const plain = await add({ srcdoc: "x" });
  const pending = window.open(signIn);
  await until(() => {
    try {
      return pending?.document == null;
    } catch {
      return true;
    }
  });
  const results: Array<unknown> = [];
  const targets = [sibling.contentWindow, pending];
  Object.assign(globalThis, { results, targets, address: `${other}/plain?2` });
  const run = ({ contentDocument }: HTMLIFrameElement): void => {
    const script = contentDocument?.createElement("script");
    if (script == null) return;
    script.textContent = `const [sibling, opened] = parent.targets;
      for (const run of [
        () => { sibling.location = parent.address; },
        () => { sibling.location.replace(parent.address); },
        () => { sibling.location.href = parent.address; },
        () => { opened.location.href = parent.address; },
      ])
        try { run(); parent.results.push("allowed"); } catch (error) { parent.results.push([error.name, error.message]); }`;
    contentDocument?.body.append(script);
  };
  for (const frame of sandboxed) run(frame);
  await loadFrame(sibling, () => {
    run(plain);
  });
  pending?.close();
  return results;
}

it("stops a sandboxed frame from sending on a sibling, and a window it didn't open unless its own windows escape the sandbox, as Chromium does", async () => {
  const signIn = `${other}/plain?client_id=app&redirect_uri=${encodeURIComponent(`${origin}/callback`)}`;
  const { expected, found } = await compare(null, reach, [other, signIn] as [
    string,
    string,
  ]);
  expect(
    expected.map((result) => result === "allowed").lastIndexOf(false),
  ).toBe(10);
  expect(expected.indexOf("allowed")).toBe(11);
  expect(expected).toHaveLength(16);
  expect(found).toEqual(expected);
});

async function sendOn(urls: Array<string>): Promise<Array<unknown>> {
  const out: Array<unknown> = [];
  const violations: Array<string> = [];
  const listen = (event: SecurityPolicyViolationEvent): void => {
    violations.push(event.blockedURI);
  };
  document.addEventListener("securitypolicyviolation", listen);
  const [first = "", ...rest] = urls;
  for (const url of rest) {
    const frame = document.createElement("iframe");
    frame.src = first;
    await loadFrame(frame, () => {
      document.body.append(frame);
    });
    let loads = 0;
    frame.addEventListener("load", () => {
      loads += 1;
    });
    violations.length = 0;
    await loadFrame(frame, () => {
      if (frame.contentWindow != null) frame.contentWindow.location.href = url;
    });
    frame.title = "named";
    await until(() => false, 100);
    out.push([
      frame.contentDocument?.querySelector("p")?.textContent ?? null,
      loads,
      [...violations],
    ]);
    frame.remove();
  }
  document.removeEventListener("securitypolicyviolation", listen);
  return out;
}

it("checks where an isolated frame is sent, and gives it back to the app on the app's own page, as Chromium does", async () => {
  const { expected, found } = await compare(
    `frame-src 'self' ${other}/plain`,
    sendOn,
    [
      `${other}/plain`,
      `${other}/plain?2`,
      `${other}/refused`,
      `${origin}/inner`,
      "data:text/html,x",
    ],
  );
  expect(expected).toEqual([
    [null, 1, []],
    [null, 1, [other]],
    ["/inner", 1, []],
    [null, 1, [""]],
  ]);
  expect(found).toEqual(expected);
});

async function addPolicyLater([first, second, third]: [
  string,
  string,
  string,
]): Promise<Array<unknown>> {
  const out: Array<unknown> = [];
  const violations: Array<string> = [];
  document.addEventListener("securitypolicyviolation", (event) => {
    violations.push(event.blockedURI);
  });
  const frame = document.createElement("iframe");
  frame.src = first;
  await loadFrame(frame, () => {
    document.body.append(frame);
  });
  const add = (policy: string): void => {
    const meta = document.createElement("meta");
    meta.httpEquiv = "Content-Security-Policy";
    meta.content = policy;
    document.head.append(meta);
  };
  const go = async (url: string): Promise<void> => {
    violations.length = 0;
    await loadFrame(frame, () => {
      if (frame.contentWindow != null) frame.contentWindow.location.href = url;
    });
    out.push([...violations]);
  };
  await go(second);
  add(`frame-src ${second}`);
  await go(third);
  await go(second);
  return out;
}

it("holds an isolated frame to a policy added after it loaded, as Chromium does", async () => {
  const { expected, found } = await compare(null, addPolicyLater, [
    `${other}/plain`,
    `${other}/second`,
    `${other}/third`,
  ] as [string, string, string]);
  expect(expected).toEqual([[], [other], []]);
  expect(found).toEqual(expected);
  const app = launch(Counter, { url: `${origin}/app` });
  try {
    const frame = document.createElement("iframe");
    frame.src = `${other}/plain`;
    await loadFrame(frame, () => {
      document.body.append(frame);
    });
    const stub = app.natives.frame(frame);
    expect(stub.policies).toEqual([]);
    const meta = document.createElement("meta");
    meta.httpEquiv = "Content-Security-Policy";
    meta.content = `frame-src ${other}/plain`;
    document.head.append(meta);
    await vi.waitFor(() => {
      expect(stub.policies).toEqual([`frame-src ${other}/plain`]);
    }, 5000);
  } finally {
    await app.destroy();
  }
});

async function sendThroughApp(address: string): Promise<Array<unknown>> {
  const view = document.createElement("iframe");
  view.src = address;
  await loadFrame(view, () => {
    document.body.append(view);
  });
  const results: Array<string> = [];
  Object.assign(globalThis, { results, view });
  const own = document.createElement("script");
  own.textContent = `function sendView(url) { view.contentWindow.location.href = url; }
    async function sendViewLater(url) { sendView(await Promise.resolve(url)); }`;
  document.body.append(own);
  const out: Array<unknown> = [];
  for (const name of ["sendView", "sendViewLater"]) {
    let loads = 0;
    const count = (): void => {
      loads += 1;
    };
    view.addEventListener("load", count);
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts allow-same-origin");
    frame.srcdoc = `<script>
      const finish = (result) => { top.results.push(result); };
      try { Promise.resolve(top.${name}(${JSON.stringify(address)})).then(() => finish("sent"), (error) => finish(error.name)); }
      catch (error) { finish(error.name); }
    </script>`;
    document.body.append(frame);
    await until(() => results.length > 0 && loads > 0);
    out.push([name, results.splice(0), loads]);
    view.removeEventListener("load", count);
    frame.remove();
  }
  return out;
}

it("lets the app's own function send the app's isolated frame on when a sandboxed page calls it, as Chromium does", async () => {
  const { expected, found } = await compare(
    null,
    sendThroughApp,
    `${other}/plain`,
  );
  expect(expected).toEqual([
    ["sendView", ["sent"], 1],
    ["sendViewLater", ["sent"], 1],
  ]);
  expect(found).toEqual(expected);
});

async function openByDocument(): Promise<Array<unknown>> {
  const out: Array<unknown> = [];
  for (const flags of ["", " allow-popups"]) {
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", `allow-scripts allow-same-origin${flags}`);
    frame.srcdoc = `<script>
      const opened = document.open("about:blank", "", "width=100");
      let isOutside = false;
      try { if (opened != null) opened.opener.top.location.hash = "outside"; }
      catch { isOutside = true; }
      top.result = [opened == null, opened?.opener === self, isOutside];
      opened?.close();
    </script>`;
    await loadFrame(frame, () => {
      document.body.append(frame);
    });
    out.push(Reflect.get(globalThis, "result"));
    frame.remove();
  }
  return out;
}

it("opens a window through document.open() as the page whose document it is, as Chromium does", async () => {
  const { expected, found } = await compare(null, openByDocument, null);
  expect(expected).toEqual([
    [true, false, false],
    [false, true, true],
  ]);
  expect(found).toEqual(expected);
});

async function keepWindow([own, isolated]: [string, string]): Promise<
  Array<unknown>
> {
  const out: Array<unknown> = [];
  for (const urls of [
    [isolated, own, isolated],
    [own, isolated, own],
  ]) {
    const [first = "", ...rest] = urls;
    const frame = document.createElement("iframe");
    frame.src = first;
    await loadFrame(frame, () => {
      document.body.append(frame);
    });
    const saved = frame.contentWindow;
    for (const url of rest) {
      await loadFrame(frame, () => {
        if (saved != null) saved.location.href = url;
      });
      let read = "";
      try {
        read = new URL(saved?.document.URL ?? "").pathname;
      } catch (error) {
        read = (error as Error).name;
      }
      out.push([saved === frame.contentWindow, read]);
    }
    frame.remove();
  }
  return out;
}

it("keeps one window for a frame that goes from the app's pages to others and back, as Chromium does", async () => {
  const { expected, found } = await compare(null, keepWindow, [
    `${origin}/inner`,
    `${other}/plain`,
  ] as [string, string]);
  expect(expected).toEqual([
    [true, "/inner"],
    [true, "SecurityError"],
    [true, "SecurityError"],
    [true, "/inner"],
  ]);
  expect(found).toEqual(expected);
});

async function keepLocation([own, isolated]: [string, string]): Promise<
  Array<unknown>
> {
  const out: Array<unknown> = [];
  const frame = document.createElement("iframe");
  frame.src = own;
  await loadFrame(frame, () => {
    document.body.append(frame);
  });
  const saved = frame.contentWindow;
  const kept = saved?.location;
  if (saved == null || kept == null) return out;
  let loads = 0;
  frame.addEventListener("load", () => {
    loads += 1;
  });
  const location = Object.getOwnPropertyDescriptor(globalThis, "location");
  const check = async (): Promise<void> => {
    let shown = "";
    try {
      shown = new URL(String(location?.get?.call(saved))).pathname;
    } catch (error) {
      shown = (error as Error).name;
    }
    await until(() => false, 50);
    loads = 0;
    for (const act of [
      () => {
        kept.href = `${own}?href`;
      },
      () => {
        kept.replace(`${own}?replace`);
      },
      () => {
        kept.reload();
      },
    ])
      try {
        act();
      } catch (error) {
        out.push((error as Error).name);
      }
    await until(() => false, 200);
    out.push([shown, frame.contentDocument == null, loads]);
  };
  for (const url of [isolated, own]) {
    await loadFrame(frame, () => {
      saved.location.href = url;
    });
    await check();
  }
  return out;
}

it("ignores the location that a page left behind, and doesn't show it through the window, as Chromium does", async () => {
  const { expected, found } = await compare(null, keepLocation, [
    `${origin}/inner`,
    `${other}/plain`,
  ] as [string, string]);
  expect(expected).toEqual([
    ["SecurityError", true, 0],
    ["/inner", false, 0],
  ]);
  expect(found).toEqual(expected);
});

async function sendOnInDoubt([address, script]: [string, string]): Promise<
  Array<unknown>
> {
  const view = document.createElement("iframe");
  view.id = "view";
  view.src = address;
  await loadFrame(view, () => {
    document.body.append(view);
  });
  const added = document.createElement("script");
  added.src = script;
  await new Promise((resolve) => {
    added.addEventListener("load", resolve);
    document.body.append(added);
  });
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts allow-same-origin");
  frame.srcdoc = "<body></body>";
  await loadFrame(frame, () => {
    document.body.append(frame);
  });
  let loads = 0;
  view.addEventListener("load", () => {
    loads += 1;
  });
  Object.assign(globalThis, { result: "none" });
  const inner = frame.contentDocument?.createElement("script");
  if (inner == null) return [];
  inner.textContent = `try { top.sendOnApp(top.document.querySelector("#view"), ${JSON.stringify(address)}); top.result = "sent"; }
    catch (error) { top.result = error.name; }`;
  frame.contentDocument?.body.append(inner);
  await until(() => loads > 0, 1000);
  return [Reflect.get(globalThis, "result") as unknown, loads];
}

it("lets the app's own script send the app's isolated frame on for a sandboxed page, also when it can't tell who else is calling, as Chromium does", async () => {
  const { expected, found } = await compare(null, sendOnInDoubt, [
    `${other}/plain`,
    `${origin}/app.js`,
  ] as [string, string]);
  expect(expected).toEqual(["sent", 1]);
  expect(found).toEqual(expected);
});

const SENT_POLICY = "script-src 'nonce-page'";
const DATA_PAGE =
  "data:text/html,<script>parent.postMessage('ran','*')</script>";

async function sendData([address, sender, data]: [
  string,
  string,
  string,
]): Promise<Array<Array<unknown>>> {
  const view = document.createElement("iframe");
  view.id = "view";
  view.src = address;
  await loadFrame(view, () => {
    document.body.append(view);
  });
  const heard: Array<unknown> = [];
  addEventListener("message", (event) => {
    heard.push(event.data);
  });
  const out: Array<Array<unknown>> = [];
  await loadFrame(view, () => {
    if (view.contentWindow != null) view.contentWindow.location.href = data;
  });
  out.push(heard.splice(0));
  const page = document.createElement("iframe");
  page.src = sender;
  await loadFrame(page, () => {
    document.body.append(page);
  });
  await loadFrame(view, () => {
    const script = page.contentDocument?.createElement("script");
    if (script == null) return;
    script.nonce = "page";
    script.textContent = `parent.document.querySelector("#view").contentWindow.location.href = ${JSON.stringify(data)}`;
    page.contentDocument?.body.append(script);
  });
  out.push(heard.splice(0));
  return out;
}

it("gives a data: page in an isolated frame the policies of the page that sent it there, as Chromium does", async () => {
  const given: [string, string, string] = [
    `${other}/plain`,
    `${origin}/inner?policy=${encodeURIComponent(SENT_POLICY)}`,
    DATA_PAGE,
  ];
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`${origin}/app`);
  await page.evaluate(installLoadFrame);
  expect(await page.evaluate(sendData, given)).toEqual([["ran"], []]);
  await context.close();
  const app = launch(Counter, { url: `${origin}/app` });
  try {
    await sendData(given);
    const view = document.querySelector<HTMLIFrameElement>("#view");
    if (view == null) throw new Error("no frame");
    expect(app.natives.frame(view).attributes.get("src")).toBe(DATA_PAGE);
    expect(app.natives.frame(view).policies).toEqual([SENT_POLICY]);
    view.src = `${other}/second`;
    await vi.waitFor(() => {
      expect(app.natives.frame(view).attributes.get("src")).toBe(view.src);
    });
    expect(app.natives.frame(view).policies).toEqual([]);
  } finally {
    await app.destroy();
  }
});

it("gives an isolated frame its current policies, sandbox, and address when its web process ends and it starts again", async () => {
  const app = launch(Counter, { url: `${origin}/app` });
  try {
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts allow-forms");
    frame.src = `${other}/plain`;
    await loadFrame(frame, () => {
      document.body.append(frame);
    });
    const meta = document.createElement("meta");
    meta.httpEquiv = "Content-Security-Policy";
    meta.content = `frame-src ${other}/second`;
    document.head.append(meta);
    frame.setAttribute("sandbox", "allow-scripts");
    await loadFrame(frame, () => {
      frame.src = `${other}/second`;
    });
    const ended = app.natives.frame(frame);
    const send = Reflect.get(ended, "send") as (
      type: string,
      detail: null,
    ) => void;
    await loadFrame(frame, () => {
      send("ended", null);
    });
    const started = app.natives.frame(frame);
    expect(started).not.toBe(ended);
    expect(started.policies).toEqual([`frame-src ${other}/second`]);
    expect(started.attributes.get("sandbox")).toBe("allow-scripts");
    expect(started.attributes.get("src")).toBe(`${other}/second`);
  } finally {
    await app.destroy();
  }
});
