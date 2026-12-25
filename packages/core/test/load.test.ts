import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LoadRequest, Source } from "#web/load";
import { parentOf, sourceOf } from "#dom/csp";
import { document } from "#renderer";
import { admit, load, placeOf } from "#web/load";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

const APP = "https://app.example";
const held: { app: ReturnType<typeof launch> | null } = { app: null };
const errors = vi.spyOn(console, "error");

beforeEach(() => {
  held.app = launch(Counter, {
    url: `${APP}/`,
    contentSecurityPolicy: "frame-src https: blob: about:",
  });
  errors.mockReturnValue();
});

afterEach(async () => {
  await held.app?.destroy();
  errors.mockReset();
});

function request(href: string, given: Partial<LoadRequest> = {}): LoadRequest {
  const app = sourceOf(document);
  return {
    kind: "frame",
    url: new URL(href),
    initiator: app,
    parent: parentOf(document),
    sandbox: null,
    markup: "",
    body: null,
    ...given,
  };
}

function webViewFrame(): Source {
  return {
    url: "https://other.example/",
    origin: "null",
    referrer: "",
    policies: null,
    self: "",
    sandbox: new Set(["allow-scripts"]),
  };
}

it("refuses a load that nobody is known to have asked for, before anything is requested", async () => {
  const fetched = vi.spyOn(globalThis, "fetch");
  for (const kind of ["frame", "popup"] as const)
    for (const href of [`${APP}/page`, "about:blank", "https://other.example/"])
      expect(
        await load(request(href, { kind, initiator: null })),
      ).toMatchObject({ kind: "refused" });
  expect(await load(request(`${APP}/page`, { parent: null }))).toMatchObject({
    kind: "refused",
  });
  expect(fetched).not.toHaveBeenCalled();
  expect(errors).toHaveBeenCalledTimes(7);
  fetched.mockRestore();
});

it("refuses a page that would inherit policies that aren't known, and gives other pages to a web view frame", () => {
  const initiator = webViewFrame();
  expect(admit(request("about:blank", { initiator }))).toMatchObject({
    kind: "refused",
  });
  expect(admit(request(`blob:${APP}/id`, { initiator }))).toMatchObject({
    kind: "refused",
  });
  expect(admit(request(`${APP}/page`, { initiator }))).toBeNull();
  expect(admit(request("about:srcdoc", { initiator }))).toMatchObject({
    kind: "engine",
  });
});

it("runs only the app's own pages in the engine", () => {
  const places = {
    [`${APP}/page`]: "engine",
    [`blob:${APP}/id`]: "engine",
    "about:blank": "engine",
    "about:srcdoc": "engine",
    "https://app.example:8443/": "isolated",
    "http://app.example/": "isolated",
    "blob:https://other.example/id": "isolated",
    "blob:null/id": "isolated",
    "data:text/html,x": "isolated",
    "javascript:0": "isolated",
    "about:config": "isolated",
    "mailto:a@b.c": "outside",
    "maps:q": "outside",
  };
  for (const [href, place] of Object.entries(places)) {
    expect([href, placeOf(new URL(href), null)]).toEqual([href, place]);
    expect([href, placeOf(new URL(href), new Set())]).toEqual([
      href,
      place === "engine" ? "isolated" : place,
    ]);
  }
});

it("answers without waiting for a page that needs no request", () => {
  const own = request("about:srcdoc", { markup: "<p>x</p>" });
  expect(admit(own)).toMatchObject({ kind: "engine", markup: "<p>x</p>" });
  expect(admit(request("https://other.example/"))).toMatchObject({
    kind: "isolated",
  });
  expect(admit(request("file:///x"))).toMatchObject({
    kind: "refused",
    isShown: false,
  });
  expect(admit(request("http://other.example/"))).toMatchObject({
    kind: "refused",
    isShown: true,
  });
});
