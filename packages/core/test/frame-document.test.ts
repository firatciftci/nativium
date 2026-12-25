import { chromium } from "playwright-core";
import { afterAll, expect, inject, it } from "vitest";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

type Scenario = () => Promise<unknown>;

const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
await page.setContent("<!doctype html><html><body></body></html>");

afterAll(async () => {
  await browser.close();
});

async function compare(scenario: Scenario): Promise<void> {
  const expected = await page.evaluate(scenario);
  const app = launch(Counter);
  try {
    expect(await scenario()).toEqual(expected);
  } finally {
    await app.destroy();
  }
}

it("gives an inserted iframe an about:blank document and window", async () => {
  await compare(async () => {
    const root = document.body;
    const frame = document.createElement("iframe");
    const log: Array<string> = [];
    frame.addEventListener("load", () => {
      log.push(`load ${String(frame.contentDocument?.URL)}`);
    });
    const before = [frame.contentDocument, frame.contentWindow];
    root.append(frame);
    log.push("inserted");
    const content = frame.contentDocument;
    const view = frame.contentWindow;
    const result = {
      before,
      log,
      document: [
        content?.URL,
        content?.readyState,
        content?.documentElement.outerHTML,
        content?.compatMode,
        content?.contentType,
        content?.defaultView === view,
      ],
      window: [
        Object.is(view?.parent, globalThis),
        Object.is(view?.top, globalThis),
        view?.self === view,
        view?.frames === view,
        view?.frameElement === frame,
        view?.document === content,
        view?.location.href,
        view?.closed,
        view?.opener,
        view?.length,
      ],
    };
    frame.remove();
    return {
      ...result,
      removed: [frame.contentDocument, frame.contentWindow, view?.closed],
    };
  });
});

it("renders and measures content the parent puts in the frame", async () => {
  await compare(async () => {
    const frame = document.createElement("iframe");
    frame.style.cssText =
      "position: absolute; left: 0; top: 0; border: 2px solid; padding: 3px";
    document.body.append(frame);
    const content = frame.contentDocument;
    if (content == null) return null;
    content.open();
    const write = Reflect.get(content, "write");
    write.call(
      content,
      "<!doctype html><title>Written</title><style>p { margin: 0; height: 40px; color: rgb(200, 0, 0) } .wide { width: 50% }</style><p id=first>one</p><p class=wide>two</p>",
    );
    content.close();
    const style = document.createElement("style");
    style.textContent = "p { color: rgb(9, 9, 9); height: 5px }";
    document.head.append(style);
    document.body.style.color = "rgb(5, 6, 7)";
    const view = frame.contentWindow;
    const wide = content.querySelector(".wide");
    const first = content.querySelector("#first");
    const [frameBox, firstBox, wideBox] = [frame, first, wide].map(
      (element) => {
        const rect = element?.getBoundingClientRect();
        return rect == null ? [] : [rect.x, rect.y, rect.width, rect.height];
      },
    );
    const result = {
      title: content.title,
      mode: content.compatMode,
      url: content.URL,
      frame: frameBox,
      viewport: [view?.innerWidth, view?.innerHeight],
      first: firstBox,
      wide: wideBox,
      offsets: [
        Reflect.get(first ?? {}, "offsetTop"),
        Reflect.get(first ?? {}, "offsetLeft"),
        Reflect.get(first ?? {}, "offsetHeight"),
        first == null
          ? null
          : Reflect.get(first, "offsetParent") === content.body,
      ],
      sizes: [
        content.body.offsetHeight,
        content.body.scrollHeight,
        content.documentElement.scrollHeight,
        content.documentElement.clientWidth,
        content.documentElement.clientHeight,
      ],
      color: first == null ? null : getComputedStyle(first).color,
      inherited: getComputedStyle(content.body).color,
      hits: [
        content.elementFromPoint(20, 20) === first,
        content.elementFromPoint(20, 60) === wide,
        document.elementFromPoint(
          frame.offsetLeft + 20,
          frame.offsetTop + 20,
        ) === frame,
      ],
    };
    style.remove();
    document.body.style.color = "";
    frame.remove();
    return result;
  });
});

