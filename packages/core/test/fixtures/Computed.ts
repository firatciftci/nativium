import { mount } from "./mount.ts";

const CSS = `
  .flex { display: flex; gap: 4px; }
  .text { flex: 1; min-height: 10%; font-family: Helvetica Neue, "Inter", sans-serif; font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; }
`;

export default function Computed(body: HTMLElement): () => void {
  return mount(
    body,
    ['<div class="flex"><p class="text" style="--accent: red">Text</p></div>'],
    CSS,
  );
}
