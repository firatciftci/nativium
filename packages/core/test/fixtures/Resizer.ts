import { mount } from "./mount.ts";
import { RESIZER_CASES } from "./resizer-cases.ts";

export default function Resizer(body: HTMLElement): () => void {
  const cleanup = mount(body, []);
  for (const item of RESIZER_CASES) {
    const area = document.createElement("textarea");
    if (item.dir != null) area.dir = item.dir;
    area.setAttribute("style", `position: absolute; ${item.style}`);
    body.append(area);
  }
  return cleanup;
}