it("loads srcdoc after insertion and again when it changes", async () => {
  await compare(async () => {
    const frame = document.createElement("iframe");
    frame.srcdoc =
      "<style>body { background: rgb(1, 2, 3) }</style><p>from srcdoc</p>";
    const loaded = async (): Promise<void> =>
      new Promise((resolve) => {
        frame.addEventListener(
          "load",
          () => {
            resolve();
          },
          { once: true },
        );
      });
    const first = loaded();
    document.body.append(frame);
    const initial = frame.contentDocument;
    const view = frame.contentWindow;
    const sync = [initial?.URL, initial?.body.getHTML()];
    await first;
    const content = frame.contentDocument;
    const result = {
      sync,
      replaced: content !== initial,
      sameWindow: frame.contentWindow === view,
      url: content?.URL,
      mode: content?.compatMode,
      markup: content?.body.getHTML(),
      background:
        content == null ? null : getComputedStyle(content.body).backgroundColor,
      stale: initial?.defaultView,
    };
    const second = loaded();
    frame.srcdoc = "<p>changed</p>";
    await second;
    frame.remove();
    return {
      ...result,
      changed: [frame.isConnected, view?.document.body.getHTML()],
    };
  });
});

it("edits a designMode frame through execCommand", async () => {
  await compare(async () => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    const content = frame.contentDocument;
    if (content == null) return null;
    content.designMode = "on";
    content.body.focus();
    const command = (...args: Array<unknown>): unknown =>
      Reflect.apply(
        Reflect.get(content, "execCommand") as (
          ...values: Array<unknown>
        ) => unknown,
        content,
        args,
      );
    const wasInserted = command("insertText", false, "typed");
    const focused = [
      document.activeElement === frame,
      content.activeElement === content.body,
      content.body.isContentEditable,
    ];
    command("selectAll");
    const wasBold = command("bold");
    const result = {
      mode: content.designMode,
      wasInserted,
      focused,
      wasBold,
      markup: content.body.getHTML(),
    };
    frame.remove();
    return result;
  });
});

it("keeps the frame's events inside the frame", async () => {
  await compare(async () => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    const content = frame.contentDocument;
    const view = frame.contentWindow;
    if (content == null || view == null) return null;
    content.body.setHTMLUnsafe("<button>press</button>");
    const seen: Array<unknown> = [];
    const parent = (): void => {
      seen.push("parent");
    };
    addEventListener("click", parent);
    content.addEventListener("click", () => {
      seen.push("document");
    });
    view.addEventListener("click", (event) => {
      seen.push(["window", event.currentTarget === view]);
    });
    content.querySelector("button")?.click();
    removeEventListener("click", parent);
    const message = new Promise((resolve) => {
      view.addEventListener("message", (event) => {
        resolve([event.data, Object.is(event.source, globalThis)]);
      });
    });
    view.postMessage({ hello: 1 }, "*");
    const result = { seen, message: await message };
    frame.remove();
    return result;
  });
});

it("sizes viewport units and media queries by the frame's viewport", async () => {
  await compare(async () => {
    const frame = document.createElement("iframe");
    frame.style.cssText =
      "width: 200px; height: 100px; border: 2px solid; padding: 3px";
    document.body.append(frame);
    const content = frame.contentDocument;
    const view = frame.contentWindow;
    if (content == null || view == null) return null;
    content.open();
    Reflect.get(content, "write").call(
      content,
      "<!doctype html><style>div { width: 50vw; height: 10vh } @media (max-width: 250px) { p { color: rgb(1, 2, 3) } } @media (min-width: 300px) { p { color: rgb(9, 9, 9) } }</style><div></div><p>x</p>",
    );
    content.close();
    const read = (): Array<unknown> => {
      const box = content.querySelector("div")?.getBoundingClientRect();
      const paragraph = content.querySelector("p");
      return [
        box?.width,
        box?.height,
        paragraph == null ? null : getComputedStyle(paragraph).color,
        view.matchMedia("(max-width: 250px)").matches,
        view.innerWidth,
        view.innerHeight,
      ];
    };
    const small = read();
    frame.style.width = "400px";
    const large = read();
    const query = view.matchMedia("(max-width: 250px)");
    const changes: Array<boolean> = [];
    query.addEventListener("change", (event) => {
      changes.push(event.matches);
    });
    frame.style.width = "100px";
    await new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    });
    return { small, large, narrow: read(), changes };
  });
});

