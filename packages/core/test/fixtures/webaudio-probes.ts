export async function surface(): Promise<unknown> {
  const log: Array<unknown> = [];
  const attempt = (run: () => unknown): unknown => {
    try {
      return run();
    } catch (error) {
      return `${(error as Error).name}: ${(error as Error).message}`;
    }
  };
  const settle = async (promise: Promise<unknown>): Promise<unknown> => {
    try {
      return await promise;
    } catch (error) {
      return `${(error as Error).name}: ${(error as Error).message}`;
    }
  };
  const round = (value: number): number => Math.round(value * 1e6) / 1e6;
  const context = new OfflineAudioContext(2, 4410, 44_100);
  log.push(
    [context.state, context.sampleRate, context.length, context.currentTime],
    [context.destination.channelCount, context.destination.maxChannelCount],
    [
      context.destination.numberOfInputs,
      context.destination.numberOfOutputs,
      context.destination.channelCountMode,
      context.destination.channelInterpretation,
    ],
  );
  for (const run of [
    () => new OfflineAudioContext(0, 1, 44_100),
    () => new OfflineAudioContext(33, 1, 44_100),
    () => new OfflineAudioContext(1, 0, 44_100),
    () => new OfflineAudioContext(1, 1, 2000),
    () => new OfflineAudioContext(1, 1, 800_000),
    () => new OfflineAudioContext({ length: 10, sampleRate: 8000 }).length,
    (): unknown => Reflect.construct(OfflineAudioContext, []),
    (): unknown => Reflect.construct(OfflineAudioContext, [1, 2]),
    (): unknown => Reflect.construct(AudioNode, []),
    (): unknown => Reflect.construct(AudioParam, []),
  ])
    log.push(attempt(run));
  const gain = context.createGain();
  log.push([
    gain.numberOfInputs,
    gain.numberOfOutputs,
    gain.channelCount,
    gain.channelCountMode,
    gain.channelInterpretation,
    gain.gain.value,
    gain.gain.defaultValue,
    gain.gain.minValue,
    gain.gain.maxValue,
    gain.gain.automationRate,
  ]);
  gain.gain.value = 0.3;
  log.push(gain.gain.value);
  log.push(attempt(() => (gain.channelCount = 0)));
  log.push(attempt(() => (gain.channelCount = 40)));
  gain.channelCountMode = "bogus" as ChannelCountMode;
  log.push(gain.channelCountMode);
  const oscillator = context.createOscillator();
  log.push([
    oscillator.type,
    oscillator.frequency.value,
    oscillator.frequency.maxValue,
    oscillator.frequency.minValue,
    oscillator.detune.maxValue,
    oscillator.numberOfInputs,
  ]);
  log.push(attempt(() => (oscillator.type = "custom")));
  log.push(attempt(() => oscillator.stop()));
  log.push(attempt(() => oscillator.start(-1)));
  oscillator.start();
  log.push(attempt(() => oscillator.start()));
  log.push(attempt(() => oscillator.connect(gain, 1)));
  log.push(attempt(() => oscillator.connect(gain, 0, 3)));
  log.push(oscillator.connect(gain) === gain);
  log.push(oscillator.connect(gain.gain) === undefined);
  log.push(attempt(() => oscillator.disconnect(context.destination)));
  log.push(attempt(() => oscillator.disconnect(gain, 0, 0)));
  log.push(attempt(() => oscillator.disconnect(gain, 0, 0)));
  log.push(attempt(() => oscillator.disconnect(3)));
  const other = new OfflineAudioContext(1, 128, 44_100);
  log.push(attempt(() => oscillator.connect(other.destination)));
  const biquad = new BiquadFilterNode(context, { type: "highpass", Q: 2 });
  log.push([
    biquad.type,
    biquad.Q.value,
    biquad.frequency.value,
    biquad.frequency.maxValue,
    biquad.gain.maxValue,
  ]);
  log.push(
    attempt(
      () => new BiquadFilterNode(context, { type: "nope" as BiquadFilterType }),
    ),
  );
  log.push(attempt(() => Reflect.construct(GainNode, [])));
  log.push(attempt(() => Reflect.construct(GainNode, [{}])));
  log.push(attempt(() => new GainNode(context, { gain: NaN })));
  const buffer = context.createBuffer(2, 100, 22_050);
  log.push([
    buffer.length,
    buffer.numberOfChannels,
    buffer.sampleRate,
    round(buffer.duration),
  ]);
  log.push(attempt(() => buffer.getChannelData(2)));
  log.push(attempt(() => context.createBuffer(0, 100, 22_050)));
  log.push(attempt(() => new AudioBuffer({ length: 0, sampleRate: 8000 })));
  log.push(attempt(() => Reflect.construct(AudioBuffer, [{ length: 1 }])));
  buffer.copyToChannel(new Float32Array([1, 2, 3]), 1, 98);
  const copied = new Float32Array(4);
  buffer.copyFromChannel(copied, 1, 97);
  log.push([...copied]);
  log.push(attempt(() => buffer.copyFromChannel(copied, 5)));
  const source = context.createBufferSource();
  log.push([
    source.buffer,
    source.loop,
    source.playbackRate.automationRate,
    source.detune.value,
  ]);
  log.push(attempt(() => (source.playbackRate.automationRate = "a-rate")));
  source.buffer = buffer;
  log.push(attempt(() => (source.buffer = buffer)));
  source.buffer = null;
  log.push(source.buffer);
  const delay = context.createDelay(2);
  log.push([delay.delayTime.maxValue, delay.delayTime.minValue]);
  log.push(attempt(() => context.createDelay(0)));
  log.push(attempt(() => context.createDelay(200)));
  const panner = context.createStereoPanner();
  log.push([panner.channelCount, panner.channelCountMode, panner.pan.minValue]);
  log.push(attempt(() => (panner.channelCount = 3)));
  log.push(attempt(() => (panner.channelCountMode = "max")));
  const compressor = context.createDynamicsCompressor();
  log.push([
    compressor.threshold.value,
    compressor.knee.value,
    compressor.ratio.value,
    round(compressor.attack.value),
    compressor.release.value,
    compressor.reduction,
  ]);
  const analyser = context.createAnalyser();
  log.push([
    analyser.fftSize,
    analyser.frequencyBinCount,
    analyser.minDecibels,
    analyser.maxDecibels,
    round(analyser.smoothingTimeConstant),
  ]);
  log.push(attempt(() => (analyser.fftSize = 100)));
  log.push(attempt(() => (analyser.fftSize = 16)));
  log.push(attempt(() => (analyser.minDecibels = -20)));
  log.push(attempt(() => (analyser.smoothingTimeConstant = 2)));
  const merger = context.createChannelMerger(3);
  const splitter = context.createChannelSplitter(4);
  log.push([
    merger.numberOfInputs,
    merger.channelCount,
    merger.channelCountMode,
    splitter.numberOfOutputs,
    splitter.channelCount,
    splitter.channelInterpretation,
  ]);
  log.push(attempt(() => context.createChannelMerger(0)));
  log.push(attempt(() => (merger.channelCount = 2)));
  log.push(attempt(() => context.createIIRFilter([0], [1])));
  log.push(attempt(() => context.createIIRFilter([1], [0])));
  const iir = context.createIIRFilter([0.5, 0.5], [1]);
  const hz = new Float32Array([100, 1000, 10_000]);
  const magnitude = new Float32Array(3);
  const phase = new Float32Array(3);
  iir.getFrequencyResponse(hz, magnitude, phase);
  log.push([...magnitude].map((value) => Math.round(value * 1e4) / 1e4));
  log.push(
    attempt(() => iir.getFrequencyResponse(hz, new Float32Array(2), phase)),
  );
  const shaper = context.createWaveShaper();
  log.push([shaper.curve, shaper.oversample]);
  log.push(attempt(() => (shaper.curve = new Float32Array(1))));
  shaper.curve = new Float32Array([-1, 0, 1]);
  log.push(attempt(() => (shaper.curve = new Float32Array([0, 1]))));
  log.push(attempt(() => context.createPeriodicWave([0, 1], [0])));
  log.push(attempt(() => context.createPeriodicWave([0], [0])));
  const convolver = context.createConvolver();
  log.push([convolver.normalize, convolver.buffer, convolver.channelCountMode]);
  log.push(
    attempt(() => (convolver.buffer = context.createBuffer(3, 10, 44_100))),
  );
  log.push(
    attempt(() => (convolver.buffer = context.createBuffer(1, 10, 22_050))),
  );
  const pan3d = context.createPanner();
  log.push([
    pan3d.panningModel,
    pan3d.distanceModel,
    pan3d.refDistance,
    pan3d.maxDistance,
    pan3d.rolloffFactor,
    pan3d.coneInnerAngle,
    pan3d.coneOuterAngle,
    pan3d.coneOuterGain,
    pan3d.orientationX.value,
  ]);
  log.push(attempt(() => (pan3d.refDistance = -1)));
  log.push(attempt(() => (pan3d.coneOuterGain = 2)));
  const listener = context.listener;
  log.push([
    listener.forwardZ.value,
    listener.upY.value,
    listener.positionX.value,
  ]);
  const param = gain.gain;
  log.push(attempt(() => param.setValueAtTime(1, -1)));
  log.push(attempt(() => param.exponentialRampToValueAtTime(0, 1)));
  log.push(attempt(() => param.setTargetAtTime(1, 0, -1)));
  log.push(attempt(() => param.setValueCurveAtTime(new Float32Array(1), 0, 1)));
  log.push(attempt(() => param.setValueCurveAtTime(new Float32Array(2), 0, 0)));
  param.setValueCurveAtTime(new Float32Array([0, 1]), 0.01, 0.02);
  log.push(attempt(() => param.setValueAtTime(1, 0.02)));
  log.push(
    attempt(() =>
      param.setValueCurveAtTime(new Float32Array([0, 1]), 0.015, 0.02),
    ),
  );
  log.push(param.setValueAtTime(1, 0.05) === param);
  param.linearRampToValueAtTime(0.25, 0.06);
  param.exponentialRampToValueAtTime(0.5, 0.07);
  param.setTargetAtTime(0.75, 0.08, 0.5);
  for (const start of [0.055, 0.065, 0.075])
    log.push(
      attempt(() =>
        param.setValueCurveAtTime(new Float32Array([0, 1]), start, 0.01),
      ),
    );
  log.push(attempt(() => param.cancelAndHoldAtTime(-1)));
  log.push(attempt(() => new AudioBuffer({ length: 1, sampleRate: 1000 })));
  log.push(attempt(() => context.createBuffer(1, 1, 1000)));
  log.push(attempt(() => context.createBuffer(1, 0, 8000)));
  for (const make of [
    () => context.createPanner(),
    () => context.createConvolver(),
    () => context.createDynamicsCompressor(),
  ]) {
    const node = make();
    log.push(attempt(() => (node.channelCount = 3)));
    log.push(attempt(() => (node.channelCountMode = "max")));
  }
  log.push(attempt(() => (analyser.maxDecibels = -200)));
  log.push(attempt(() => new AnalyserNode(context, { minDecibels: -10 })));
  log.push(attempt(() => new AnalyserNode(context, { fftSize: 100 })));
  log.push(attempt(() => context.createIIRFilter([], [1])));
  log.push(
    attempt(() =>
      context.createIIRFilter(
        Array.from({ length: 21 }, (_, index) => index + 1),
        [1],
      ),
    ),
  );
  log.push(attempt(() => new PeriodicWave(context, { real: [0], imag: [0] })));
  log.push(attempt(() => new WaveShaperNode(context, { curve: [1] })));
  log.push(attempt(() => new StereoPannerNode(context, { channelCount: 3 })));
  log.push(
    attempt(() => new ChannelSplitterNode(context, { numberOfOutputs: 40 })),
  );
  log.push(attempt(() => new DelayNode(context, { maxDelayTime: 0 })));
  log.push(attempt(() => new OscillatorNode(context, { type: "custom" })));
  log.push(attempt(() => param.cancelScheduledValues(-1)));
  const events: Array<string> = [];
  context.addEventListener("statechange", () =>
    events.push(`state ${context.state}`),
  );
  context.addEventListener("complete", (event) =>
    events.push(`complete ${event.renderedBuffer.length}`),
  );
  log.push(await settle(context.suspend(-1)));
  log.push(await settle(context.suspend(1)));
  log.push(await settle(context.resume()));
  const rendering = (async () => {
    const rendered = await context.startRendering();
    events.push(`resolved ${rendered.length}`);
    return rendered.length;
  })();
  log.push(context.state);
  log.push(await settle(context.startRendering()));
  log.push(await rendering);
  await new Promise((resolve) => setTimeout(resolve, 20));
  log.push(events);
  log.push(context.state);
  log.push(await settle(context.decodeAudioData(new ArrayBuffer(16))));
  log.push(
    await settle(
      (
        context as unknown as { decodeAudioData: () => Promise<unknown> }
      ).decodeAudioData(),
    ),
  );
  log.push(await settle(context.decodeAudioData(5 as unknown as ArrayBuffer)));
  log.push(
    attempt(
      () =>
        new OfflineAudioCompletionEvent(
          "complete",
          {} as OfflineAudioCompletionEventInit,
        ),
    ),
  );
  log.push(
    new OfflineAudioCompletionEvent("x", { renderedBuffer: buffer })
      .renderedBuffer === buffer,
  );
  return log;
}

