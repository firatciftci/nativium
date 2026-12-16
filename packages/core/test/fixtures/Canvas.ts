import { mount } from "./mount.ts";

export default function Canvas(body: HTMLElement): () => void {
  return mount(body, ['<canvas id="board" width="100" height="50"></canvas>']);
}
