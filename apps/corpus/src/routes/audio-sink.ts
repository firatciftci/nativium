import type { Route } from "#probe";

async function outcome(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
    return "ok";
  } catch (error) {
    return `${(error as Error).name}: ${(error as Error).message}`;
  }
}

function sinkOf(context: AudioContext): string {
  const sink: unknown = Reflect.get(context, "sinkId");
  return typeof sink === "string"
    ? sink
    : `${String(sink)} ${String(Reflect.get(sink as object, "type"))}`;
}

const route: Route = async (_root, probe) => {
  const context = new AudioContext();
  await context.resume();
  const stats: unknown = Reflect.get(context, "playbackStats");
  const json = Reflect.apply(
    Reflect.get(stats as object, "toJSON") as () => unknown,
    stats,
    [],
  );
  probe.equal(
    "shape",
    [
      sinkOf(context),
      Reflect.get(context, "onsinkchange"),
      String(stats),
      Reflect.get(context, "playbackStats") === stats,
      Object.entries(json as object).map(([key, value]) => [key, typeof value]),
      Reflect.apply(
        Reflect.get(stats as object, "resetLatency") as () => unknown,
        stats,
        [],
      ),
      typeof Reflect.get(globalThis, "AudioSinkInfo"),
      typeof Reflect.get(globalThis, "AudioPlaybackStats"),
    ],
    [
      "",
      null,
      "[object AudioPlaybackStats]",
      true,
      [
        ["underrunDuration", "number"],
        ["underrunEvents", "number"],
        ["totalDuration", "number"],
        ["averageLatency", "number"],
        ["minimumLatency", "number"],
        ["maximumLatency", "number"],
      ],
      undefined,
      "function",
      "function",
    ],
  );
  const changes: Array<string> = [];
  context.addEventListener("sinkchange", () => changes.push(sinkOf(context)));
  const setSinkId = Reflect.get(context, "setSinkId") as (
    ...args: Array<unknown>
  ) => Promise<undefined>;
  const results = [
    await outcome(async () => Reflect.apply(setSinkId, context, [""])),
    await outcome(async () => Reflect.apply(setSinkId, context, [])),
    await outcome(async () => Reflect.apply(setSinkId, context, ["bogus"])),
    await outcome(async () =>
      Reflect.apply(setSinkId, context, [{ type: "x" }]),
    ),
    await outcome(async () => Reflect.apply(setSinkId, context, [{}])),
    await outcome(async () =>
      Reflect.apply(setSinkId, context, [{ type: "none" }]),
    ),
    sinkOf(context),
    context.state,
    await outcome(async () => Reflect.apply(setSinkId, context, [""])),
  ];
  await new Promise((resolve) => setTimeout(resolve, 50));
  probe.equal(
    "setSinkId",
    [...results, changes],
    [
      "ok",
      "TypeError: Failed to execute 'setSinkId' on 'AudioContext': 1 argument required, but only 0 present.",
      "NotFoundError: AudioContext.setSinkId(): failed: the device bogus is not found.",
      "TypeError: Failed to execute 'setSinkId' on 'AudioContext': Failed to read the 'type' property from 'AudioSinkOptions': The provided value 'x' is not a valid enum value of type AudioSinkType.",
      "TypeError: Failed to execute 'setSinkId' on 'AudioContext': Failed to read the 'type' property from 'AudioSinkOptions': Required member is undefined.",
      "ok",
      "[object AudioSinkInfo] none",
      "running",
      "ok",
      ["", "[object AudioSinkInfo] none", ""],
    ],
  );
  await context.close();
  probe.equal(
    "closed",
    [
      await outcome(async () => Reflect.apply(setSinkId, context, [""])),
      typeof Reflect.get(new OfflineAudioContext(1, 1, 44_100), "setSinkId"),
    ],
    [
      "InvalidStateError: Cannot proceed setSinkId on a closed AudioContext.",
      "undefined",
    ],
  );
};

export default route;