it("answers matchMedia in the task that inserts the frame", async () => {
  await compare(async () => {
    const frame = document.createElement("iframe");
    frame.style.width = "200px";
    document.body.append(frame);
    const view = frame.contentWindow!;
    const list = view.matchMedia("(max-width: 250px)");
    return [list.matches, view.matchMedia("(min-width: 250px)").matches];
  });
});

it("answers a removed frame's media queries", async () => {
  await compare(async () => {
    const frame = document.createElement("iframe");
    frame.style.width = "200px";
    document.body.append(frame);
    const view = frame.contentWindow!;
    const list = view.matchMedia("(max-width: 250px)");
    const always = view.matchMedia("not print");
    const heard: Array<boolean> = [];
    list.addEventListener("change", (event) => {
      heard.push(event.matches);
    });
    await new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    });
    const before = [list.matches, always.matches];
    frame.remove();
    const removed = [list.matches, always.matches];
    document.body.append(document.createElement("p"));
    await new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    });
    list.addEventListener("change", () => {
      heard.push(false);
    });
    return {
      before,
      removed,
      later: [list.matches, always.matches],
      fresh: view.matchMedia("all"),
      heard,
    };
  });
});

it("answers matchMedia from a frame's pagehide handler while the frame is removed", async () => {
  await compare(async () => {
    const answers: Array<unknown> = [];
    for (const isLaidOut of [true, false]) {
      const frame = document.createElement("iframe");
      frame.style.cssText = "width: 200px; height: 100px; border: 0";
      frame.srcdoc = "<p>Page</p>";
      const loaded = new Promise((resolve) => {
        frame.addEventListener("load", resolve);
      });
      document.body.append(frame);
      await loaded;
      const view = frame.contentWindow;
      if (view == null) throw new Error("no frame window");
      const queries = ["not print", "(width: 200px)"];
      if (isLaidOut) frame.getBoundingClientRect();
      const lists = queries.map((query) => view.matchMedia(query));
      const answer = (): Array<unknown> => [
        ...lists.map(({ matches }) => matches),
        ...queries.map((query) => {
          const list = view.matchMedia(query) as MediaQueryList | null;
          return list == null ? null : list.matches;
        }),
      ];
      view.addEventListener("pagehide", () => {
        answers.push(answer());
        document.body.getBoundingClientRect();
        answers.push(answer());
      });
      frame.remove();
      answers.push(answer());
    }
    return answers;
  });
});

it("sends one pagehide to a removed frame whose handler reads layout", async () => {
  await compare(async () => {
    const frame = document.createElement("iframe");
    frame.srcdoc = "<p>Page</p>";
    const loaded = new Promise((resolve) => {
      frame.addEventListener("load", resolve);
    });
    document.body.append(frame);
    await loaded;
    const heard: Array<string> = [];
    frame.contentWindow?.addEventListener("pagehide", (event) => {
      document.body.getBoundingClientRect();
      heard.push(event.type);
    });
    frame.remove();
    return heard;
  });
});

