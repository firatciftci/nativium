import type { HTMLAttributes } from "preact";
import type { Elements, Handlers, Properties } from "./types.ts";

type Attributes<Tag extends keyof Elements> = Omit<
  HTMLAttributes<Elements[Tag]["element"]>,
  keyof Properties<Tag> | keyof Handlers<Tag>
> &
  Properties<Tag> &
  Handlers<Tag>;

declare module "preact" {
  namespace JSX {
    interface IntrinsicElements {
      "nv-dialog": Attributes<"nv-dialog">;
    }
  }
}
