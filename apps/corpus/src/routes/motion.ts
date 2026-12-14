import { animate, inView } from "motion";
import type { Route } from "#probe";

const route: Route = async (root, probe) => {
  const box = document.createElement("div");
  box.style.cssText = "width: 50px; height: 50px; background: tomato;";
  root.append(box);
  const animation = animate(
    box,
    { opacity: 0.5, x: 100, backgroundColor: "#0000ff" },
    { duration: 0.2 },
  );
  await animation.finished;
  const style = getComputedStyle(box);
  probe.near("opacity", Number(style.opacity), 0.5, 0.01);
  probe.equal("transform", style.transform, "matrix(1, 0, 0, 1, 100, 0)");
  probe.equal("color", style.backgroundColor, "rgb(0, 0, 255)");
  const values: Array<number> = [];
  await animate(0, 100, {
    duration: 0.15,
    ease: "linear",
    onUpdate: (value) => values.push(value),
  });
  probe.ok("value frames", values.length >= 3, values.length);
  probe.equal("value end", values.at(-1), 100);
  const spring = animate(
    box,
    { x: 0 },
    { type: "spring", stiffness: 400, damping: 30 },
  );
  await spring.finished;
  probe.equal("spring end", getComputedStyle(box).transform, "none");
  let isEntered = false;
  const stop = inView(box, () => {
    isEntered = true;
  });
  await probe.waitFor("inView", () => isEntered);
  stop();
};

export default route;
