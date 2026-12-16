import "./app.css";
import { Feed } from "./feed.ts";
import { post } from "./post.ts";

function status(...children: Array<Node | string>): HTMLElement {
  const element = document.createElement("p");
  element.className = "status";
  element.append(...children);
  return element;
}

export default function app(body: HTMLElement): () => void {
  const now = Date.now();
  const heading = document.createElement("h1");
  heading.textContent = "Feed";
  const list = document.createElement("ol");
  const empty = status("No posts yet.");
  let tail: HTMLElement = status();
  let observer: IntersectionObserver | null = null;
  const main = document.createElement("main");
  main.append(heading, " ", list, " ", tail);
  body.replaceChildren(main);
  let shown = 0;
  let state = "";
  const feed = new Feed(update);

  function loading(): HTMLElement {
    const sentinel = status("Loading posts…");
    observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void feed.load();
      },
      { rootMargin: "800px" },
    );
    observer.observe(sentinel);
    return sentinel;
  }

  function failed(): HTMLElement {
    const box = document.createElement("div");
    box.className = "status";
    const message = document.createElement("p");
    message.textContent = "Couldn't load more posts.";
    const retry = document.createElement("button");
    retry.textContent = "Try again";
    retry.addEventListener("click", () => void feed.load());
    box.append(message, " ", retry);
    return box;
  }

  function update(): void {
    for (const item of feed.posts.slice(shown)) {
      const entry = document.createElement("li");
      entry.append(
        post(item, now, {
          isLiked: () => feed.isLiked(item),
          likes: () => feed.likes(item),
          toggle: () => feed.toggle(item),
        }),
      );
      list.append(entry);
    }
    const isEmpty = feed.next == null && feed.posts.length === 0;
    if (isEmpty && !empty.isConnected) heading.after(" ", empty);
    const next =
      feed.error == null
        ? feed.next == null
          ? "done"
          : `loading ${feed.posts.length}`
        : "error";
    if (next === state && shown === feed.posts.length) return;
    shown = feed.posts.length;
    state = next;
    observer?.disconnect();
    observer = null;
    const replacement =
      feed.error == null
        ? feed.next == null
          ? status("You're all caught up.")
          : loading()
        : failed();
    tail.replaceWith(replacement);
    tail = replacement;
  }

  update();
  return () => {
    observer?.disconnect();
    body.replaceChildren();
  };
}
