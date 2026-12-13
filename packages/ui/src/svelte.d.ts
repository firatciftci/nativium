import type { HTMLAttributes } from "svelte/elements";
import type { Elements, Handlers, Properties } from "./types.ts";

type Attributes<Tag extends keyof Elements> = Omit<
  HTMLAttributes<Elements[Tag]["element"]>,
  keyof Properties<Tag> | keyof Handlers<Tag>
> &
  Properties<Tag> &
  Handlers<Tag>;

declare module "svelte/elements" {
  interface SvelteHTMLElements {
    "nv-dialog": Attributes<"nv-dialog">;
  }
}
