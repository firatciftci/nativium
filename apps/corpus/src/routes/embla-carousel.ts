import EmblaCarousel from "embla-carousel";
import type { Route } from "#probe";

const route: Route = async (root, probe) => {
  root.innerHTML = `
    <div class="embla" style="overflow: hidden; width: 300px;">
      <div class="embla__container" style="display: flex;">
        ${[1, 2, 3, 4].map((n) => `<div class="embla__slide" style="flex: 0 0 100%; min-width: 0; height: 100px; background: hsl(${n * 80} 70% 60%);">${n}</div>`).join("")}
      </div>
    </div>`;
  const viewport = root.querySelector<HTMLElement>(".embla");
  if (viewport == null) return;
  const embla = EmblaCarousel(viewport, { loop: false, duration: 10 });
  const selected: Array<number> = [];
  embla.on("select", (api) => selected.push(api.selectedScrollSnap()));
  probe.equal("snaps", embla.scrollSnapList().length, 4);
  const settled = new Promise<void>((resolve) => {
    embla.on("settle", () => resolve());
  });
  embla.scrollNext();
  await settled;
  probe.equal("selected", embla.selectedScrollSnap(), 1);
  const second = root
    .querySelectorAll(".embla__slide")[1]
    ?.getBoundingClientRect();
  probe.near(
    "second slide in view",
    (second?.left ?? 0) - viewport.getBoundingClientRect().left,
    0,
    1,
  );
  embla.scrollTo(3, true);
  probe.equal("jump", embla.selectedScrollSnap(), 3);
  probe.equal("can scroll next", embla.canScrollNext(), false);
  embla.scrollTo(0, true);
  const container = embla.containerNode();
  const rect = viewport.getBoundingClientRect();
  const mouse = (type: string, x: number): MouseEvent =>
    new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: rect.left + x,
      clientY: rect.top + 50,
      button: 0,
      buttons: type === "mouseup" ? 0 : 1,
    });
  container.dispatchEvent(mouse("mousedown", 250));
  for (const x of [230, 200, 160, 120, 80]) {
    await new Promise((resolve) => setTimeout(resolve, 16));
    container.dispatchEvent(mouse("mousemove", x));
  }
  container.dispatchEvent(mouse("mouseup", 80));
  await probe.waitFor("swiped", () => embla.selectedScrollSnap() === 1, 5000);
  probe.ok("select events", selected.includes(1), selected);
  embla.destroy();
};

export default route;
