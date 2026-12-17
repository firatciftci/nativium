import type { Route } from "#probe";

const RATE = 48_000;

function toneURL(): string {
  const frames = RATE * 4;
  const data = new DataView(new ArrayBuffer(44 + frames * 4));
  const text = (at: number, value: string): void => {
    for (const [index, character] of [...value].entries())
      data.setUint8(at + index, character.codePointAt(0) ?? 0);
  };
  text(0, "RIFF");
  data.setUint32(4, 36 + frames * 4, true);
  text(8, "WAVE");
  text(12, "fmt ");
  data.setUint32(16, 16, true);
  data.setUint16(20, 1, true);
  data.setUint16(22, 2, true);
  data.setUint32(24, RATE, true);
  data.setUint32(28, RATE * 4, true);
  data.setUint16(32, 4, true);
  data.setUint16(34, 16, true);
  text(36, "data");
  data.setUint32(40, frames * 4, true);
  for (let index = 0; index < frames; index += 1)
    data.setInt16(
      44 + index * 4,
      Math.round(Math.sin((2 * Math.PI * 440 * index) / RATE) * 16_000),
      true,
    );
  return URL.createObjectURL(new Blob([data.buffer], { type: "audio/wav" }));
}

function attempt(run: () => unknown): unknown {
  try {
    return run();
  } catch (error) {
    return `${(error as Error).name}: ${(error as Error).message}`;
  }
}

function level(analyser: AnalyserNode): number {
  const samples = new Float32Array(analyser.fftSize);
  analyser.getFloatTimeDomainData(samples);
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return Math.round(Math.sqrt(sum / samples.length) * 10) / 10;
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 300));
}

const route: Route = async (_root, probe) => {
  const context = new AudioContext();
  await context.resume();
  const audio = new Audio(toneURL());
  const node = context.createMediaElementSource(audio);
  probe.equal(
    "shape",
    [
      node.numberOfInputs,
      node.numberOfOutputs,
      node.channelCount,
      node.channelCountMode,
      node.channelInterpretation,
      node.mediaElement === audio,
      String(node),
    ],
    [0, 1, 2, "max", "speakers", true, "[object MediaElementAudioSourceNode]"],
  );
  probe.equal(
    "errors",
    [
      attempt(() => context.createMediaElementSource(audio)),
      attempt(
        () => new MediaElementAudioSourceNode(context, { mediaElement: audio }),
      ),
      attempt(
        () =>
          new MediaElementAudioSourceNode(
            context,
            {} as MediaElementAudioSourceOptions,
          ),
      ),
      attempt(() =>
        Reflect.construct(MediaElementAudioSourceNode, [
          new OfflineAudioContext(1, 1, 44_100),
          { mediaElement: new Audio() },
        ]),
      ),
      attempt(() =>
        Reflect.apply(
          Reflect.get(context, "createMediaElementSource") as () => unknown,
          context,
          [{}],
        ),
      ),
      typeof Reflect.get(
        new OfflineAudioContext(1, 1, 44_100),
        "createMediaElementSource",
      ),
    ],
    [
      "InvalidStateError: Failed to execute 'createMediaElementSource' on 'AudioContext': HTMLMediaElement already connected previously to a different MediaElementSourceNode.",
      "InvalidStateError: Failed to construct 'MediaElementAudioSourceNode': HTMLMediaElement already connected previously to a different MediaElementSourceNode.",
      "TypeError: Failed to construct 'MediaElementAudioSourceNode': Failed to read the 'mediaElement' property from 'MediaElementAudioSourceOptions': Required member is undefined.",
      "TypeError: Failed to construct 'MediaElementAudioSourceNode': parameter 1 is not of type 'AudioContext'.",
      "TypeError: Failed to execute 'createMediaElementSource' on 'AudioContext': parameter 1 is not of type 'HTMLMediaElement'.",
      "undefined",
    ],
  );
  const splitter = context.createChannelSplitter(2);
  const left = new AnalyserNode(context, { fftSize: 2048 });
  const right = new AnalyserNode(context, { fftSize: 2048 });
  node.connect(splitter);
  splitter.connect(left, 0);
  splitter.connect(right, 1);
  await audio.play();
  await probe.waitFor("playing", () => level(left) > 0.2, 3000);
  const levels: Array<unknown> = [["full", level(left), level(right)]];
  audio.volume = 0.5;
  await settle();
  levels.push(["half", level(left), level(right)]);
  audio.muted = true;
  await settle();
  levels.push(["muted", level(left), level(right)]);
  audio.muted = false;
  audio.pause();
  await settle();
  levels.push(["paused", level(left), level(right)]);
  probe.equal("levels", levels, [
    ["full", 0.3, 0],
    ["half", 0.2, 0],
    ["muted", 0, 0],
    ["paused", 0, 0],
  ]);
  const source = new AudioContext();
  await source.resume();
  const tone = new OscillatorNode(source);
  const destination = source.createMediaStreamDestination();
  tone.connect(destination);
  tone.start();
  const streamed = new Audio();
  streamed.srcObject = destination.stream;
  const meter = new AnalyserNode(context, { fftSize: 2048 });
  context.createMediaElementSource(streamed).connect(meter);
  await streamed.play();
  await new Promise((resolve) => setTimeout(resolve, 1500));
  const streamLevels: Array<unknown> = [["full", level(meter)]];
  streamed.volume = 0.5;
  await settle();
  streamLevels.push(["half", level(meter)]);
  streamed.pause();
  await settle();
  streamLevels.push(["paused", level(meter)]);
  probe.equal("stream", streamLevels, [
    ["full", 0],
    ["half", 0],
    ["paused", 0],
  ]);
  await source.close();
  await context.close();
};

export default route;
