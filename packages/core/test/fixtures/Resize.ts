import { mount, one, show } from "./mount.ts";

export default function Resize(body: HTMLElement): () => void {
  const cleanup = mount(body, ["<p></p>"]);
  const line = one(body, "p");
  let events = 0;
  const update = (): void => show(line, `${innerWidth} ${events}`);
  const resized = (): void => {
    events++;
    update();
  };
  update();
  addEventListener("resize", resized);
  return () => {
    removeEventListener("resize", resized);
    cleanup();
  };
}
