import { render } from "@nativium/svelte/headless";
import { afterEach, expect, it, vi } from "vitest";
import type { Simulation } from "./simulate.ts";
import Counter from "./fixtures/Counter.svelte";
import { expectReplay, seeds, simulate, trace } from "./simulate.ts";

afterEach(() => {
  vi.unstubAllEnvs();
});

async function race(
  { advance }: Simulation,
  order: Array<string>,
): Promise<void> {
  const app = render(Counter);
  const list = document.createElement("ol");
  document.body.append(list);
  const note = (text: string) => (): void => {
    const item = document.createElement("li");
    item.textContent = text;
    list.append(item);
    order.push(text);
  };
  setTimeout(note("ten"), 10);
  await advance(5);
  setTimeout(note("five"), 5);
  await advance(10);
  list.remove();
  await app.destroy();
}

async function failureOf(run: Promise<unknown>): Promise<string> {
  try {
    await run;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return "";
}

async function outcomes(): Promise<Map<string, Array<number>>> {
  const found = new Map<string, Array<number>>();
  for (const seed of seeds(20)) {
    const order: Array<string> = [];
    await trace(seed, async (simulation) => race(simulation, order));
    const key = order.join(" ");
    found.set(key, [...(found.get(key) ?? []), seed]);
  }
  return found;
}

it("orders timers due at the same instant by the seed and replays a failing seed", async () => {
  const found = await outcomes();
  expect([...found.keys()].toSorted((a, b) => a.localeCompare(b))).toEqual([
    "five ten",
    "ten five",
  ]);
  const [failing = 0] = found.get("five ten") ?? [];
  const checked = async (simulation: Simulation): Promise<void> => {
    const order: Array<string> = [];
    await race(simulation, order);
    expect(order).toEqual(["ten", "five"]);
  };
  const message = await failureOf(trace(failing, checked));
  expect(message).toContain(`NATIVIUM_SEED=${failing}`);
  await expect(trace(failing, checked)).rejects.toThrow(message);
  vi.stubEnv("NATIVIUM_SEED", String(failing));
  await expect(simulate(seeds(50), checked)).rejects.toThrow(message);
});

it("keeps timers set at the same moment with the same delay in call order", async () => {
  const runs: Array<string> = [];
  await simulate(seeds(20), async ({ advance }) => {
    const order: Array<number> = [];
    for (const index of [1, 2, 3, 4])
      setTimeout(() => {
        order.push(index);
      }, 10);
    setImmediate(() => {
      order.push(0);
    });
    await advance(10);
    runs.push(order.join(" "));
  });
  expect(new Set(runs)).toEqual(new Set(["0 1 2 3 4"]));
});

it("gives a seed the same hash on every run and tells the orders apart", async () => {
  const found = await outcomes();
  const hashes = new Map<string, string>();
  for (const [key, [seed = 0]] of found)
    hashes.set(
      key,
      await expectReplay(seed, async (simulation) => race(simulation, [])),
    );
  expect(hashes.get("ten five")).not.toBe(hashes.get("five ten"));
});

it("draws time and entropy from the seed and restores them on a throw", async () => {
  const globals = (): Array<unknown> => [
    Math.random,
    Date,
    setTimeout,
    Reflect.get(crypto, "getRandomValues"),
  ];
  const before = globals();
  const draws: Array<string> = [];
  const draw = (): void => {
    draws.push(
      [
        Math.random(),
        crypto.randomUUID(),
        crypto.getRandomValues(new Uint8Array(4)).join(","),
        Date.now(),
        performance.now(),
      ].join(" "),
    );
  };
  await simulate([7, 7, 8], draw);
  expect(draws[0]).toBe(draws[1]);
  expect(draws[0]).not.toBe(draws[2]);
  await expect(
    trace(9, () => {
      throw new Error("broken");
    }),
  ).rejects.toThrow("broken\nreplay with NATIVIUM_SEED=9");
  expect(globals()).toEqual(before);
});
