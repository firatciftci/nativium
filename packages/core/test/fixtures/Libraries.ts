import "./lit-counter.ts";
import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/input/input.js";
import "@awesome.me/webawesome/dist/components/dialog/dialog.js";
import { mount, one, show } from "./mount.ts";

export default function Libraries(body: HTMLElement): () => void {
  const cleanup = mount(body, [
    '<lit-counter class="counter"><span class="label">Lit</span></lit-counter>',
    '<p class="counted">0</p>',
    '<wa-button class="open" variant="brand">Open</wa-button>',
    '<p class="clicks">0</p>',
    '<wa-input class="name" label="Name"></wa-input>',
    '<p class="typed"></p>',
    '<wa-dialog class="dialog" label="Hello"><p class="body">Inside</p></wa-dialog>',
  ]);
  let clicks = 0;
  one(body, ".counter").addEventListener("counted", (event) =>
    show(one(body, ".counted"), (event as CustomEvent<number>).detail),
  );
  one(body, ".open").addEventListener("click", () => {
    clicks++;
    show(one(body, ".clicks"), clicks);
  });
  const name = one<HTMLElement & { value: string }>(body, ".name");
  name.addEventListener("input", () => show(one(body, ".typed"), name.value));
  return cleanup;
}
