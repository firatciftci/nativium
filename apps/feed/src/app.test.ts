import "./app.css";
import type { Headless } from "@nativium/core/headless";
import { launch as start } from "@nativium/core/headless";
import { afterEach, expect, it, vi } from "vitest";
import { page, PAGE_SIZE } from "#api";
import app from "./app.ts";

type Rendered = Headless;

const LAST_PAGE = 2;

function root(element: Element): HTMLHtmlElement {
  const html = element.closest("html");
  if (html == null) throw new Error("the element is not in the page");
  return html;
}

function serve(failures: Set<number> = new Set()): Array<string> {
  const requested: Array<string> = [];
  vi.stubGlobal("fetch", async (url: string) => {
    requested.push(url);
    const index = Number(/\/api\/posts\/(\d+)\.json$/.exec(url)?.[1]);
    if (failures.delete(index))
      return new Response("unavailable", { status: 503 });
    const { posts } = page(index);
    return Response.json({ posts, next: index < LAST_PAGE ? index + 1 : null });
  });
  return requested;
}

function images(src: string): [number, number] | null {
  return src.includes("avatar") ? [80, 80] : [600, 400];
}

function launch(storage = new Map<string, string>()): Rendered {
  return start(app, { localStorage: storage, images });
}

function text(app: Rendered, element?: HTMLElement): string {
  return app.text(element).replaceAll(/\s+/g, " ").trim();
}

function posts(app: Rendered): Array<HTMLElement> {
  return [...app.elements()].filter(
    (element) => element.localName === "article",
  );
}

function secondLike(app: Rendered): HTMLElement {
  const article = posts(app)[1];
  return app.find(
    (element) =>
      element.localName === "button" &&
      (element.getAttribute("class") ?? "").split(" ").includes("like") &&
      element.parentElement?.parentElement?.parentElement === article,
  );
}

async function until(app: Rendered, check: () => void): Promise<void> {
  await vi.waitFor(() => {
    app.settle();
    check();
  });
}

function scrollToEnd(app: Rendered): void {
  const html = root(app.byTag("main"));
  app.scroll(html, 0, html.scrollHeight);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

it("loads pages as the list scrolls and stops at the end", async () => {
  const requested = serve();
  const app = launch();
  await until(app, () => {
    expect(posts(app)).toHaveLength(PAGE_SIZE);
  });
  expect(text(app)).toContain("Loading posts…");

  for (let count = 2; count <= LAST_PAGE + 1; count++) {
    scrollToEnd(app);
    await until(app, () => {
      expect(posts(app)).toHaveLength(PAGE_SIZE * count);
    });
  }
  await until(app, () => {
    expect(text(app)).toContain("You're all caught up.");
  });
  expect(requested).toEqual([
    "/api/posts/0.json",
    "/api/posts/1.json",
    "/api/posts/2.json",
  ]);
  await app.destroy();
});

it("shows an error and retries a failed page", async () => {
  serve(new Set([0]));
  const app = launch();
  await until(app, () => {
    expect(text(app)).toContain("Couldn't load more posts.");
  });
  expect(posts(app)).toHaveLength(0);

  app.tap(app.find((element) => text(app, element) === "Try again"));
  await until(app, () => {
    expect(posts(app)).toHaveLength(PAGE_SIZE);
  });
  expect(text(app)).not.toContain("Couldn't load more posts.");
  await app.destroy();
});

it("fits loaded photos to the column at their natural aspect ratio", async () => {
  serve();
  const app = launch();
  await until(app, () => {
    expect(posts(app)).toHaveLength(PAGE_SIZE);
  });
  const photo = app.find(
    (element) =>
      element.localName === "img" &&
      (element.getAttribute("class") ?? "").includes("photo"),
  );
  const content = app.rect(photo.parentElement!);
  const rect = app.rect(photo);
  expect(rect.width).toBe(content.width);
  expect(rect.height).toBeCloseTo(Math.min(360, (rect.width * 400) / 600), 1);
  expect(root(app.byTag("main")).scrollWidth).toBe(390);
  await app.destroy();
});

it("toggles likes and keeps them across launches", async () => {
  serve();
  const storage = new Map<string, string>();
  const first = launch(storage);
  await until(first, () => {
    expect(posts(first)).toHaveLength(PAGE_SIZE);
  });
  const like = secondLike(first);
  const before = Number(text(first, like).split(" ").at(-1));
  first.tap(like);
  expect(like.getAttribute("aria-pressed")).toBe("true");
  expect(text(first, like)).toBe(`♥ ${before + 1}`);
  await first.destroy();

  const second = launch(storage);
  await until(second, () => {
    expect(posts(second)).toHaveLength(PAGE_SIZE);
  });
  expect(secondLike(second).getAttribute("aria-pressed")).toBe("true");
  second.tap(secondLike(second));
  expect(text(second, secondLike(second))).toBe(`♡ ${before}`);
  expect(JSON.parse(storage.get("liked") ?? "")).toEqual([]);
  await second.destroy();
});
