import { staleSources } from "./binding.ts";

export default function setup(): void {
  const stale = staleSources();
  if (stale.length > 0)
    throw new Error(
      `the Node binding is older than ${stale.join(", ")}: run pnpm build:node first`,
    );
}
