import { render } from "@nativium/svelte/headless";
import { describe, expect, it, vi } from "vitest";
import { internals, own, stats } from "#headless-internals";
import { document, slots } from "#renderer";
import Counter from "./fixtures/Counter.svelte";
import Posts from "./fixtures/Posts.svelte";

describe("incremental updates", () => {
  it("touch a bounded number of nodes however long the list is", async () => {
    const app = render(Posts, { viewport: { width: 390, height: 844 } });
    const label = (element: Parameters<typeof app.text>[0]) =>
      app.text(element).replaceAll(/\s+/g, " ").trim();
    const button = (text: string) =>
      app.find(
        (element) => element.localName === "button" && label(element) === text,
      );
    const like = (): ReturnType<typeof stats> => {
      const target = button("Like 3");
      stats(app);
      app.tap(target);
      const counts = stats(app);
      app.tap(target);
      return counts;
    };
    like();
    const short = like();
    app.tap(button("More"));
    like();
    const long = like();

    expect(label(button("Like 219"))).toBe("Like 219");
    expect(long).toEqual(short);
    expect(long.full).toBe(0);
    for (const count of [
      long.restyled,
      long.laidOut,
      long.placed,
      long.accessible,
      long.sent,
    ])
      expect(count).toBeLessThan(40);
    await app.destroy();
  }, 30_000);

  it("queries selectors without running style or layout", async () => {
    const app = render(Counter);
    stats(app);
    for (let index = 0; index < 20; index++) {
      const item = document.createElement("p");
      item.className = "item";
      document.body.append(item);
      expect(document.querySelectorAll(".item")).toHaveLength(index + 1);
      expect(item.matches("body > .item")).toBe(true);
    }
    expect(internals(app).core.stats().restyled).toBe(0);
    expect(document.querySelector<HTMLElement>(".item")?.offsetWidth).toBe(
      document.body.clientWidth,
    );
    expect(internals(app).core.stats().restyled).toBeGreaterThanOrEqual(20);
    for (const item of document.querySelectorAll(".item")) item.remove();
    await app.destroy();
  });

  it("inserts nodes without rechecking the meta elements outside head", async () => {
    const app = render(Counter);
    const list = document.createElement("div");
    for (let index = 0; index < 300; index++) {
      const meta = document.createElement("meta");
      meta.setAttribute("itemprop", "position");
      list.append(meta);
    }
    document.body.append(list);
    let owner = Object.getPrototypeOf(list) as Node | null;
    while (owner != null && !Object.hasOwn(owner, "isConnected"))
      owner = Object.getPrototypeOf(owner) as Node | null;
    if (owner == null) throw new Error("no isConnected getter");
    const isConnectedGetter = vi.spyOn(owner, "isConnected", "get");
    for (let index = 0; index < 50; index++)
      document.body.append(document.createElement("p"));
    const count = isConnectedGetter.mock.calls.length;
    isConnectedGetter.mockRestore();
    expect(count).toBeLessThan(1000);
    list.remove();
    await app.destroy();
  });

  it("removes list items without walking the items that stay", async () => {
    const app = render(Counter);
    const list = document.createElement("ol");
    for (let index = 0; index < 400; index++) {
      const item = document.createElement("li");
      item.append(document.createElement("span"), String(index));
      list.append(item);
    }
    document.body.append(list);
    let walks = 0;
    for (const node of [list, ...list.children]) {
      const state = slots(own(node));
      let first: unknown = state.first;
      Object.defineProperty(state, "first", {
        configurable: true,
        get: () => {
          walks++;
          return first;
        },
        set: (value: unknown) => {
          first = value;
        },
      });
    }
    while (list.lastChild != null) list.lastChild.remove();
    expect(walks).toBeLessThan(2000);
    list.remove();
    await app.destroy();
  });
});
