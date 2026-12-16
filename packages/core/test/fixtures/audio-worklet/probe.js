(async () => {
  const log = [];
  const attempt = async (run) => {
    try {
      return await run();
    } catch (error) {
      return `${error.name}: ${error.message}`;
    }
  };
  const processors = `
class Gain extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: "gain", defaultValue: 0.5, minValue: 0, maxValue: 2 }, { name: "bias", defaultValue: 0, automationRate: "k-rate" }];
  }
  constructor(options) {
    super();
    this.frames = 0;
    this.options = options;
    this.port.onmessage = (event) => this.port.postMessage({ echo: event.data, frames: this.frames, rate: sampleRate, options: this.options });
  }
  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    for (let channel = 0; channel < output.length; channel++) {
      const source = input[channel] ?? new Float32Array(128);
      for (let index = 0; index < output[channel].length; index++) {
        const gain = parameters.gain.length === 1 ? parameters.gain[0] : parameters.gain[index];
        output[channel][index] = source[index] * gain + parameters.bias[0];
      }
    }
    if (this.frames === 0) this.port.postMessage({ first: [currentFrame, currentTime, inputs.length, input.length, outputs.length, output.length, parameters.gain.length, parameters.bias.length] });
    this.frames += 128;
    return true;
  }
}
registerProcessor("gain", Gain);
class Broken extends AudioWorkletProcessor {
  process() { throw new Error("broken"); }
}
registerProcessor("broken", Broken);
let errors = [];
for (const run of [
  () => registerProcessor("gain", Gain),
  () => registerProcessor("", Gain),
  () => registerProcessor("plain", () => {}),
  () => registerProcessor("noprocess", class extends AudioWorkletProcessor {}),
  () => registerProcessor("dup", class extends AudioWorkletProcessor { static parameterDescriptors = [{ name: "a" }, { name: "a" }]; process() { return true; } }),
  () => registerProcessor("range", class extends AudioWorkletProcessor { static parameterDescriptors = [{ name: "a", defaultValue: 5, maxValue: 1 }]; process() { return true; } }),
  () => new AudioWorkletProcessor(),
]) {
  try { run(); errors.push("ok"); } catch (error) { errors.push(error.name + ": " + error.message); }
}
registerProcessor("report", class extends AudioWorkletProcessor {
  constructor() { super(); this.port.postMessage({ errors, globals: [typeof AudioWorkletGlobalScope, typeof sampleRate, typeof currentFrame, typeof registerProcessor] }); }
  process() { return false; }
});
`;
  const url = URL.createObjectURL(
    new Blob([processors], { type: "text/javascript" }),
  );
  const offline = new OfflineAudioContext(2, 1024, 8000);
  log.push(
    typeof AudioWorklet,
    typeof AudioWorkletNode,
    typeof AudioParamMap,
    offline.audioWorklet === offline.audioWorklet,
    offline.audioWorklet instanceof Worklet,
    await attempt(() => new AudioWorkletNode(offline, "gain")),
    await attempt(() => offline.audioWorklet.addModule("http://[bad")),
  );
  await offline.audioWorklet.addModule(url);
  const report = new AudioWorkletNode(offline, "report");
  log.push(
    await new Promise((resolve) => {
      report.port.onmessage = (event) => resolve(event.data);
    }),
  );
  log.push(
    await attempt(
      () =>
        new AudioWorkletNode(offline, "gain", {
          numberOfInputs: 0,
          numberOfOutputs: 0,
        }),
    ),
    await attempt(
      () =>
        new AudioWorkletNode(offline, "gain", { outputChannelCount: [1, 2] }),
    ),
    await attempt(
      () => new AudioWorkletNode(offline, "gain", { outputChannelCount: [0] }),
    ),
    await attempt(() => new AudioWorkletNode(offline, "missing")),
  );
  const node = new AudioWorkletNode(offline, "gain", {
    outputChannelCount: [2],
    parameterData: { gain: 1.5 },
    processorOptions: { label: "x" },
  });
  const gain = node.parameters.get("gain");
  log.push([
    node.numberOfInputs,
    node.numberOfOutputs,
    node.channelCount,
    node.channelCountMode,
    node.parameters.size,
    [...node.parameters.keys()],
    gain.value,
    gain.defaultValue,
    gain.minValue,
    gain.maxValue,
    gain.automationRate,
    node.parameters.get("bias").automationRate,
    node.parameters instanceof AudioParamMap,
    node.port instanceof MessagePort,
  ]);
  const messages = [];
  node.port.onmessage = (event) => messages.push(event.data);
  const source = new ConstantSourceNode(offline, { offset: 0.25 });
  source.connect(node).connect(offline.destination);
  source.start();
  gain.setValueAtTime(2, 512 / 8000);
  const rendered = await offline.startRendering();
  const samples = [...rendered.getChannelData(0)].filter(
    (_, index) => index % 64 === 0,
  );
  log.push(samples.map((value) => Math.round(value * 1e4) / 1e4));
  node.port.postMessage("hi");
  await new Promise((resolve) => setTimeout(resolve, 300));
  log.push(messages);
  const second = new OfflineAudioContext(1, 512, 8000);
  await second.audioWorklet.addModule(url);
  const broken = new AudioWorkletNode(second, "broken");
  const errors = [];
  broken.onprocessorerror = (event) =>
    errors.push([event.type, event.constructor.name]);
  broken.connect(second.destination);
  const silent = await second.startRendering();
  log.push(errors, Math.max(...silent.getChannelData(0).map(Math.abs)));
  return JSON.stringify(log);
})();
