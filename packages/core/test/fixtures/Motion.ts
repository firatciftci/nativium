import { mount, one } from "./mount.ts";

const CSS = `
  .swatch { opacity: 1; transition: opacity 100ms linear; }
  .swatch.on { opacity: 0; }
  .spinner { animation: spin 1s linear infinite; }
  @keyframes spin { to { rotate: 360deg; } }
`;

export default function Motion(body: HTMLElement): () => void {
  const cleanup = mount(
    body,
    [
      '<button class="toggle">toggle</button>',
      '<div class="swatch">swatch</div>',
      '<div class="spinner">spin</div>',
    ],
    CSS,
  );
  one(body, ".toggle").addEventListener("click", () =>
    one(body, ".swatch").classList.toggle("on"),
  );
  return cleanup;
}
