import type { Post } from "#api";

const LIKED = "liked";

function loadLiked(): Array<number> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(LIKED) ?? "[]");
    return Array.isArray(parsed)
      ? parsed.filter((id): id is number => typeof id === "number")
      : [];
  } catch {
    return [];
  }
}

export class Feed {
  posts: Array<Post> = [];
  next: number | null = 0;
  isLoading = false;
  error: string | null = null;
  readonly liked = new Set(loadLiked());
  readonly changed: () => void;

  constructor(changed: () => void) {
    this.changed = changed;
  }

  async load(): Promise<void> {
    if (this.isLoading || this.next == null) return;
    this.isLoading = true;
    this.error = null;
    this.changed();
    try {
      const response = await fetch(`/api/posts/${this.next}.json`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const page = (await response.json()) as {
        posts: Array<Post>;
        next: number | null;
      };
      this.posts.push(...page.posts);
      this.next = page.next;
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error);
    } finally {
      this.isLoading = false;
      this.changed();
    }
  }

  isLiked(post: Post): boolean {
    return this.liked.has(post.id);
  }

  likes(post: Post): number {
    return post.likes + (this.isLiked(post) ? 1 : 0);
  }

  toggle(post: Post): void {
    if (this.liked.has(post.id)) this.liked.delete(post.id);
    else this.liked.add(post.id);
    localStorage.setItem(LIKED, JSON.stringify([...this.liked]));
  }
}

const UNITS: Array<[number, string]> = [
  [365 * 24 * 60, "y"],
  [7 * 24 * 60, "w"],
  [24 * 60, "d"],
  [60, "h"],
  [1, "m"],
];

export function ago(time: string, now: number): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(time)) / 60_000));
  for (const [size, unit] of UNITS) {
    if (minutes >= size) return `${Math.floor(minutes / size)}${unit}`;
  }
  return "now";
}
