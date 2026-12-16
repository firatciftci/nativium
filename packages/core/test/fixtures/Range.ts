import { mount, one, show } from "./mount.ts";

export default function Range(body: HTMLElement): () => void {
  const cleanup = mount(body, [
    '<div><input name="plain" type="range"></div>',
    '<div><input name="stepped" type="range" max="10" step="5"></div>',
    '<div><input name="rtl" type="range" dir="rtl"></div>',
    '<div><input name="padded" type="range" style="padding: 0 10px; width: 133px"></div>',
    '<div><input name="off" type="range" disabled></div>',
    '<div><input name="guarded" type="range"></div>',
    '<p class="log"></p>',
  ]);
  const log: Array<string> = [];
  for (const input of body.querySelectorAll<HTMLInputElement>("input"))
    for (const type of ["input", "change"])
      input.addEventListener(type, () => {
        log.push(`${input.name}:${type}:${input.value}`);
        show(one(body, ".log"), log.join(" "));
      });
  one(body, '[name="guarded"]').addEventListener("touchstart", (event) =>
    event.preventDefault(),
  );
  return cleanup;
}
