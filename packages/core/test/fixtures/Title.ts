import { mount, one } from "./mount.ts";

export default function Title(body: HTMLElement): () => void {
  const cleanup = mount(body, ['<button class="more">More</button>']);
  const title = document.createElement("title");
  title.textContent = "Inbox (0)";
  document.head.append(title);
  let count = 0;
  one(body, ".more").addEventListener("click", () => {
    count++;
    title.textContent = `Inbox (${count})`;
  });
  return () => {
    title.remove();
    cleanup();
  };
}