it("renders an about:blank frame in quirks mode", async () => {
  await compare(async () => {
    const GIF =
      "data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==";
    const cases = [
      "<p id=a>one</p><p id=b>two</p>",
      "<div id=d><p id=a>one</p></div>",
      '<p id=a style="margin-top: 20px">one</p>',
      "<blockquote id=a>h</blockquote><ul id=b><li>x</li></ul>",
      '<div id=a style="height: 100%"></div>',
      '<div id=o><div id=a style="height: 50%"></div></div>',
      '<div id=o style="height: 50px"><div id=a style="height: 50%"></div></div>',
      `<div id=a><img width=20 height=20 src="${GIF}"></div>`,
      `<div id=a><span><img width=20 height=20 src="${GIF}"></span></div>`,
      '<div id=a><span style="padding: 1px"></span></div>',
      '<table id=t><tr><td id=td><p id=a style="height: 20px"></p></td></tr></table>',
      '<div class=Foo id=a></div><div id=Bar></div><div class=hex id=b></div><div style="height: 5px"></div><form id=f></form><div style="height: 5px"></div><input id=i style="width: 100px; height: 20px; padding: 5px">',
    ];
    const results: Array<unknown> = [];
    for (const isStandard of [false, true]) {
      for (const markup of cases) {
        if (isStandard && markup.includes("<img")) continue;
        const frame = document.createElement("iframe");
        frame.style.cssText = "width: 300px; height: 200px; border: 0";
        document.body.append(frame);
        const content = frame.contentDocument;
        const view = frame.contentWindow;
        if (content == null || view == null) return null;
        if (isStandard) {
          content.open();
          Reflect.get(content, "write").call(content, "<!doctype html>");
          content.close();
        }
        const style = content.createElement("style");
        style.textContent =
          "body { font: 10px/18px monospace; color: rgb(255, 0, 0) } div { color: rgb(0, 0, 255) } .foo { background-color: rgb(1, 1, 1) } #bar { background-color: rgb(2, 2, 2) } .hex { background-color: ff0000; width: 100 } table { font-size: 30px }";
        content.head.append(style);
        content.body.innerHTML = markup;
        const read = (id: string): Array<unknown> => {
          const element = content.querySelector(`[id="${CSS.escape(id)}"]`);
          if (element == null) return [];
          const box = element.getBoundingClientRect();
          const computed = view.getComputedStyle(element);
          return [
            box.y,
            box.height,
            computed.marginTop,
            computed.color,
            computed.backgroundColor,
            computed.fontSize,
            computed.boxSizing,
            computed.marginBottom,
            computed.lineHeight,
          ];
        };
        const scrolling = content.scrollingElement;
        results.push({
          markup,
          mode: content.compatMode,
          ids: ["a", "b", "d", "o", "t", "td", "Bar", "f"].map((id) =>
            read(id),
          ),
          wide: content.querySelector(".hex")?.getBoundingClientRect().width,
          input: content.querySelector("#i")?.getBoundingClientRect().width,
          matched: content.querySelectorAll(".foo, #bar").length,
          body: [
            content.body.getBoundingClientRect().y,
            content.body.getBoundingClientRect().height,
            content.body.clientHeight,
          ],
          html: [
            content.documentElement.getBoundingClientRect().height,
            content.documentElement.clientHeight,
          ],
          scrolling: scrolling?.localName,
        });
        frame.remove();
      }
    }
    return results;
  });
});

