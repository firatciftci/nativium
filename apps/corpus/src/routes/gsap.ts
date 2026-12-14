import { gsap } from "gsap";
import type { Route } from "#probe";

const route: Route = async (root, probe) => {
  const box = document.createElement("div");
  box.style.cssText = "width: 50px; height: 50px; background: teal;";
  root.append(box);
  const events: Array<string> = [];
  await new Promise<void>((resolve) => {
    gsap.to(box, {
      x: 100,
      rotation: 90,
      opacity: 0.25,
      duration: 0.2,
      onStart: () => events.push("start"),
      onComplete: () => {
        events.push("complete");
        resolve();
      },
    });
  });
  probe.equal("events", events, ["start", "complete"]);
  probe.equal("x", gsap.getProperty(box, "x"), 100);
  probe.equal(
    "inline transform",
    box.style.transform,
    "translate(100px, 0px) rotate(90deg)",
  );
  probe.equal("opacity", getComputedStyle(box).opacity, "0.25");
  const timeline = gsap.timeline({ paused: true, defaults: { ease: "none" } });
  timeline.to(box, { x: 0, duration: 1 }).to(box, { y: 40, duration: 1 });
  timeline.progress(0.75);
  probe.equal("seek x", gsap.getProperty(box, "x"), 0);
  probe.equal("seek y", gsap.getProperty(box, "y"), 20);
  const counter = { value: 0 };
  await gsap.to(counter, { value: 10, duration: 0.1, ease: "none" });
  probe.equal("object tween", counter.value, 10);
  probe.equal(
    "color interpolation",
    gsap.utils.interpolate("#ff0000", "#0000ff", 0.5),
    "rgba(128,0,128,1)",
  );
};

export default route;
