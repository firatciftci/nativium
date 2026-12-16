import type { Post } from "#api";
import { ago } from "./feed.ts";

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  ...children: Array<Node | string>
): HTMLElementTagNameMap[K] {
  const created = document.createElement(tag);
  if (className !== "") created.className = className;
  created.append(...children);
  return created;
}

function image(
  className: string,
  src: string,
  alt: string,
  width: number,
  height: number,
): HTMLImageElement {
  const img = element("img", className);
  img.src = src;
  img.alt = alt;
  img.width = width;
  img.height = height;
  return img;
}

export function post(
  item: Post,
  now: number,
  state: { isLiked: () => boolean; likes: () => number; toggle: () => void },
): HTMLElement {
  const time = element("time", "", ago(item.time, now));
  time.dateTime = item.time;
  const header = element(
    "header",
    "",
    element("span", "name", item.author.name),
    " ",
    element("span", "meta", `${item.author.handle} · `, time),
  );
  const like = element("button", "like");
  const show = (): void => {
    const isLiked = state.isLiked();
    like.classList.toggle("liked", isLiked);
    like.setAttribute("aria-pressed", String(isLiked));
    like.setAttribute("aria-label", isLiked ? "Liked" : "Like");
    like.textContent = `${isLiked ? "♥" : "♡"} ${state.likes()}`;
  };
  like.addEventListener("click", () => {
    state.toggle();
    show();
  });
  show();
  const replies = element("span", "replies", `↩ ${item.replies}`);
  replies.setAttribute("aria-label", `${item.replies} replies`);
  const content = element(
    "div",
    "content",
    header,
    " ",
    element("p", "", item.text),
  );
  if (item.image != null) {
    const photo = image(
      "photo",
      item.image.src,
      item.image.alt,
      item.image.width,
      item.image.height,
    );
    photo.loading = "lazy";
    content.append(" ", photo);
  }
  content.append(" ", element("footer", "", like, " ", replies));
  return element(
    "article",
    "post",
    image("avatar", item.author.avatar, "", 40, 40),
    " ",
    content,
  );
}
