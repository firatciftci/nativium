import type { Load } from "./packages.ts";
import { compute, MODULES, PACKAGES } from "./packages.ts";

async function time(run: () => Promise<unknown>): Promise<number> {
  const start = performance.now();
  await run();
  return Math.round(performance.now() - start);
}

export async function bench(load: Load): Promise<Record<string, number>> {
  const times: Record<string, number> = {};
  for (const [name, url] of Object.entries(MODULES)) {
    const bytes = await load(url);
    times[`compile ${name}`] = await time(async () =>
      WebAssembly.compile(bytes),
    );
  }
  for (const [name, run] of Object.entries(PACKAGES)) {
    times[`${name} first`] = await time(async () => run(load));
    times[name] = await time(async () => run(load));
  }
  times.compute = await time(async () => compute(load, 1_000_000));
  return times;
}
