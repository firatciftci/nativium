import type { LottiePlayer } from "lottie-web";
import player from "lottie-web";
import type { Route } from "#probe";

const ANIMATION = {
  v: "5.7.4",
  fr: 30,
  ip: 0,
  op: 30,
  w: 200,
  h: 200,
  nm: "corpus",
  ddd: 0,
  assets: [],
  layers: [
    {
      ddd: 0,
      ind: 1,
      ty: 4,
      nm: "square",
      sr: 1,
      ks: {
        o: { a: 0, k: 100 },
        r: { a: 0, k: 0 },
        p: {
          a: 1,
          k: [
            {
              t: 0,
              s: [50, 100, 0],
              i: { x: [1], y: [1] },
              o: { x: [0], y: [0] },
            },
            { t: 30, s: [150, 100, 0] },
          ],
        },
        a: { a: 0, k: [0, 0, 0] },
        s: { a: 0, k: [100, 100, 100] },
      },
      shapes: [
        {
          ty: "gr",
          it: [
            {
              ty: "rc",
              d: 1,
              s: { a: 0, k: [40, 40] },
              p: { a: 0, k: [0, 0] },
              r: { a: 0, k: 0 },
            },
            {
              ty: "fl",
              c: { a: 0, k: [1, 0, 0, 1] },
              o: { a: 0, k: 100 },
              r: 1,
            },
            {
              ty: "tr",
              p: { a: 0, k: [0, 0] },
              a: { a: 0, k: [0, 0] },
              s: { a: 0, k: [100, 100] },
              r: { a: 0, k: 0 },
              o: { a: 0, k: 100 },
            },
          ],
        },
      ],
      ip: 0,
      op: 30,
      st: 0,
      bm: 0,
    },
  ],
};

function translateX(root: HTMLElement): number {
  const group = root.querySelector("svg > g > g");
  const matrix = /matrix\(([^)]+)\)/
    .exec(group?.getAttribute("transform") ?? "")?.[1]
    ?.split(",");
  return Number(matrix?.[4] ?? NaN);
}

const lottie = player as unknown as LottiePlayer;

const route: Route = async (root, probe) => {
  const container = document.createElement("div");
  container.style.cssText = "width: 200px; height: 200px;";
  root.append(container);
  const animation = lottie.loadAnimation({
    container,
    renderer: "svg",
    loop: false,
    autoplay: false,
    animationData: ANIMATION,
  });
  await probe.waitFor("DOMLoaded", () => animation.isLoaded);
  probe.equal("frames", animation.totalFrames, 30);
  probe.ok("svg", container.querySelector("svg") != null);
  animation.goToAndStop(0, true);
  probe.near("first frame", translateX(container), 50, 0.5);
  animation.goToAndStop(15, true);
  probe.near("middle frame", translateX(container), 100, 0.5);
  const completed = new Promise<void>((resolve) =>
    animation.addEventListener("complete", () => resolve()),
  );
  animation.setSpeed(4);
  animation.goToAndPlay(0, true);
  await completed;
  probe.near("last frame", translateX(container), 148, 2);
  probe.equal(
    "fill",
    container.querySelector("path")?.getAttribute("fill"),
    "rgb(255,0,0)",
  );
  const canvasHost = document.createElement("div");
  canvasHost.style.cssText = "width: 200px; height: 200px;";
  root.append(canvasHost);
  const painted = lottie.loadAnimation({
    container: canvasHost,
    renderer: "canvas",
    loop: false,
    autoplay: false,
    animationData: ANIMATION,
    rendererSettings: { dpr: 1 },
  });
  await probe.waitFor("canvas loaded", () => painted.isLoaded);
  painted.goToAndStop(15, true);
  const canvas = canvasHost.querySelector("canvas");
  if (canvas != null)
    probe.color("canvas square", canvas, 100, 100, [255, 0, 0]);
  animation.destroy();
  painted.destroy();
};

export default route;
