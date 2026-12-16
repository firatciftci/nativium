import { mount, one, show } from "./mount.ts";

const CSS = `
  main { display: flex; flex-direction: column; align-items: center; gap: 12px; padding: 24px; }
  h1 { margin: 0; font-size: 32px; }
  button { padding: 8px 16px; font-size: 16px; border-radius: 8px; &:active { opacity: 0.5; } }
`;

export default function Counter(body: HTMLElement): () => void {
  const cleanup = mount(
    body,
    ["<main><h1>Counter</h1> <button>Count: 0</button></main>"],
    CSS,
  );
  const button = one(body, "button");
  let count = 0;
  button.addEventListener("click", () => {
    count++;
    show(button, `Count: ${count}`);
  });
  return cleanup;
}
