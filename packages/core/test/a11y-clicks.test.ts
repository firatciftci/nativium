import { expect, it } from "vitest";
import { launch, walk } from "@nativium/core/headless";

function listen(): void {}

async function stop(): Promise<void> {}

it("gives a default action to what Chrome finds clickable, following mouse button listeners on the node, its ancestors, and the document", () => {
  const app = launch((target) => {
    target.innerHTML =
      '<div id="card" tabindex="0" aria-label="Card">Card</div><div role="listbox" aria-label="Picks"><div role="option">One</div></div><a id="plain">Plain</a><button disabled>Off</button>';
    return stop;
  });
  const card = document.querySelector("#card")!;
  const plain = document.querySelector<HTMLElement>("#plain")!;
  const acting = (): Array<string> =>
    [...walk(app.a11y())]
      .filter((node) => node.defaultAction === true)
      .map((node) => `${node.role} ${node.name}`);
  expect(acting()).toEqual([]);
  card.addEventListener("mousedown", listen);
  card.addEventListener("click", listen, { capture: true });
  expect(acting()).toEqual(["generic Card"]);
  card.removeEventListener("mousedown", listen);
  expect(acting()).toEqual(["generic Card"]);
  card.removeEventListener("click", listen, { capture: true });
  expect(acting()).toEqual([]);
  Reflect.set(plain, "onclick", listen);
  expect(acting()).toEqual(["link Plain"]);
  Reflect.set(plain, "onclick", null);
  document.addEventListener("click", listen);
  expect(acting()).toEqual(["option One", "button Off"]);
  document.removeEventListener("click", listen);
  addEventListener("mouseup", listen);
  expect(acting()).toEqual(["option One", "button Off"]);
  removeEventListener("mouseup", listen);
  expect(acting()).toEqual([]);
});
