import { expect, it, vi } from "vitest";
import { installWindow } from "#dom/window";
import { canvasRun } from "#headless-canvas";
import { connectCanvas } from "#web/canvas-commands";
import CanvasView from "#web/canvas.native";
import { launch } from "@nativium/core/headless";
import Canvas from "./fixtures/Canvas.ts";

const drawn = vi.hoisted(() => [] as Array<string>);

vi.mock("#native/view", async (original) => ({
  ...(await original<object>()),
  mountView: (_: unknown, element: HTMLElement) => ({
    update: () => {},
    close: () => {},
    methods: { draw: () => void drawn.push(element.id), presented: () => {} },
  }),
}));

installWindow();

function contextOf(canvas: Element | null): CanvasRenderingContext2D {
  const found =
    canvas instanceof HTMLCanvasElement ? canvas.getContext("2d") : null;
  if (found == null) throw new Error("no 2d context");
  return found;
}

it("keeps a canvas that a script is drawing off the screen while the script adds another one", async () => {
  vi.spyOn(CanvasView, "supported", "get").mockReturnValue(true);
  const app = launch(Canvas);
  try {
    connectCanvas(canvasRun);
    const first = contextOf(document.querySelector("#board"));
    first.fillRect(0, 0, 10, 10);
    await Promise.resolve();
    expect(drawn).toEqual(["board"]);
    drawn.length = 0;
    first.clearRect(0, 0, 10, 10);
    const other = document.createElement("canvas");
    other.id = "other";
    const second = contextOf(other);
    document.body.append(other);
    second.font = "2em sans-serif";
    first.font = "2em sans-serif";
    const added = document.createElement("canvas");
    added.id = "added";
    document.body.append(added);
    contextOf(added);
    expect(drawn).toEqual([]);
    first.fillRect(0, 0, 10, 10);
    await Promise.resolve();
    expect(drawn).toEqual(["board", "other"]);
  } finally {
    await app.destroy();
  }
});
