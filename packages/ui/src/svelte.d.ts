import type { HTMLAttributes } from "svelte/elements";
import type { Elements, Handlers, Properties } from "./types.ts";

type Attributes<Tag extends keyof Elements> = Omit<
  HTMLAttributes<Elements[Tag]["element"]>,
  keyof Properties<Tag> | keyof Handlers<Tag>
> &
  Properties<Tag> &
  Handlers<Tag>;

type Tags = { [Tag in keyof Elements]: Attributes<Tag> };

declare module "svelte/elements" {
  interface SvelteHTMLElements extends Tags {}
}
