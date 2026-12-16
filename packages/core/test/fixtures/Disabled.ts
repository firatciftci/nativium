import { mount, one, show } from "./mount.ts";

export default function Disabled(body: HTMLElement): () => void {
  const cleanup = mount(body, [
    '<button class="target" disabled>0</button>',
    '<button class="toggle">toggle</button>',
  ]);
  const target = one<HTMLButtonElement>(body, ".target");
  let clicks = 0;
  target.addEventListener("click", () => {
    clicks++;
    show(target, clicks);
  });
  one(body, ".toggle").addEventListener("click", () => {
    target.disabled = !target.disabled;
  });
  return cleanup;
}
