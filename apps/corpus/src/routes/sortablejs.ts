import Sortable from "sortablejs";
import type { Route } from "#probe";

const route: Route = async (root, probe) => {
  root.innerHTML = `<ul class="list" style="list-style: none; margin: 0; padding: 0; width: 200px;">${["A", "B", "C", "D"].map((name) => `<li style="height: 40px; border: 1px solid #ccc; box-sizing: border-box;">${name}</li>`).join("")}</ul>`;
  const list = root.querySelector<HTMLElement>(".list");
  if (list == null) return;
  const ends: Array<[number | undefined, number | undefined]> = [];
  const sortable = Sortable.create(list, {
    animation: 0,
    forceFallback: true,
    fallbackTolerance: 0,
    onEnd: (event) => ends.push([event.oldIndex, event.newIndex]),
  });
  const order = (): string =>
    [...list.children].map((item) => item.textContent).join("");
  probe.equal("initial", order(), "ABCD");
  const first = list.children[0] as HTMLElement;
  const rect = first.getBoundingClientRect();
  const at = (y: number): { clientX: number; clientY: number } => ({
    clientX: rect.left + 50,
    clientY: rect.top + y,
  });
  const init = (type: string, y: number): PointerEvent =>
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      ...at(y),
      pointerId: 3,
      pointerType: "mouse",
      isPrimary: true,
      button: 0,
      buttons: type === "pointerup" ? 0 : 1,
    });
  first.dispatchEvent(init("pointerdown", 20));
  first.dispatchEvent(
    new MouseEvent("mousedown", {
      bubbles: true,
      cancelable: true,
      ...at(20),
      button: 0,
      buttons: 1,
    }),
  );
  await new Promise((resolve) => setTimeout(resolve, 30));
  for (const y of [30, 60, 90, 100]) {
    document.dispatchEvent(init("pointermove", y));
    document.dispatchEvent(
      new MouseEvent("mousemove", {
        bubbles: true,
        cancelable: true,
        ...at(y),
        buttons: 1,
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  document.dispatchEvent(init("pointerup", 100));
  document.dispatchEvent(
    new MouseEvent("mouseup", {
      bubbles: true,
      cancelable: true,
      ...at(100),
      button: 0,
    }),
  );
  await probe.waitFor("drop", () => ends.length > 0);
  probe.equal("order after drag", order(), "BCAD");
  probe.equal("onEnd indexes", ends, [[0, 2]]);
  probe.equal("toArray", sortable.toArray().length, 4);
  sortable.destroy();
};

export default route;
