import { mount, one } from "./mount.ts";

const CSS = `
  ul { list-style: none; margin: 0; padding: 0; }
  article { display: flex; flex-direction: column; gap: 4px; padding: 8px; }
  .liked { color: crimson; }
`;

function post(index: number): string {
  return `<li><article><header><strong>Author ${index}</strong> <span>@author${index}</span></header> <p>Post number ${index} has a few words that wrap across lines.</p> <footer><button class="like" data-index="${index}">Like ${index}</button></footer></article></li>`;
}

export default function Posts(body: HTMLElement): () => void {
  const cleanup = mount(
    body,
    ['<main><button class="more">More</button> <ul></ul></main>'],
    CSS,
  );
  const list = one(body, "ul");
  let count = 0;
  const grow = (to: number): void => {
    const items: Array<string> = [];
    for (; count < to; count++) items.push(post(count));
    list.insertAdjacentHTML("beforeend", items.join(""));
  };
  grow(20);
  one(body, ".more").addEventListener("click", () => grow(count + 200));
  list.addEventListener("click", (event) => {
    const button = (event.target as Element).closest<HTMLElement>(".like");
    if (button == null) return;
    const isLiked = button.classList.toggle("liked");
    button.textContent = `${isLiked ? "Liked" : "Like"} ${button.dataset.index}`;
  });
  return cleanup;
}