export async function renders(): Promise<unknown> {
  const rate = 44_100;
  const length = 2048;
  const graphs: Record<string, (context: OfflineAudioContext) => void> = {
    oscillator: (context) => {
      const node = context.createOscillator();
      node.frequency.value = 440;
      node.connect(context.destination);
      node.start();
    },
    square: (context) => {
      const node = new OscillatorNode(context, {
        type: "square",
        frequency: 1000,
      });
      node.connect(context.destination);
      node.start(0.01);
      node.stop(0.03);
    },
    gainRamp: (context) => {
      const node = new ConstantSourceNode(context);
      const gain = context.createGain();
      gain.gain.setValueAtTime(0, 0);
      gain.gain.linearRampToValueAtTime(1, 0.02);
      gain.gain.exponentialRampToValueAtTime(0.01, 0.04);
      node.connect(gain).connect(context.destination);
      node.start();
    },
    sawtooth: (context) => {
      const node = new OscillatorNode(context, {
        type: "sawtooth",
        frequency: 220,
      });
      node.connect(context.destination);
      node.start();
    },
    triangle: (context) => {
      const node = new OscillatorNode(context, {
        type: "triangle",
        frequency: 330,
      });
      node.connect(context.destination);
      node.start();
    },
    biquad: (context) => {
      const node = new OscillatorNode(context, { frequency: 1200 });
      const filter = new BiquadFilterNode(context, {
        type: "lowpass",
        frequency: 800,
        Q: 4,
      });
      node.connect(filter).connect(context.destination);
      node.start();
    },
    buffer: (context) => {
      const buffer = context.createBuffer(1, 512, rate);
      const data = buffer.getChannelData(0);
      for (let index = 0; index < data.length; index += 1)
        data[index] = Math.sin(index / 7);
      const node = new AudioBufferSourceNode(context, { buffer, loop: true });
      node.connect(context.destination);
      node.start(0, 0.001);
    },
    delayPan: (context) => {
      const node = context.createOscillator();
      const delay = new DelayNode(context, { delayTime: 0.005 });
      const pan = new StereoPannerNode(context, { pan: -0.5 });
      node.connect(delay).connect(pan).connect(context.destination);
      node.start();
    },
    target: (context) => {
      const node = new ConstantSourceNode(context, { offset: 0 });
      node.offset.setTargetAtTime(1, 0.005, 0.01);
      node.connect(context.destination);
      node.start();
    },
    curve: (context) => {
      const node = new ConstantSourceNode(context);
      const gain = new GainNode(context, { gain: 0 });
      gain.gain.setValueCurveAtTime(
        new Float32Array([0, 1, 0.5, 0]),
        0.002,
        0.03,
      );
      node.connect(gain).connect(context.destination);
      node.start();
    },
    shaper: (context) => {
      const node = context.createOscillator();
      const shaper = new WaveShaperNode(context, {
        curve: new Float32Array([-0.5, 0, 0.5]),
      });
      node.connect(shaper).connect(context.destination);
      node.start();
    },
    splitMerge: (context) => {
      const node = context.createOscillator();
      const splitter = context.createChannelSplitter(2);
      const merger = context.createChannelMerger(2);
      node.connect(splitter);
      splitter.connect(merger, 0, 1);
      merger.connect(context.destination);
      node.start();
    },
    periodic: (context) => {
      const wave = context.createPeriodicWave([0, 0, 0.5], [0, 1, 0]);
      const node = context.createOscillator();
      node.setPeriodicWave(wave);
      node.connect(context.destination);
      node.start();
    },
  };
  const result: Record<string, Array<Array<number>>> = {};
  for (const [name, build] of Object.entries(graphs)) {
    const context = new OfflineAudioContext(2, length, rate);
    build(context);
    const rendered = await context.startRendering();
    result[name] = [
      [...rendered.getChannelData(0)],
      [...rendered.getChannelData(1)],
    ];
  }
  return result;
}

