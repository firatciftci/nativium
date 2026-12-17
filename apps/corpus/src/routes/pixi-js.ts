import { Application, Graphics, Text } from "pixi.js";
import type { Route } from "#probe";

const route: Route = async (root, probe) => {
  const app = new Application();
  await app.init({
    width: 200,
    height: 200,
    background: "#0000ff",
    preference: "webgl",
    resolution: 1,
    preserveDrawingBuffer: true,
    antialias: false,
  });
  root.append(app.canvas);
  const square = new Graphics().rect(50, 50, 100, 100).fill(0xff_00_00);
  square.eventMode = "static";
  let tapped = 0;
  square.on("pointertap", () => {
    tapped += 1;
  });
  app.stage.addChild(square);
  const label = new Text({
    text: "Pixi",
    style: { fill: 0xff_ff_ff, fontSize: 20 },
  });
  label.position.set(10, 10);
  app.stage.addChild(label);
  app.render();
  probe.equal("renderer", app.renderer.name, "webgl");
  probe.color("square", app.canvas, 100, 100, [255, 0, 0]);
  probe.color("background", app.canvas, 190, 190, [0, 0, 255]);
  probe.ok("text measured", label.width > 20, label.width);
  const rect = app.canvas.getBoundingClientRect();
  const init = {
    clientX: rect.left + 100,
    clientY: rect.top + 100,
    bubbles: true,
    pointerId: 1,
    pointerType: "mouse",
    isPrimary: true,
    button: 0,
    buttons: 1,
  };
  app.canvas.dispatchEvent(new PointerEvent("pointerdown", init));
  app.canvas.dispatchEvent(
    new PointerEvent("pointerup", { ...init, buttons: 0 }),
  );
  await probe.waitFor("pointertap", () => tapped > 0);
  let ticks = 0;
  const tick = (): void => {
    ticks += 1;
  };
  app.ticker.add(tick);
  await probe.waitFor("ticker", () => ticks >= 5);
  app.ticker.remove(tick);
  app.destroy(true, { children: true });
};

export default route;
