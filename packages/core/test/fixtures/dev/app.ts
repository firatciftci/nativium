import { LABEL } from "./label.ts";

export function start(body: HTMLElement): () => void {
  const style = document.createElement("style");
  style.textContent = "h1 { font-size: 20px; }";
  document.head.append(style);
  body.innerHTML = `<main><h1>Counter</h1> <p class="count">0</p> <p class="label">${LABEL}</p> <button>+</button></main>`;
  const count = body.querySelector(".count");
  let value = 0;
  body.querySelector("button")?.addEventListener("click", () => {
    value++;
    if (count != null) count.textContent = String(value);
  });
  return () => {
    style.remove();
    body.replaceChildren();
  };
}
