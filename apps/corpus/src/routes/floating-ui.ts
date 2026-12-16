import {
  arrow,
  autoUpdate,
  computePosition,
  flip,
  offset,
  shift,
} from "@floating-ui/dom";
import type { Route } from "#probe";

const route: Route = async (root, probe) => {
  root.style.height = "400px";
  root.style.overflow = "auto";
  const content = document.createElement("div");
  content.style.cssText = "height: 1200px; position: relative;";
  const reference = document.createElement("button");
  reference.textContent = "Reference";
  reference.style.cssText =
    "position: absolute; top: 120px; left: 20px; width: 100px; height: 30px;";
  const floating = document.createElement("div");
  floating.style.cssText =
    "position: absolute; top: 0; left: 0; width: 160px; height: 60px; background: #eee;";
  const tip = document.createElement("div");
  tip.style.cssText = "position: absolute; width: 8px; height: 8px;";
  floating.append(tip);
  content.append(reference, floating);
  root.append(content);
  const place = async (): Promise<{
    x: number;
    y: number;
    placement: string;
    arrowX: number | undefined;
  }> => {
    const result = await computePosition(reference, floating, {
      placement: "bottom",
      middleware: [
        offset(8),
        flip(),
        shift({ padding: 5 }),
        arrow({ element: tip }),
      ],
    });
    Object.assign(floating.style, {
      left: `${result.x}px`,
      top: `${result.y}px`,
    });
    return {
      x: result.x,
      y: result.y,
      placement: result.placement,
      arrowX: result.middlewareData.arrow?.x,
    };
  };
  const first = await place();
  probe.observe("first", {
    x: first.x,
    placement: first.placement,
    arrowX: first.arrowX,
  });
  probe.equal("placement", first.placement, "bottom");
  probe.near("y below reference", first.y, 158, 0.5);
  probe.near("x shifted into view", first.x, 5, 0.5);
  const box = floating.getBoundingClientRect();
  const anchor = reference.getBoundingClientRect();
  probe.near("gap", box.top - anchor.bottom, 8, 0.5);
  reference.style.top = "350px";
  const flipped = await place();
  probe.equal("flipped", flipped.placement, "top");
  probe.near("y above reference", flipped.y, 282, 0.5);
  let updates = 0;
  const cleanup = autoUpdate(reference, floating, () => {
    updates += 1;
  });
  const before = updates;
  root.scrollTop = 260;
  root.dispatchEvent(new Event("scroll"));
  await probe.waitFor("autoUpdate on scroll", () => updates > before);
  const resized = updates;
  reference.style.width = "140px";
  await probe.waitFor("autoUpdate on resize", () => updates > resized);
  cleanup();
};

export default route;
