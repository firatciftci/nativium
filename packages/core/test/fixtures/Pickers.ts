import { mount, one } from "./mount.ts";

export default function Pickers(body: HTMLElement): () => void {
  const cleanup = mount(body, [
    '<textarea id="static">multi\nline</textarea>',
    '<textarea id="dynamic"></textarea>',
    "<button>Edit</button>",
  ]);
  const dynamic = one<HTMLTextAreaElement>(body, "#dynamic");
  dynamic.value = "first";
  one(body, "button").addEventListener("click", () => {
    dynamic.value = "second";
  });
  return cleanup;
}
