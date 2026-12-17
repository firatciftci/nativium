import { mount } from "./mount.ts";

export default function Media(body: HTMLElement): () => void {
  return mount(body, [
    '<video id="clip" muted autoplay controls playsinline poster="poster.jpg"></video>',
    '<canvas id="frame" width="32" height="18"></canvas>',
  ]);
}
