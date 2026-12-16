import type { Route } from "#probe";

async function outcome(run: () => Promise<unknown>): Promise<string> {
  try {
    const value = await run();
    return value === undefined ? "undefined" : String(value);
  } catch (error) {
    return `${(error as Error).name}: ${(error as Error).message}`;
  }
}

async function close(context: OfflineAudioContext): Promise<unknown> {
  const method = Reflect.get(context, "close") as () => Promise<unknown>;
  return Reflect.apply(method, context, []);
}

const route: Route = async (_root, probe) => {
  const idle = new OfflineAudioContext(1, 128, 48_000);
  const states: Array<string> = [];
  idle.addEventListener("statechange", () => states.push(idle.state));
  const results: Array<unknown> = [
    Object.hasOwn(OfflineAudioContext.prototype, "close"),
    (Reflect.get(OfflineAudioContext.prototype, "close") as () => unknown)
      .length,
    await outcome(async () => close(idle)),
    idle.state,
    await outcome(async () => close(idle)),
    await outcome(async () => idle.startRendering()),
  ];
  const finished = new OfflineAudioContext(1, 128, 48_000);
  await finished.startRendering();
  results.push(finished.state, await outcome(async () => close(finished)));
  const long = new OfflineAudioContext(1, 48_000 * 20, 48_000);
  const rendering = long.startRendering();
  results.push(
    long.state,
    await outcome(async () => close(long)),
    long.state,
    await outcome(async () => {
      const buffer = await rendering;
      return buffer.length;
    }),
  );
  await new Promise((resolve) => setTimeout(resolve, 50));
  results.push(states);
  probe.equal("close", results, [
    true,
    0,
    "undefined",
    "closed",
    "InvalidStateError: Failed to execute 'close' on 'OfflineAudioContext': cannot close a closed offline context",
    "InvalidStateError: Failed to execute 'startRendering' on 'OfflineAudioContext': cannot call startRendering on an OfflineAudioContext in a stopped state.",
    "closed",
    "InvalidStateError: Failed to execute 'close' on 'OfflineAudioContext': cannot close a closed offline context",
    "running",
    "undefined",
    "closed",
    "AbortError: Audio context is going away",
    ["closed"],
  ]);
};

export default route;
