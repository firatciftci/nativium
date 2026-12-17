import Swiper from "swiper";
import { Navigation, Pagination } from "swiper/modules";
import type { Route } from "#probe";
import "swiper/css";
import "swiper/css/pagination";

const route: Route = async (root, probe) => {
  root.innerHTML = `
    <div class="swiper" style="width: 300px; height: 120px;">
      <div class="swiper-wrapper">
        ${[1, 2, 3].map((n) => `<div class="swiper-slide" style="background: hsl(${n * 90} 70% 60%);">Slide ${n}</div>`).join("")}
      </div>
      <div class="swiper-pagination"></div>
      <button class="swiper-button-next">next</button>
    </div>`;
  const element = root.querySelector<HTMLElement>(".swiper");
  if (element == null) return;
  const changes: Array<number> = [];
  const swiper = new Swiper(element, {
    modules: [Navigation, Pagination],
    speed: 50,
    pagination: { el: ".swiper-pagination", clickable: true },
    navigation: { nextEl: ".swiper-button-next" },
    on: { slideChange: (instance) => changes.push(instance.activeIndex) },
  });
  probe.equal(
    "bullets",
    root.querySelectorAll(".swiper-pagination-bullet").length,
    3,
  );
  probe.equal("width", swiper.width, 300);
  swiper.slideNext();
  await new Promise<void>((resolve) =>
    swiper.once("transitionEnd", () => resolve()),
  );
  probe.equal("active", swiper.activeIndex, 1);
  probe.equal("translate", swiper.translate, -300);
  probe.ok(
    "active bullet",
    root
      .querySelectorAll(".swiper-pagination-bullet")[1]
      ?.classList.contains("swiper-pagination-bullet-active") === true,
  );
  root.querySelector<HTMLElement>(".swiper-button-next")?.click();
  await probe.waitFor("navigation click", () => swiper.activeIndex === 2);
  swiper.slideTo(0, 0);
  const wrapper = root.querySelector<HTMLElement>(".swiper-wrapper");
  const rect = element.getBoundingClientRect();
  const touch = (type: string, x: number): PointerEvent =>
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: rect.left + x,
      clientY: rect.top + 60,
      pointerId: 2,
      pointerType: "touch",
      isPrimary: true,
      button: 0,
      buttons: type === "pointerup" ? 0 : 1,
    });
  wrapper?.dispatchEvent(touch("pointerdown", 250));
  for (const x of [230, 190, 140, 90, 40]) {
    await new Promise((resolve) => setTimeout(resolve, 16));
    document.dispatchEvent(touch("pointermove", x));
  }
  document.dispatchEvent(touch("pointerup", 40));
  await probe.waitFor("swiped", () => swiper.activeIndex === 1, 5000);
  probe.equal("slide changes", changes.slice(0, 2), [1, 2]);
  swiper.destroy();
};

export default route;
