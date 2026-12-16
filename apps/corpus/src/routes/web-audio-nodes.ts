import type { Route } from "#probe";

async function scriptRender(): Promise<Array<number>> {
  const context = new OfflineAudioContext(1, 4096, 44_100);
  const source = new ConstantSourceNode(context, { offset: 0.5 });
  const script = context.createScriptProcessor(512, 1, 1);
  script.addEventListener("audioprocess", (event) => {
    const input = event.inputBuffer.getChannelData(0);
    const output = event.outputBuffer.getChannelData(0);
    for (const [index, value] of input.entries()) output[index] = value * 2;
  });
  source.connect(script).connect(context.destination);
  source.start();
  const rendered = await context.startRendering();
  const samples = rendered.getChannelData(0);
  return [samples[0] ?? -1, samples[1023] ?? -1, samples[1024] ?? -1];
}

const PROCESSOR = `registerProcessor("double", class extends AudioWorkletProcessor {
  process(inputs, outputs) {
    const input = inputs[0];
    for (const [channel, samples] of outputs[0].entries())
      for (let index = 0; index < samples.length; index++)
        samples[index] = (input[channel]?.[index] ?? 0) * 2;
    return true;
  }
});`;

async function workletRender(): Promise<Array<number>> {
  const context = new OfflineAudioContext(1, 1024, 44_100);
  const url = URL.createObjectURL(
    new Blob([PROCESSOR], { type: "text/javascript" }),
  );
  await context.audioWorklet.addModule(url);
  const source = new ConstantSourceNode(context, { offset: 0.25 });
  const node = new AudioWorkletNode(context, "double");
  source.connect(node).connect(context.destination);
  source.start();
  const rendered = await context.startRendering();
  const samples = rendered.getChannelData(0);
  return [samples[0] ?? -1, samples[1023] ?? -1];
}

async function streamLevel(): Promise<number> {
  const context = new AudioContext();
  await context.resume();
  const destination = context.createMediaStreamDestination();
  const oscillator = new OscillatorNode(context, { frequency: 440 });
  oscillator.connect(destination);
  oscillator.start();
  const source = context.createMediaStreamSource(destination.stream);
  const analyser = new AnalyserNode(context, { fftSize: 2048 });
  source.connect(analyser);
  let level = 0;
  const started = performance.now();
  while (level < 0.1 && performance.now() - started < 5000) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    const samples = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(samples);
    let sum = 0;
    for (const sample of samples) sum += sample * sample;
    level = Math.sqrt(sum / samples.length);
  }
  oscillator.stop();
  await context.close();
  return level;
}

const route: Route = async (_root, probe) => {
  probe.equal("script processor render", await scriptRender(), [0, 0, 1]);
  probe.equal("audio worklet render", await workletRender(), [0.5, 0.5]);
  const level = await streamLevel();
  probe.ok("media stream round trip", level > 0.1, level);
};

export default route;
