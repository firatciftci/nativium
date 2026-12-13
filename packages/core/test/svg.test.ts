import { render } from "@nativium/svelte/headless";
import { describe, expect, it } from "vitest";
import { installWindow } from "#dom/window";
import { internals, nodeIdOf } from "#headless-internals";
import { nativeHost } from "#renderer";
import Icon from "./fixtures/Icon.svelte";

describe("svg", () => {
  it("draws an icon as one replaced box and redraws when its paint changes", async () => {
    const app = render(Icon);
    const svg = app.byTag("svg");
    expect(app.rect(svg)).toMatchObject({ width: 24, height: 24 });
    expect(app.style(app.byTag("path"), "stroke")).toBe("rgb(0, 0, 255)");

    const before = internals(app).core.svg(nodeIdOf(svg));
    expect(before?.commands.map((command) => command.kind)).toEqual([
      "stroke",
      "stroke",
    ]);
    expect(before?.commands[1]).toMatchObject({
      verbs: [0, 1, 1],
      points: [9, 12, 11, 14, 15, 10],
      paint: "rgb(0, 0, 255)",
      width: 2,
    });

    app.tap(app.byTag("button"));
    const after = internals(app).core.svg(nodeIdOf(svg));
    expect(after?.key).not.toBe(before?.key);
    expect(after?.commands[0]?.paint).toBe("rgb(255, 0, 0)");

    app.tap(app.byText("badge"));
    const badge = internals(app).core.svg(nodeIdOf(svg));
    expect(badge?.commands.at(-1)).toMatchObject({
      kind: "fill",
      paint: "linear-gradient",
    });
    expect(internals(app).core.hitTest(20, 20)).toBe(nodeIdOf(svg));
    await app.destroy();
  });

  it("reads text positions from the core once per layout and again after the text changes", async () => {
    const app = render(Icon);
    installWindow();
    const host = nativeHost();
    if (host?.text == null)
      throw new Error("the headless host is not connected");
    const query = host.text;
    let reads = 0;
    host.text = (request) => {
      if (request.includes('"svgChars"')) reads += 1;
      return query(request);
    };
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    const text = document.createElementNS(ns, "text");
    text.setAttribute("y", "20");
    text.textContent = "abc";
    svg.append(text);
    document.body.append(svg);
    const ends = Array.from(
      { length: 50 },
      (_, step) => text.getEndPositionOfChar(step % 3).x,
    );
    expect(text.getNumberOfChars()).toBe(3);
    expect(reads).toBe(1);
    text.textContent = "abcd";
    expect(text.getNumberOfChars()).toBe(4);
    expect(text.getEndPositionOfChar(3).x).toBeGreaterThan(Math.max(...ends));
    expect(reads).toBe(2);
    host.text = query;
    await app.destroy();
  });
});