it("scrolls the frame's viewport", async () => {
  await compare(async () => {
    const results: Array<unknown> = [];
    for (const isStandard of [true, false]) {
      const frame = document.createElement("iframe");
      frame.style.cssText =
        "width: 300px; height: 200px; border: 5px solid; padding: 3px";
      document.body.append(frame);
      const content = frame.contentDocument;
      const view = frame.contentWindow;
      if (content == null || view == null) return null;
      if (isStandard) {
        content.open();
        Reflect.get(content, "write").call(content, "<!doctype html>");
        content.close();
      }
      content.body.innerHTML =
        '<div id=a style="height: 1000px; width: 700px">x</div>';
      const target = content.querySelector<HTMLElement>("#a");
      const scroller = content.scrollingElement;
      if (target == null || scroller == null) return null;
      const events: Array<unknown> = [];
      content.addEventListener("scroll", (event) => {
        events.push(["document", event.target === content, event.bubbles]);
      });
      view.addEventListener("scroll", (event) => {
        events.push(["window", event.target === content]);
      });
      frame.addEventListener("scroll", () => {
        events.push(["frame"]);
      });
      const sizes = [
        content.documentElement.scrollHeight,
        content.documentElement.scrollWidth,
        content.body.scrollHeight,
        frame.scrollHeight,
        frame.scrollWidth,
      ];
      view.scrollTo(30, 100);
      const box = target.getBoundingClientRect();
      const scrolled = [
        view.scrollX,
        view.scrollY,
        view.pageYOffset,
        content.documentElement.scrollTop,
        content.body.scrollTop,
        scroller.scrollTop,
        frame.scrollTop,
        box.top,
        box.left,
        content.elementFromPoint(10, 10)?.id,
      ];
      frame.scrollTop = 50;
      scroller.scrollTop = 5000;
      const clamped = [view.scrollY, view.scrollX, scroller.scrollTop];
      view.scrollBy(0, -10);
      const moved = view.scrollY;
      target.style.height = "2000px";
      scroller.scrollTop = 5000;
      const grown = [scroller.scrollHeight, view.scrollY];
      await new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      });
      results.push({ sizes, scrolled, clamped, moved, grown, events });
      frame.remove();
    }
    return results;
  });
});

it("parses quirky values through the CSSOM of a quirks-mode frame", async () => {
  await compare(async () => {
    const results: Array<unknown> = [];
    for (const isStandard of [false, true]) {
      const frame = document.createElement("iframe");
      document.body.append(frame);
      const content = frame.contentDocument;
      const view = frame.contentWindow;
      if (content == null || view == null) return null;
      if (isStandard) {
        content.open();
        Reflect.get(content, "write").call(content, "<!doctype html>");
        content.close();
      }
      const set = content.createElement("div");
      content.body.append(set);
      set.style.width = "100";
      set.style.color = "00ff00";
      set.style.margin = "7";
      set.style.borderWidth = "2 3";
      set.style.backgroundColor = "abc";
      set.style.setProperty("height", "50");
      set.style.borderTopColor = "123456";
      set.style.top = "-4.5";
      set.style.fontSize = "12";
      set.style.lineHeight = "5";
      set.style.borderColor = "f00";
      set.style.padding = "1 2 3";
      set.style.zIndex = "3";
      set.style.borderSpacing = "4";
      const attribute = content.createElement("div");
      attribute.setAttribute(
        "style",
        "margin-left: 7; color: f00; padding: 3 4; background-color: 100",
      );
      content.body.append(attribute);
      const sheet = content.createElement("style");
      sheet.textContent =
        ".x { height: 50; background-color: abc; margin: 1 2 } .z { color: 0f0; border-top-color: 1ef }";
      content.head.append(sheet);
      const rules = sheet.sheet?.cssRules;
      const first = rules?.[0];
      const firstStyle: unknown =
        first == null ? null : Reflect.get(first, "style");
      if (typeof firstStyle === "object" && firstStyle != null)
        Reflect.set(firstStyle, "width", "30");
      sheet.sheet?.insertRule(".y { left: 9; color: 0f0 }", 2);
      const styled = content.createElement("div");
      styled.className = "z";
      content.body.append(styled);
      const computed = view.getComputedStyle(styled);
      results.push({
        set: [
          set.style.cssText,
          set.style.width,
          view.getComputedStyle(set).width,
        ],
        attribute: [
          attribute.style.marginLeft,
          attribute.style.cssText,
          view.getComputedStyle(attribute).backgroundColor,
        ],
        rules: Array.from(rules ?? [], (rule) => rule.cssText),
        computed: [computed.color, computed.borderTopColor],
      });
      frame.remove();
    }
    return results;
  });
});
