import { existsSync, rmSync } from "node:fs";

export async function buildRelease(
  dist: string,
  build: () => Promise<void> | void,
  say: (line: string) => void,
): Promise<void> {
  rmSync(dist, { recursive: true, force: true });
  await build();
  if (!existsSync(dist)) throw new Error(`the build left nothing in ${dist}`);
  say(`release build: ${dist} built from this tree`);
}