export async function decoding(): Promise<unknown> {
  const rate = 8000;
  const frames = 400;
  const wav = (): ArrayBuffer => {
    const bytes = new ArrayBuffer(44 + frames * 2);
    const view = new DataView(bytes);
    const text = (offset: number, value: string): void => {
      for (const [index, char] of [...value].entries())
        view.setUint8(offset + index, char.codePointAt(0) ?? 0);
    };
    text(0, "RIFF");
    view.setUint32(4, 36 + frames * 2, true);
    text(8, "WAVE");
    text(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, rate, true);
    view.setUint32(28, rate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    text(36, "data");
    view.setUint32(40, frames * 2, true);
    for (let index = 0; index < frames; index += 1)
      view.setInt16(
        44 + index * 2,
        Math.round(Math.sin(index / 5) * 16_000),
        true,
      );
    return bytes;
  };
  const context = new OfflineAudioContext(1, 128, 8000);
  const calls: Array<string> = [];
  const bytes = wav();
  const decoded = await context.decodeAudioData(
    bytes,
    () => calls.push("success"),
    () => calls.push("failure"),
  );
  const resampled = await new OfflineAudioContext(
    1,
    128,
    16_000,
  ).decodeAudioData(wav());
  let failure = "";
  try {
    await context.decodeAudioData(
      new Uint8Array([1, 2, 3, 4]).buffer,
      undefined,
      () => calls.push("failure"),
    );
  } catch (error) {
    failure = (error as Error).name;
  }
  return {
    detached: bytes.byteLength,
    length: decoded.length,
    rate: decoded.sampleRate,
    channels: decoded.numberOfChannels,
    samples: [...decoded.getChannelData(0).subarray(0, 64)],
    resampled: [resampled.length, resampled.sampleRate],
    failure,
    calls,
  };
}

export function autoplayPolicy(): {
  log: Array<unknown>;
  tapped: () => Promise<void>;
} {
  const sleep = async (ms: number): Promise<void> =>
    new Promise((resolve) => {
      setTimeout(resolve, ms);
    });
  const log: Array<unknown> = [];
  const blocked = new AudioContext();
  const started = new AudioContext();
  const suspended = new AudioContext();
  let pending = "pending";
  log.push(["created", blocked.state, started.state, suspended.state]);
  void (async () => {
    await blocked.resume();
    pending = "resolved";
  })();
  const early = started.createOscillator();
  early.connect(started.destination);
  early.start();
  void suspended.suspend();
  const tapped = async (): Promise<void> => {
    log.push(["tap", blocked.state, started.state, pending]);
    const source = started.createConstantSource();
    source.connect(started.destination);
    source.start();
    const other = suspended.createConstantSource();
    other.connect(suspended.destination);
    other.start();
    await sleep(200);
    log.push([
      "started",
      started.state,
      suspended.state,
      blocked.state,
      pending,
    ]);
    await blocked.resume();
    await sleep(0);
    log.push(["resumed", blocked.state, pending, new AudioContext().state]);
    for (const context of [blocked, started, suspended]) await context.close();
  };
  return { log, tapped };
}

export async function scripting(): Promise<unknown> {
  const log: Array<unknown> = [];
  const attempt = (run: () => unknown): unknown => {
    try {
      return run();
    } catch (error) {
      return `${(error as Error).name}: ${(error as Error).message}`;
    }
  };
  const context = new OfflineAudioContext(2, 4096, 44_100);
  for (const args of [
    [],
    [0],
    [256, 1, 1],
    [100],
    [16_384, 2, 0],
    [32_768],
    [512, 0, 0],
    [512, 33, 1],
    [512, 1, 33],
    [512, 0, 2],
  ])
    log.push(
      attempt(() => {
        const node = Reflect.apply(
          context.createScriptProcessor,
          context,
          args,
        ) as ScriptProcessorNode;
        return [
          node.bufferSize,
          node.numberOfInputs,
          node.numberOfOutputs,
          node.channelCount,
          node.channelCountMode,
          node.channelInterpretation,
          node.onaudioprocess,
        ];
      }),
    );
  const node = context.createScriptProcessor(256, 2, 1);
  log.push(
    attempt(() => {
      node.channelCount = 1;
    }),
    attempt(() => {
      node.channelCount = 2;
      return node.channelCount;
    }),
    attempt(() => {
      node.channelCountMode = "max";
    }),
    attempt(() => {
      node.channelInterpretation = "discrete";
      return node.channelInterpretation;
    }),
    attempt(() => Reflect.construct(ScriptProcessorNode, [])),
    attempt(() => Reflect.construct(AudioProcessingEvent, ["x"])),
    attempt(() => Reflect.construct(AudioProcessingEvent, ["x", {}])),
    attempt(() => {
      const buffer = new AudioBuffer({ length: 4, sampleRate: 8000 });
      const event = new AudioProcessingEvent("x", {
        playbackTime: 2,
        inputBuffer: buffer,
        outputBuffer: buffer,
      });
      return [
        event.type,
        event.playbackTime,
        event.inputBuffer === buffer,
        event.bubbles,
        event.isTrusted,
      ];
    }),
  );
  const source = new OscillatorNode(context, { frequency: 440 });
  const script = context.createScriptProcessor(512, 1, 2);
  const events: Array<unknown> = [];
  script.addEventListener("audioprocess", (event) => {
    const { inputBuffer, outputBuffer, playbackTime } = event;
    const input = inputBuffer.getChannelData(0);
    events.push([
      Math.round(playbackTime * 1e6) / 1e6,
      Math.round(context.currentTime * 1e6) / 1e6,
      inputBuffer.length,
      inputBuffer.numberOfChannels,
      outputBuffer.numberOfChannels,
      Math.round((input[100] ?? 0) * 1e4) / 1e4,
      event.isTrusted,
      event.target === script,
    ]);
    for (
      let channel = 0;
      channel < outputBuffer.numberOfChannels;
      channel += 1
    ) {
      const output = outputBuffer.getChannelData(channel);
      for (const [index, value] of input.entries())
        output[index] = value * (channel + 1) * 0.5;
    }
  });
  source.connect(script).connect(context.destination);
  source.start();
  const rendered = await context.startRendering();
  const samples = (channel: number): Array<number> =>
    [...rendered.getChannelData(channel)]
      .filter((_, index) => index % 64 === 0)
      .map((value) => Math.round(value * 1e3) / 1e3);
  log.push(events, samples(0), samples(1));
  return log;
}

export async function streaming(): Promise<unknown> {
  const log: Array<unknown> = [];
  const attempt = (run: () => unknown): unknown => {
    try {
      return run();
    } catch (error) {
      return `${(error as Error).name}: ${(error as Error).message}`;
    }
  };
  const offline = new OfflineAudioContext(1, 128, 8000);
  const context = new AudioContext();
  await context.resume();
  log.push(
    attempt(() => Reflect.construct(MediaStreamAudioDestinationNode, [])),
    attempt(() =>
      Reflect.construct(MediaStreamAudioDestinationNode, [offline]),
    ),
    attempt(() => Reflect.construct(MediaStreamAudioSourceNode, [context])),
    attempt(() => Reflect.construct(MediaStreamAudioSourceNode, [context, {}])),
    attempt(
      () =>
        new MediaStreamAudioSourceNode(context, {
          mediaStream: new MediaStream(),
        }),
    ),
    attempt(() => Reflect.apply(context.createMediaStreamSource, context, [])),
    attempt(() =>
      Reflect.apply(context.createMediaStreamSource, context, [{}]),
    ),
  );
  const destination = context.createMediaStreamDestination();
  const { stream } = destination;
  const [track] = stream.getTracks();
  log.push(
    [
      destination.numberOfInputs,
      destination.numberOfOutputs,
      destination.channelCount,
      destination.channelCountMode,
      destination.channelInterpretation,
      stream === destination.stream,
      destination.stream.getTracks().length,
      track?.kind,
      track?.readyState,
      track?.enabled,
      track?.muted,
    ],
    attempt(() => {
      destination.channelCount = 1;
      return destination.channelCount;
    }),
  );
  destination.channelCount = 2;
  const oscillator = new OscillatorNode(context, { frequency: 440 });
  oscillator.connect(destination);
  oscillator.start();
  const source = context.createMediaStreamSource(destination.stream);
  const analyser = new AnalyserNode(context, { fftSize: 2048 });
  source.connect(analyser);
  log.push([
    source.numberOfInputs,
    source.numberOfOutputs,
    source.channelCount,
    source.channelCountMode,
    source.channelInterpretation,
    source.mediaStream === destination.stream,
  ]);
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
  log.push(level > 0.1);
  oscillator.stop();
  await context.close();
  return log;
}
