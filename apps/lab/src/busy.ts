import { one } from "./lib/dom.ts";

export default function busy(root: HTMLElement): () => void {
  const animation = one(root, ".busy-slide").animate(
    [{ transform: "translateX(0px)" }, { transform: "translateX(120px)" }],
    {
      duration: 1500,
      iterations: Infinity,
      direction: "alternate",
      easing: "ease-in-out",
    },
  );
  one(root, "#lab-block").addEventListener("click", () => {
    let now = performance.now();
    const until = now + 500;
    while (now < until) now = performance.now();
  });
  return () => animation.cancel();
}
