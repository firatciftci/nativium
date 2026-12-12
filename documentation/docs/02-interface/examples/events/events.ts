import "./events.css";

const button = document.querySelector("button")!;
const list = document.querySelector("ol")!;

function log(event: Event): void {
  if (event.type === "pointerdown") list.replaceChildren();
  const item = document.createElement("li");
  item.textContent = event.type;
  item.dataset.kind = event.constructor.name;
  list.append(item);
}

for (const type of [
  "pointerdown",
  "touchstart",
  "pointerup",
  "touchend",
  "mousedown",
  "mouseup",
  "click",
])
  button.addEventListener(type, log, { passive: true });
