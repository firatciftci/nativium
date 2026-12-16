import "./app.css";

export default function app(body: HTMLElement): () => void {
  body.innerHTML = `<main><h1>Counter</h1> <p class="count">0</p> <div class="actions"><button class="secondary">−</button> <button class="plus">+</button></div> <button class="reset" disabled>Reset</button></main>`;
  const count = body.querySelector(".count");
  const reset = body.querySelector<HTMLButtonElement>(".reset");
  let value = 0;
  const set = (next: number): void => {
    value = next;
    if (count != null) count.textContent = String(value);
    if (reset != null) reset.disabled = value === 0;
  };
  body
    .querySelector(".secondary")
    ?.addEventListener("click", () => set(value - 1));
  body.querySelector(".plus")?.addEventListener("click", () => set(value + 1));
  reset?.addEventListener("click", () => set(0));
  return () => body.replaceChildren();
}
