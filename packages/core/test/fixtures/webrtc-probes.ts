export async function loopback(): Promise<Record<string, unknown>> {
  const logs: Record<string, Array<string>> = {
    a: [],
    b: [],
    sent: [],
    got: [],
  };
  const a = new RTCPeerConnection();
  const b = new RTCPeerConnection();
  const watch = (name: "a" | "b", pc: RTCPeerConnection): void => {
    const log = logs[name] ?? [];
    pc.addEventListener("signalingstatechange", () =>
      log.push(`signaling ${pc.signalingState}`),
    );
    pc.addEventListener("negotiationneeded", () =>
      log.push("negotiationneeded"),
    );
  };
  watch("a", a);
  watch("b", b);
  a.onicecandidate = (event) => {
    if (event.candidate != null) void b.addIceCandidate(event.candidate);
  };
  b.onicecandidate = (event) => {
    if (event.candidate != null) void a.addIceCandidate(event.candidate);
  };
  const channel = a.createDataChannel("chat", { protocol: "proto" });
  const created = [
    channel.label,
    channel.protocol,
    channel.readyState,
    channel.ordered,
    channel.negotiated,
    channel.id,
    channel.maxRetransmits,
    channel.maxPacketLifeTime,
    Reflect.get(channel, "priority"),
    channel.binaryType,
    channel.bufferedAmount,
  ];
  const remote = new Promise<RTCDataChannel>((resolve) => {
    b.ondatachannel = (event) => {
      logs.got?.push(
        `datachannel ${event.channel.label} ${event.channel.protocol} ${event.channel.readyState}`,
      );
      event.channel.addEventListener("open", () =>
        logs.got?.push("remote open"),
      );
      resolve(event.channel);
    };
  });
  const opened = new Promise<void>((resolve, reject) => {
    channel.onopen = () => {
      logs.sent?.push(`open ${channel.readyState}`);
      resolve();
    };
    a.onconnectionstatechange = () => {
      if (a.connectionState === "failed") reject(new Error("ICE failed"));
    };
  });
  await a.setLocalDescription();
  const offer = a.localDescription;
  await b.setRemoteDescription(offer as RTCSessionDescriptionInit);
  await b.setLocalDescription();
  await a.setRemoteDescription(b.localDescription as RTCSessionDescriptionInit);
  await opened;
  const other = await remote;
  const messages = new Promise<void>((resolve) => {
    other.onmessage = (event: MessageEvent) => {
      const data: unknown = event.data;
      logs.got?.push(
        typeof data === "string"
          ? `text ${data}`
          : `binary ${[...new Uint8Array(data as ArrayBuffer)].join(",")}`,
      );
      if ((logs.got?.length ?? 0) >= 5) resolve();
    };
  });
  channel.send("hello");
  logs.sent?.push(`buffered ${channel.bufferedAmount}`);
  channel.send(new Uint8Array([1, 2, 3]));
  channel.send(new Uint8Array([4, 5]).buffer);
  await messages;
  const closed = new Promise<void>((resolve) => {
    other.onclosing = () => logs.got?.push(`closing ${other.readyState}`);
    other.addEventListener("close", () => {
      logs.got?.push(`close ${other.readyState}`);
      resolve();
    });
  });
  channel.onclosing = () => logs.sent?.push("closing");
  channel.addEventListener("close", () =>
    logs.sent?.push(`close ${channel.readyState}`),
  );
  channel.close();
  logs.sent?.push(`after close ${channel.readyState}`);
  await closed;
  const sctp = a.sctp;
  const result = {
    logs,
    created,
    id: channel.id === other.id,
    sctp: [sctp?.state, sctp?.maxMessageSize, sctp?.transport.state],
    states: [
      a.connectionState,
      ["connected", "completed"].includes(a.iceConnectionState),
      a.signalingState,
    ] as Array<boolean | string>,
    tags: [
      Object.prototype.toString.call(a),
      Object.prototype.toString.call(channel),
      Object.prototype.toString.call(offer),
    ],
  };
  a.close();
  b.close();
  result.states.push(a.connectionState, a.iceConnectionState, a.signalingState);
  return result;
}

export async function validation(): Promise<Array<string>> {
  async function outcome(promise: Promise<unknown>): Promise<string> {
    try {
      await promise;
      return "ok";
    } catch (error) {
      return `${(error as Error).name}: ${(error as Error).message}`;
    }
  }

  const results: Array<string> = [];
  const attempt = (run: () => unknown): void => {
    try {
      run();
      results.push("ok");
    } catch (error) {
      results.push(`${(error as Error).name}: ${(error as Error).message}`);
    }
  };
  attempt(() => new RTCPeerConnection({ iceServers: [{ urls: "foo" }] }));
  attempt(() => new RTCPeerConnection({ iceServers: [{ urls: "stun:x?y" }] }));
  attempt(() => new RTCPeerConnection({ iceServers: [{ urls: "turn:x" }] }));
  attempt(() => new RTCPeerConnection({ iceServers: [{} as RTCIceServer] }));
  attempt(
    () => new RTCPeerConnection({ bundlePolicy: "nope" as RTCBundlePolicy }),
  );
  attempt(() => new RTCPeerConnection({ iceCandidatePoolSize: 256 }));
  const pc = new RTCPeerConnection();
  attempt(() => pc.createDataChannel("x", { negotiated: true }));
  attempt(() =>
    pc.createDataChannel("x", { maxRetransmits: 1, maxPacketLifeTime: 1 }),
  );
  attempt(() => pc.createDataChannel("x", { negotiated: true, id: 65_535 }));
  attempt(() => pc.createDataChannel("x", { maxRetransmits: -1 }));
  attempt(() => pc.createDataChannel("x".repeat(65_536)));
  const channel = pc.createDataChannel("x");
  attempt(() => channel.send("early"));
  attempt(() => new RTCIceCandidate({ candidate: "" }));
  attempt(
    () => new RTCSessionDescription({ sdp: "" } as RTCSessionDescriptionInit),
  );
  results.push(
    JSON.stringify(
      new RTCIceCandidate({
        candidate:
          "candidate:1 1 udp 2122260223 192.168.1.2 54321 typ host generation 0 ufrag abcd network-id 1",
        sdpMLineIndex: 0,
      }),
    ),
  );
  const candidate = new RTCIceCandidate({
    candidate:
      "candidate:1 1 udp 2122260223 192.168.1.2 54321 typ host generation 0 ufrag abcd network-id 1",
    sdpMid: "0",
  });
  results.push(
    [
      candidate.foundation,
      candidate.component,
      candidate.priority,
      candidate.address,
      candidate.port,
      candidate.protocol,
      candidate.type,
      candidate.usernameFragment,
    ].join(" "),
  );
  const rejections: Array<Promise<string>> = [
    pc.setRemoteDescription({ type: "offer", sdp: "garbage" }),
    pc.addIceCandidate({ candidate: "candidate:x", sdpMid: "0" }),
    pc.setRemoteDescription({ sdp: "" } as RTCSessionDescriptionInit),
    pc.setLocalDescription({ type: "answer" }),
  ].map(async (promise) => outcome(promise));
  results.push(...(await Promise.all(rejections)));
  pc.close();
  attempt(() => pc.createDataChannel("late"));
  results.push(`${pc.signalingState} ${channel.readyState}`);
  results.push(await outcome(pc.createOffer()));
  return results;
}

export async function offer(): Promise<string> {
  const pc = new RTCPeerConnection();
  const channel = pc.createDataChannel("bridge");
  channel.binaryType = "arraybuffer";
  Reflect.set(globalThis, "bridge", { pc, channel });
  const gathered = new Promise<void>((resolve) => {
    pc.onicegatheringstatechange = () => {
      if (pc.iceGatheringState === "complete") resolve();
    };
  });
  await pc.setLocalDescription();
  await gathered;
  return pc.localDescription?.sdp ?? "";
}

export async function answer(remote: string): Promise<string> {
  const peer = new RTCPeerConnection();
  Reflect.set(globalThis, "peer", peer);
  peer.ondatachannel = (event) => {
    const channel = event.channel;
    channel.binaryType = "arraybuffer";
    channel.onmessage = (message: MessageEvent) => {
      const data: unknown = message.data;
      if (typeof data === "string") channel.send(`${data}:echo`);
      else
        channel.send(
          new Uint8Array(data as ArrayBuffer).map((value) => value * 2),
        );
    };
  };
  const done = new Promise<void>((resolve) => {
    peer.onicegatheringstatechange = () => {
      if (peer.iceGatheringState === "complete") resolve();
    };
  });
  await peer.setRemoteDescription({ type: "offer", sdp: remote });
  await peer.setLocalDescription();
  await done;
  return peer.localDescription?.sdp ?? "";
}

export async function exchange(remote: string): Promise<unknown> {
  const { pc, channel } = Reflect.get(globalThis, "bridge") as {
    pc: RTCPeerConnection;
    channel: RTCDataChannel;
  };
  const opened = new Promise<boolean>((resolve) => {
    channel.onopen = () => resolve(true);
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed") resolve(false);
    };
  });
  await pc.setRemoteDescription({ type: "answer", sdp: remote });
  if (!(await opened)) {
    pc.close();
    return { replies: [], state: "failed" };
  }
  const replies: Array<unknown> = [];
  const echoed = new Promise<void>((resolve) => {
    channel.onmessage = (event: MessageEvent) => {
      const data: unknown = event.data;
      replies.push(
        typeof data === "string"
          ? data
          : [...new Uint8Array(data as ArrayBuffer)],
      );
      if (replies.length === 2) resolve();
    };
  });
  channel.send("ping");
  channel.send(new Uint8Array([1, 2, 3]));
  await echoed;
  const state = pc.connectionState;
  pc.close();
  return { replies, state };
}

export async function pairs(): Promise<unknown> {
  const peer = Reflect.get(globalThis, "peer") as RTCPeerConnection;
  const found: Array<unknown> = [];
  const stats = await peer.getStats();
  for (const stat of stats.values() as Iterable<{ type: string }>)
    if (
      ["candidate-pair", "local-candidate", "remote-candidate"].includes(
        stat.type,
      )
    )
      found.push(stat);
  return found;
}

export async function transceivers(): Promise<unknown> {
  const outcome = (run: () => unknown): string => {
    try {
      run();
      return "ok";
    } catch (error) {
      return `${(error as Error).name}: ${(error as Error).message}`;
    }
  };
  const a = new RTCPeerConnection();
  const b = new RTCPeerConnection();
  const other = new RTCPeerConnection();
  const audio = a.addTransceiver("audio");
  const video = a.addTransceiver("video", { direction: "sendonly" });
  const results: Array<unknown> = [
    [audio.mid, audio.direction, audio.currentDirection, video.direction],
    [a.getTransceivers().length, a.getSenders().length],
    a
      .getReceivers()
      .map((receiver) => [
        receiver.track.kind,
        receiver.track.readyState,
        receiver.track.muted,
      ]),
    [audio.sender.track, audio.receiver.track.kind],
    outcome(() => a.addTransceiver("text")),
    outcome(() =>
      a.addTransceiver("audio", {
        direction: "bogus" as RTCRtpTransceiverDirection,
      }),
    ),
    outcome(() => a.removeTrack(other.addTransceiver("audio").sender)),
  ];
  const tracks: Array<unknown> = [];
  b.ontrack = (event) => {
    tracks.push([
      event.track.kind,
      event.streams.length,
      event.transceiver.mid,
      event.receiver === event.transceiver.receiver,
      event.track === event.receiver.track,
      b.signalingState,
    ]);
  };
  await a.setLocalDescription();
  await b.setRemoteDescription(a.localDescription as RTCSessionDescriptionInit);
  tracks.push("remote set");
  await b.setLocalDescription();
  await a.setRemoteDescription(b.localDescription as RTCSessionDescriptionInit);
  results.push(
    tracks,
    a.getTransceivers().map((item) => [item.mid, item.currentDirection]),
    b
      .getTransceivers()
      .map((item) => [item.mid, item.direction, item.currentDirection]),
  );
  audio.direction = "inactive";
  results.push(audio.direction, audio.currentDirection);
  video.stop();
  results.push([
    video.direction,
    video.currentDirection,
    video.receiver.track.readyState,
  ]);
  a.close();
  results.push(
    a.getTransceivers().map((item) => [item.direction, item.currentDirection]),
    a.getSenders().length,
  );
  b.close();
  other.close();
  return results;
}

export async function sendVideo(): Promise<string> {
  const canvas = document.createElement("canvas");
  canvas.width = 80;
  canvas.height = 60;
  const context = canvas.getContext("2d");
  const timer = setInterval(() => {
    if (context == null) return;
    context.fillStyle = "rgb(220 30 30)";
    context.fillRect(0, 0, 80, 60);
  }, 33);
  const peer = new RTCPeerConnection();
  peer.addTrack(canvas.captureStream(30).getVideoTracks()[0]!);
  Reflect.set(globalThis, "sending", { peer, timer });
  const done = new Promise<void>((resolve) => {
    peer.onicegatheringstatechange = () => {
      if (peer.iceGatheringState === "complete") resolve();
    };
  });
  await peer.setLocalDescription();
  await done;
  return peer.localDescription?.sdp ?? "";
}

export async function acceptVideo(remote: string): Promise<void> {
  const { peer } = Reflect.get(globalThis, "sending") as {
    peer: RTCPeerConnection;
  };
  await peer.setRemoteDescription({ type: "answer", sdp: remote });
}

export async function stopVideo(): Promise<void> {
  const { peer, timer } = Reflect.get(globalThis, "sending") as {
    peer: RTCPeerConnection;
    timer: number;
  };
  clearInterval(timer);
  peer.close();
}

export async function receiveVideo(remote: string): Promise<string> {
  const pc = new RTCPeerConnection();
  const received = new Promise<MediaStreamTrack>((resolve) => {
    pc.ontrack = (event) => resolve(event.track);
  });
  Reflect.set(globalThis, "watching", { pc, received });
  const done = new Promise<void>((resolve) => {
    pc.onicegatheringstatechange = () => {
      if (pc.iceGatheringState === "complete") resolve();
    };
  });
  await pc.setRemoteDescription({ type: "offer", sdp: remote });
  await pc.setLocalDescription();
  await done;
  return pc.localDescription?.sdp ?? "";
}

export async function playVideo(): Promise<unknown> {
  const { pc, received } = Reflect.get(globalThis, "watching") as {
    pc: RTCPeerConnection;
    received: Promise<MediaStreamTrack>;
  };
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.style.width = "160px";
  video.style.height = "120px";
  document.body.append(video);
  const events: Array<string> = [];
  for (const type of ["loadedmetadata", "playing"])
    video.addEventListener(type, () => events.push(type), { once: true });
  video.srcObject = new MediaStream([await received]);
  await video.play();
  await new Promise((resolve) => setTimeout(resolve, 1500));
  const canvas = document.createElement("canvas");
  canvas.width = 80;
  canvas.height = 60;
  let isRed = false;
  let isBlue = false;
  try {
    const context = canvas.getContext("2d");
    context?.drawImage(video, 0, 0, 80, 60);
    const [red = 0, green = 0, blue = 0] =
      context?.getImageData(40, 30, 1, 1).data ?? [];
    isRed = red > 150 && green < 100 && blue < 100;
    isBlue = blue > 150 && red < 100 && green < 100;
  } catch {
    isRed = false;
  }
  const result = {
    events,
    size: [video.videoWidth, video.videoHeight],
    state: [video.readyState, video.paused, video.duration],
    isRed,
    isBlue,
  };
  video.remove();
  pc.close();
  return result;
}

export async function sendCanvas(): Promise<string> {
  const canvas = document.createElement("canvas");
  canvas.width = 80;
  canvas.height = 60;
  const context = canvas.getContext("2d");
  const timer = setInterval(() => {
    if (context == null) return;
    context.fillStyle = "rgb(30 30 220)";
    context.fillRect(0, 0, 80, 60);
  }, 33);
  const pc = new RTCPeerConnection();
  pc.addTrack(canvas.captureStream(30).getVideoTracks()[0]!);
  Reflect.set(globalThis, "capturing", { pc, timer });
  const done = new Promise<void>((resolve) => {
    pc.onicegatheringstatechange = () => {
      if (pc.iceGatheringState === "complete") resolve();
    };
  });
  await pc.setLocalDescription();
  await done;
  return pc.localDescription?.sdp ?? "";
}

export async function acceptCanvas(remote: string): Promise<void> {
  const { pc } = Reflect.get(globalThis, "capturing") as {
    pc: RTCPeerConnection;
  };
  await pc.setRemoteDescription({ type: "answer", sdp: remote });
}

export async function stopCanvas(): Promise<void> {
  const { pc, timer } = Reflect.get(globalThis, "capturing") as {
    pc: RTCPeerConnection;
    timer: number;
  };
  clearInterval(timer);
  for (const sender of pc.getSenders()) sender.track?.stop();
  pc.close();
}

export async function stats(): Promise<unknown> {
  const a = new RTCPeerConnection();
  const b = new RTCPeerConnection();
  a.onicecandidate = (event) => {
    if (event.candidate != null) void b.addIceCandidate(event.candidate);
  };
  b.onicecandidate = (event) => {
    if (event.candidate != null) void a.addIceCandidate(event.candidate);
  };
  const channel = a.createDataChannel("probe", { protocol: "p" });
  const transceiver = a.addTransceiver("audio");
  const opened = new Promise<void>((resolve, reject) => {
    channel.onopen = () => resolve();
    a.onconnectionstatechange = () => {
      if (a.connectionState === "failed") reject(new Error("ICE failed"));
    };
  });
  const received = new Promise<void>((resolve) => {
    b.ondatachannel = (event) => {
      event.channel.onmessage = () => resolve();
    };
  });
  const errors: Array<string> = [];
  const failure = async (run: () => Promise<unknown>): Promise<void> => {
    try {
      await run();
      errors.push("resolved");
    } catch (error) {
      const found = error as Error;
      errors.push(`${found.name}: ${found.message}`);
    }
  };
  const fresh = await a.getStats();
  await a.setLocalDescription();
  await b.setRemoteDescription(a.localDescription as RTCSessionDescriptionInit);
  await b.setLocalDescription();
  await a.setRemoteDescription(b.localDescription as RTCSessionDescriptionInit);
  await opened;
  channel.send("hello");
  await received;
  const report = await a.getStats();
  const shapes: Record<string, Array<string>> = {};
  let isKeyed = true;
  let isRecent = true;
  report.forEach((value: Record<string, unknown>, key: string) => {
    const type = String(value.type);
    shapes[type] = [
      ...new Set([...(shapes[type] ?? []), ...Object.keys(value)]),
    ].sort();
    if (value.id !== key) isKeyed = false;
    if (Math.abs(Number(value.timestamp) - Date.now()) > 10_000)
      isRecent = false;
  });
  let data: Record<string, unknown> | undefined;
  for (const value of report.values() as Iterable<Record<string, unknown>>)
    if (value.type === "data-channel") data = value;
  const track = transceiver.receiver.track;
  const byTrack = await a.getStats(track);
  const bySender = await transceiver.sender.getStats();
  const byReceiver = await transceiver.receiver.getStats();
  const types = (found: RTCStatsReport): Array<string> =>
    [
      ...new Set(
        Array.from(
          found.values() as Iterable<Record<string, unknown>>,
          (value) => String(value.type),
        ),
      ),
    ].sort();
  const other = b.getReceivers()[0]?.track;
  await failure(async () => a.getStats(other));
  await failure(async () => a.getStats(42 as unknown as MediaStreamTrack));
  await failure(async () => a.getStats(null));
  const proto = Object.getPrototypeOf(report) as object;
  const result = {
    fresh: types(fresh),
    types: Object.keys(shapes).sort(),
    shapes: Object.fromEntries(
      ["data-channel", "peer-connection", "transport", "candidate-pair"].map(
        (type) => [type, shapes[type]],
      ),
    ),
    data: [
      data?.label,
      data?.protocol,
      data?.state,
      data?.messagesSent,
      data?.bytesSent,
      data?.dataChannelIdentifier,
    ],
    isKeyed,
    isRecent,
    byTrack: types(byTrack),
    bySender: types(bySender),
    byReceiver: types(byReceiver),
    errors,
    api: [
      Object.prototype.toString.call(report),
      typeof RTCStatsReport,
      report instanceof RTCStatsReport,
      Object.getOwnPropertyNames(proto).sort().join(","),
      typeof report.size,
      report.has(String(data?.id)),
    ],
  };
  a.close();
  b.close();
  await failure(async () => a.getStats());
  return result;
}

export async function dtmf(): Promise<unknown> {
  const a = new RTCPeerConnection();
  const b = new RTCPeerConnection();
  a.onicecandidate = (event) => {
    if (event.candidate != null) void b.addIceCandidate(event.candidate);
  };
  b.onicecandidate = (event) => {
    if (event.candidate != null) void a.addIceCandidate(event.candidate);
  };
  const audio = a.addTransceiver("audio");
  const video = a.addTransceiver("video");
  const sender = audio.sender.dtmf;
  const errors: Array<string> = [];
  const attempt = (run: () => unknown): void => {
    try {
      run();
      errors.push("ok");
    } catch (error) {
      const found = error as Error;
      errors.push(`${found.name}: ${found.message}`);
    }
  };
  const before = [
    sender != null,
    audio.sender.dtmf === sender,
    video.sender.dtmf,
    sender?.canInsertDTMF,
    sender?.toneBuffer,
  ];
  attempt(() => sender?.insertDTMF("1"));
  const connected = new Promise<void>((resolve, reject) => {
    a.onconnectionstatechange = () => {
      if (a.connectionState === "connected") resolve();
      else if (a.connectionState === "failed") reject(new Error("ICE failed"));
    };
  });
  await a.setLocalDescription();
  await b.setRemoteDescription(a.localDescription as RTCSessionDescriptionInit);
  await b.setLocalDescription();
  await a.setRemoteDescription(b.localDescription as RTCSessionDescriptionInit);
  await connected;
  const tones: Array<string> = [];
  const finished = new Promise<void>((resolve) => {
    if (sender == null) {
      resolve();
      return;
    }
    sender.ontonechange = (event) => {
      tones.push(`${event.tone}|${sender.toneBuffer}`);
      if (event.tone === "") resolve();
    };
  });
  const after: Array<unknown> = [sender?.canInsertDTMF];
  attempt(() => sender?.insertDTMF("1x"));
  attempt(() =>
    Reflect.apply(
      Reflect.get(sender ?? {}, "insertDTMF") as () => void,
      sender,
      [],
    ),
  );
  attempt(() => sender?.insertDTMF("1a,#", 10, 10));
  after.push(sender?.toneBuffer);
  await finished;
  const made = new RTCDTMFToneChangeEvent("tonechange");
  const given = new RTCDTMFToneChangeEvent("x", { tone: "5" });
  attempt(() => Reflect.construct(RTCDTMFToneChangeEvent, []));
  const result = {
    before,
    after,
    tones,
    errors,
    events: [made.tone, given.tone, given.type, made.bubbles],
    tags: [
      Object.prototype.toString.call(sender),
      Object.prototype.toString.call(made),
      typeof RTCDTMFSender,
    ],
  };
  a.close();
  b.close();
  return result;
}

export async function certificates(): Promise<unknown> {
  const log: Array<unknown> = [];
  const attempt = async (label: string, run: () => unknown): Promise<void> => {
    try {
      const value = await run();
      log.push([
        label,
        value instanceof RTCCertificate ? "certificate" : value,
      ]);
    } catch (error) {
      const found = error as Error;
      log.push([label, `${found.name}: ${found.message}`]);
    }
  };
  const generate = async (algorithm: unknown): Promise<RTCCertificate> =>
    RTCPeerConnection.generateCertificate(algorithm as AlgorithmIdentifier);
  const ec = await generate({ name: "ECDSA", namedCurve: "P-256" });
  const other = await generate({ name: "ecdsa", namedCurve: "P-256" });
  const rsa = await generate({
    name: "RSASSA-PKCS1-v1_5",
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
    hash: "SHA-256",
  });
  const short = await generate({
    name: "ECDSA",
    namedCurve: "P-256",
    expires: 300,
  });
  const prints = ec.getFingerprints();
  const [print] = prints;
  log.push([
    Object.prototype.toString.call(ec),
    Math.round((ec.expires - Date.now()) / 86_400_000),
    print?.algorithm,
    /^(?:[\da-f]{2}:){31}[\da-f]{2}$/.test(print?.value ?? ""),
    rsa.getFingerprints()[0]?.value?.length,
    prints === ec.getFingerprints(),
    short.expires - Date.now() <= 300,
    Object.getOwnPropertyNames(Object.getPrototypeOf(ec)).sort().join(","),
  ]);
  const rsaWith = (
    fields: Record<string, unknown>,
  ): Record<string, unknown> => ({
    name: "RSASSA-PKCS1-v1_5",
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
    hash: "SHA-256",
    ...fields,
  });
  await attempt("string", async () => generate("ECDSA"));
  await attempt("number", async () => generate(5));
  await attempt("empty", async () => generate({}));
  await attempt("unknown", async () => generate({ name: "foo" }));
  await attempt("curve", async () =>
    generate({ name: "ECDSA", namedCurve: "P-384" }),
  );
  await attempt("hmac", async () => generate({ name: "HMAC" }));
  await attempt("aes", async () => generate({ name: "AES-GCM", length: 128 }));
  await attempt("pss", async () => generate(rsaWith({ name: "RSA-PSS" })));
  await attempt("exponent", async () =>
    generate(rsaWith({ publicExponent: new Uint8Array([3]) })),
  );
  await attempt("small", async () => generate(rsaWith({ modulusLength: 512 })));
  await attempt("hash", async () => generate(rsaWith({ hash: "SHA-1" })));
  await attempt("negative", async () =>
    generate({ name: "ECDSA", namedCurve: "P-256", expires: -5 }),
  );
  await attempt("text", async () =>
    generate({ name: "ECDSA", namedCurve: "P-256", expires: "100" }),
  );
  await attempt("long", async () => {
    const long = await generate({
      name: "ECDSA",
      namedCurve: "P-256",
      expires: 1e15,
    });
    return Math.round((long.expires - Date.now()) / 86_400_000);
  });
  await attempt("missing", async () =>
    Reflect.apply(
      Reflect.get(RTCPeerConnection, "generateCertificate") as () => unknown,
      RTCPeerConnection,
      [],
    ),
  );
  await attempt("construct", () => Reflect.construct(RTCCertificate, []));
  const pc = new RTCPeerConnection({ certificates: [ec, other] });
  const listed = pc.getConfiguration().certificates ?? [];
  log.push([
    listed.length,
    listed[0] === ec,
    listed[0]?.expires === ec.expires,
    JSON.stringify(listed[0]?.getFingerprints()) ===
      JSON.stringify(ec.getFingerprints()),
  ]);
  const set = async (label: string, config: RTCConfiguration): Promise<void> =>
    attempt(label, () => {
      pc.setConfiguration(config);
      return "ok";
    });
  await set("same", { certificates: [ec, other] });
  await set("wrapped", { certificates: listed });
  await set("none", {});
  await set("swapped", { certificates: [other, ec] });
  await set("rsa", { certificates: [rsa] });
  await attempt("plain", () => {
    new RTCPeerConnection().setConfiguration({ certificates: [ec] });
    return "ok";
  });
  await attempt("object", () => {
    void new RTCPeerConnection({ certificates: [{} as RTCCertificate] });
    return "ok";
  });
  await new Promise((resolve) => setTimeout(resolve, 400));
  await attempt("expired", () => {
    void new RTCPeerConnection({ certificates: [short] });
    return "ok";
  });
  pc.createDataChannel("x");
  await pc.setLocalDescription();
  const sdp = pc.localDescription?.sdp.toLowerCase() ?? "";
  log.push([
    sdp.includes(print?.value ?? "-"),
    sdp.includes(other.getFingerprints()[0]?.value ?? "-"),
  ]);
  const relay = new RTCPeerConnection({ iceTransportPolicy: "relay" });
  const candidates: Array<string> = [];
  relay.onicecandidate = (event) => {
    if (event.candidate != null) candidates.push(event.candidate.type ?? "");
  };
  const gathered = new Promise<void>((resolve) => {
    relay.onicegatheringstatechange = () => {
      if (relay.iceGatheringState === "complete") resolve();
    };
  });
  relay.createDataChannel("x");
  await relay.setLocalDescription();
  await gathered;
  log.push(["relay", candidates]);
  pc.close();
  relay.close();
  return log;
}

export async function transports(): Promise<unknown> {
  const log: Array<unknown> = [];
  const events: Record<string, Array<string>> = {};
  const note = (type: string, text: string): void => {
    events[type] = [...(events[type] ?? []), text];
  };
  const a = new RTCPeerConnection();
  const b = new RTCPeerConnection();
  const transceiver = a.addTransceiver("audio");
  a.createDataChannel("probe");
  a.onicecandidate = (event) => {
    if (event.candidate != null) void b.addIceCandidate(event.candidate);
  };
  b.onicecandidate = (event) => {
    if (event.candidate != null) void a.addIceCandidate(event.candidate);
  };
  log.push(["before", transceiver.sender.transport]);
  const constructs = (make: () => unknown): string => {
    try {
      make();
      return "constructed";
    } catch (error) {
      return `${(error as Error).name}: ${(error as Error).message}`;
    }
  };
  log.push([
    constructs(() => Reflect.construct(RTCIceTransport, [])),
    constructs(() => Reflect.construct(RTCDtlsTransport, [])),
  ]);
  await a.setLocalDescription();
  const dtls = transceiver.sender.transport!;
  type Candidate = RTCIceCandidate & { url: string | null };
  type Ice = Omit<RTCIceTransport, "getSelectedCandidatePair"> & {
    role: string | null;
    getLocalParameters: () => unknown;
    getRemoteParameters: () => unknown;
    getLocalCandidates: () => Array<Candidate>;
    getRemoteCandidates: () => Array<Candidate>;
    getSelectedCandidatePair: () => {
      local: Candidate;
      remote: Candidate;
    } | null;
  };
  const ice = dtls.iceTransport as Ice;
  const sctp = a.sctp!.transport;
  log.push([
    "offer",
    Object.prototype.toString.call(dtls),
    Object.prototype.toString.call(ice),
    dtls === transceiver.receiver.transport,
    dtls === sctp,
    dtls.state,
    ice.state,
    ice.role,
    ice.getLocalParameters(),
    ice.getRemoteParameters(),
    ice.getRemoteCandidates().length,
    ice.getSelectedCandidatePair(),
  ]);
  sctp.addEventListener("statechange", () =>
    note("old", `${sctp.state} ${sctp.iceTransport.state}`),
  );
  dtls.addEventListener("statechange", () =>
    note("dtls", `${dtls.state} ${dtls.getRemoteCertificates().length}`),
  );
  ice.addEventListener("statechange", () => note("ice", ice.state));
  ice.addEventListener("gatheringstatechange", () =>
    note("gathering", ice.gatheringState),
  );
  ice.addEventListener("selectedcandidatepairchange", () => {
    if (events.pair == null)
      note("pair", String(ice.getSelectedCandidatePair()?.local.type));
  });
  ice.addEventListener("icecandidate", (event) =>
    note(
      "candidate",
      `${event.constructor.name} ${String(Reflect.get(event, "candidate"))}`,
    ),
  );
  const connected = new Promise<void>((resolve, reject) => {
    a.addEventListener("connectionstatechange", () => {
      if (a.connectionState === "connected") resolve();
      else if (a.connectionState === "failed") reject(new Error("ICE failed"));
    });
  });
  await b.setRemoteDescription(a.localDescription!);
  const remote = b.getTransceivers()[0];
  log.push([
    "answerer",
    remote?.sender.transport ?? null,
    b.sctp?.transport.state,
  ]);
  await b.setLocalDescription();
  await a.setRemoteDescription(b.localDescription!);
  log.push([
    "bundled",
    transceiver.sender.transport === dtls,
    a.sctp?.transport === dtls,
    sctp.state,
  ]);
  await connected;
  await new Promise((resolve) => setTimeout(resolve, 200));
  const pair = ice.getSelectedCandidatePair();
  const local = ice.getLocalCandidates();
  const certificates = dtls.getRemoteCertificates();
  log.push([
    "connected",
    dtls.state,
    ice.state,
    ice.gatheringState,
    a.iceConnectionState,
    Object.keys(pair ?? {}),
    pair?.local.type,
    ["host", "prflx"].includes(String(pair?.remote.type)),
    pair?.local.sdpMid,
    pair?.local.sdpMLineIndex,
    pair?.local.url,
    pair?.local.candidate.includes(` ufrag ${pair.local.usernameFragment}`),
    ice.getSelectedCandidatePair() === pair,
    ice.getSelectedCandidatePair()?.local === pair?.local,
    local.length > 0,
    local[0] === ice.getLocalCandidates()[0],
    local === ice.getLocalCandidates(),
    certificates.length,
    certificates[0] instanceof ArrayBuffer,
    certificates[0] === dtls.getRemoteCertificates()[0],
    certificates === dtls.getRemoteCertificates(),
    remote?.sender.transport?.state,
    (remote?.sender.transport?.iceTransport as Ice | undefined)?.role,
  ]);
  a.close();
  log.push([
    "closed",
    dtls.state,
    ice.state,
    ice.gatheringState,
    ice.getSelectedCandidatePair(),
    ice.getLocalCandidates().length > 0,
    dtls.getRemoteCertificates().length,
    transceiver.sender.transport === dtls,
    a.sctp?.transport === dtls,
  ]);
  b.close();
  await new Promise((resolve) => setTimeout(resolve, 100));
  log.push(
    Object.entries(events).toSorted(([first], [second]) =>
      first.localeCompare(second),
    ),
  );
  return log;
}

export async function rtpExtras(): Promise<unknown> {
  const log: Array<unknown> = [];
  const attempt = (make: () => unknown): unknown => {
    try {
      const value = make();
      return ["ok", value === undefined ? "undefined" : value];
    } catch (error) {
      return [(error as Error).name, (error as Error).message];
    }
  };
  type Transceiver = RTCRtpTransceiver & {
    stopped: boolean;
    getHeaderExtensionsToNegotiate: () => Array<unknown>;
    getNegotiatedHeaderExtensions: () => Array<unknown>;
    setHeaderExtensionsToNegotiate: (...args: Array<unknown>) => void;
    setCodecPreferences: (...args: Array<unknown>) => void;
  };
  type Receiver = Omit<RTCRtpReceiver, "jitterBufferTarget"> & {
    jitterBufferTarget: unknown;
    playoutDelayHint: unknown;
    rtcpTransport: unknown;
  };
  type Statics = {
    getCapabilities: (
      ...args: Array<unknown>
    ) => {
      codecs: Array<{ mimeType: string }>;
      headerExtensions: Array<unknown>;
    } | null;
  };
  type Diagnostics = Record<
    | "startDiagnosticLogging"
    | "stopDiagnosticLogging"
    | "cancelDiagnosticLogging",
    () => unknown
  >;
  const sender = RTCRtpSender as unknown as Statics;
  const receiverClass = RTCRtpReceiver as unknown as Statics;
  const diagnostics = RTCPeerConnection as unknown as Diagnostics;
  log.push([
    attempt(() => diagnostics.stopDiagnosticLogging()),
    attempt(() => typeof diagnostics.startDiagnosticLogging()),
    attempt(() => diagnostics.startDiagnosticLogging()),
    attempt(() => diagnostics.stopDiagnosticLogging()),
    attempt(() => diagnostics.cancelDiagnosticLogging()),
  ]);
  const audio = sender.getCapabilities("audio");
  log.push([
    audio,
    receiverClass.getCapabilities("audio"),
    sender.getCapabilities("dummy"),
    attempt(() => sender.getCapabilities()),
    attempt(() => receiverClass.getCapabilities()),
    sender.getCapabilities("video")?.headerExtensions,
    receiverClass.getCapabilities("video")?.headerExtensions.length,
    Object.keys(sender.getCapabilities("video")?.codecs[0] ?? {}),
  ]);
  const pc = new RTCPeerConnection();
  const transceiver = pc.addTransceiver("audio") as Transceiver;
  const receiver = transceiver.receiver as Receiver;
  log.push([
    (transceiver.sender as RTCRtpSender & { rtcpTransport: unknown })
      .rtcpTransport,
    receiver.rtcpTransport,
    receiver.jitterBufferTarget,
    attempt(() => {
      receiver.jitterBufferTarget = 5000;
    }),
    attempt(() => {
      receiver.jitterBufferTarget = 100.5;
    }),
    receiver.jitterBufferTarget,
    attempt(() => {
      receiver.jitterBufferTarget = "x";
    }),
    attempt(() => {
      receiver.jitterBufferTarget = null;
    }),
    receiver.jitterBufferTarget,
    attempt(() => {
      receiver.playoutDelayHint = -1;
    }),
    attempt(() => {
      receiver.playoutDelayHint = 0.5;
    }),
    receiver.playoutDelayHint,
  ]);
  const codecs = audio?.codecs ?? [];
  const opus = codecs[0];
  log.push([
    attempt(() => transceiver.setCodecPreferences([])),
    attempt(() => transceiver.setCodecPreferences([opus])),
    attempt(() =>
      transceiver.setCodecPreferences([
        { mimeType: "audio/foo", clockRate: 8000 },
      ]),
    ),
    attempt(() =>
      transceiver.setCodecPreferences([{ mimeType: "foo", clockRate: 8000 }]),
    ),
    attempt(() =>
      transceiver.setCodecPreferences([{ mimeType: "audio/opus" }]),
    ),
    attempt(() => transceiver.setCodecPreferences([{ clockRate: 1 }])),
    attempt(() =>
      transceiver.setCodecPreferences([
        codecs.find((codec) => codec.mimeType === "audio/red"),
      ]),
    ),
    attempt(() =>
      transceiver.setCodecPreferences([{ ...opus, sdpFmtpLine: "a;b" }]),
    ),
    attempt(() => transceiver.setCodecPreferences("x")),
    attempt(() => transceiver.setCodecPreferences([5])),
    attempt(() => transceiver.setCodecPreferences()),
  ]);
  const extensions = transceiver.getHeaderExtensionsToNegotiate() as Array<{
    direction: string;
    uri: string;
  }>;
  log.push([
    extensions,
    transceiver.getNegotiatedHeaderExtensions(),
    attempt(() => transceiver.setHeaderExtensionsToNegotiate(extensions)),
    attempt(() => transceiver.setHeaderExtensionsToNegotiate([])),
    attempt(() =>
      transceiver.setHeaderExtensionsToNegotiate([
        { uri: "", direction: "sendrecv" },
      ]),
    ),
    attempt(() =>
      transceiver.setHeaderExtensionsToNegotiate(
        extensions.map((extension) => ({ ...extension, direction: "stopped" })),
      ),
    ),
    attempt(() => transceiver.setHeaderExtensionsToNegotiate([{ uri: "x" }])),
    attempt(() =>
      transceiver.setHeaderExtensionsToNegotiate([
        { uri: "u", direction: "bogus" },
      ]),
    ),
    attempt(() => transceiver.setHeaderExtensionsToNegotiate([5])),
    attempt(() => transceiver.setHeaderExtensionsToNegotiate("x")),
    attempt(() => transceiver.setHeaderExtensionsToNegotiate()),
    attempt(() =>
      transceiver.setHeaderExtensionsToNegotiate(
        extensions.map((extension, index) =>
          index === 0 ? { ...extension, direction: "stopped" } : extension,
        ),
      ),
    ),
    transceiver.getHeaderExtensionsToNegotiate(),
  ]);
  const remote = new RTCPeerConnection();
  await pc.setLocalDescription();
  await remote.setRemoteDescription(pc.localDescription!);
  await remote.setLocalDescription();
  await pc.setRemoteDescription(remote.localDescription!);
  log.push([
    transceiver.getNegotiatedHeaderExtensions(),
    pc.localDescription?.sdp.includes("ssrc-audio-level"),
    transceiver.stopped,
  ]);
  transceiver.stop();
  log.push([
    transceiver.stopped,
    attempt(() => transceiver.setCodecPreferences([])),
    attempt(() => transceiver.setHeaderExtensionsToNegotiate(extensions)),
  ]);
  pc.close();
  remote.close();
  return log;
}

export async function captureCamera(facingMode: string): Promise<unknown> {
  const listed = await navigator.mediaDevices.enumerateDevices();
  const { state } = await navigator.permissions.query({ name: "camera" });
  const result: Record<string, unknown> = {
    kinds: [...new Set(listed.map((device) => device.kind))],
    state,
  };
  if (facingMode === "") return result;
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode },
  });
  const [track] = stream.getVideoTracks();
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  document.body.append(video);
  video.srcObject = stream;
  await video.play();
  let frames = 0;
  const count = (): void => {
    frames += 1;
    video.requestVideoFrameCallback(count);
  };
  video.requestVideoFrameCallback(count);
  await new Promise((resolve) => setTimeout(resolve, 1500));
  result.frames = frames;
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 48;
  const context = canvas.getContext("2d");
  context?.drawImage(video, 0, 0, 64, 48);
  const pixels = context?.getImageData(0, 0, 64, 48).data ?? [];
  const shades = new Set<number>();
  for (let index = 0; index < pixels.length; index += 4)
    shades.add(Math.round((pixels[index] ?? 0) / 16));
  const listedAfter = await navigator.mediaDevices.enumerateDevices();
  const labels = listedAfter
    .filter((device) => device.kind === "videoinput")
    .map((device) => device.label);
  const microphone = await navigator.mediaDevices.getUserMedia({ audio: true });
  const [audio] = microphone.getAudioTracks();
  result.devices = listedAfter.map(({ deviceId, kind, label, groupId }) => [
    kind,
    label,
    deviceId,
    groupId,
  ]);
  result.capabilities = track?.getCapabilities();
  result.audio = [audio?.label, audio?.getSettings(), audio?.getCapabilities()];
  for (const ended of microphone.getTracks()) ended.stop();
  result.size = [video.videoWidth, video.videoHeight];
  result.settings = track?.getSettings();
  result.shades = shades.size;
  result.labels = labels;
  for (const ended of stream.getTracks()) ended.stop();
  result.ended = track?.getSettings();
  video.remove();
  return result;
}

export async function cropCamera(): Promise<unknown> {
  const video: MediaTrackConstraints & { resizeMode: string } = {
    width: { exact: 300 },
    height: { exact: 300 },
    resizeMode: "crop-and-scale",
  };
  const stream = await navigator.mediaDevices.getUserMedia({ video });
  const [track] = stream.getVideoTracks();
  if (track == null) return null;
  const sender = new RTCPeerConnection();
  const receiver = new RTCPeerConnection();
  sender.addEventListener("icecandidate", ({ candidate }) => {
    if (candidate != null) void receiver.addIceCandidate(candidate);
  });
  receiver.addEventListener("icecandidate", ({ candidate }) => {
    if (candidate != null) void sender.addIceCandidate(candidate);
  });
  sender.addTrack(track, stream);
  const offer = await sender.createOffer();
  await sender.setLocalDescription(offer);
  await receiver.setRemoteDescription(offer);
  const reply = await receiver.createAnswer();
  await receiver.setLocalDescription(reply);
  await sender.setRemoteDescription(reply);
  const size = async (): Promise<Array<unknown>> => {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    const reports = await receiver.getStats();
    const sizes: Array<unknown> = [];
    for (const report of reports.values() as Iterable<Record<string, unknown>>)
      if (report.type === "inbound-rtp")
        sizes.push(report.frameWidth, report.frameHeight);
    const settings: Record<string, unknown> = { ...track.getSettings() };
    return [settings.width, settings.height, settings.resizeMode, ...sizes];
  };
  const cropped = await size();
  await track.applyConstraints({
    width: { exact: 200 },
    height: { exact: 200 },
  });
  const applied = await size();
  track.stop();
  sender.close();
  receiver.close();
  return { cropped, applied };
}

export async function recordCanvas(
  width: string,
  height: string,
  mimeType: string,
  corner: string,
): Promise<unknown> {
  const colors = ["#f00", "#0f0", "#00f", "#fff"];
  const [across, down] = [Number(width) / 2, Number(height) / 2];
  const canvas = document.createElement("canvas");
  canvas.width = across * 2;
  canvas.height = down * 2;
  document.body.append(canvas);
  const context = canvas.getContext("2d");
  let gray = 0;
  const draw = (): void => {
    for (const [index, color] of colors.entries()) {
      if (context == null) return;
      context.fillStyle = color;
      context.fillRect(
        (index % 2) * across,
        Math.floor(index / 2) * down,
        across,
        down,
      );
    }
    if (context == null) return;
    gray = (gray + 40) % 256;
    context.fillStyle = `rgb(${gray} ${gray} ${gray})`;
    context.fillRect(0, down * 0.9, across * 2, down * 0.2);
  };
  draw();
  const timer = setInterval(draw, 33);
  const stream = canvas.captureStream(30);
  const recorder = new MediaRecorder(stream, { mimeType });
  const blobs: Array<Blob> = [];
  const failures: Array<string> = [];
  recorder.addEventListener("dataavailable", ({ data }) => blobs.push(data));
  recorder.addEventListener("error", (event) => {
    failures.push(String(event.error));
  });
  const stopped = new Promise((resolve) => {
    recorder.addEventListener("stop", resolve);
  });
  recorder.start();
  await new Promise((resolve) => setTimeout(resolve, 2000));
  if (recorder.state !== "inactive") recorder.stop();
  await stopped;
  clearInterval(timer);
  for (const track of stream.getTracks()) track.stop();
  canvas.remove();
  const file = new Blob(blobs, { type: mimeType });
  if (failures.length > 0 || file.size === 0)
    return { bytes: file.size, failures };
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.style.cssText = "position: fixed; left: 0; top: 0; width: 160px";
  document.body.append(video);
  const ended = new Promise<string>((resolve) => {
    video.addEventListener("ended", () => resolve("ended"));
    video.addEventListener("error", () =>
      resolve(video.error?.message ?? "error"),
    );
    setTimeout(resolve, 15_000, "never ended");
  });
  video.src = URL.createObjectURL(file);
  void video.play();
  const strip = document.createElement("canvas");
  strip.width = 1;
  strip.height = 1;
  const pixel = strip.getContext("2d", { willReadFrequently: true });
  let frames = 0;
  let last = -1;
  const sampling = setInterval(() => {
    const [w, h] = [video.videoWidth, video.videoHeight];
    pixel?.drawImage(video, w / 2, h / 2, 1, 1, 0, 0, 1, 1);
    const [now = 0] = pixel?.getImageData(0, 0, 1, 1).data ?? [];
    if (Math.abs(now - last) > 15) frames += 1;
    last = now;
  }, 16);
  const end = await ended;
  clearInterval(sampling);
  const shown = document.createElement("canvas");
  shown.width = video.videoWidth;
  shown.height = video.videoHeight;
  const picture = shown.getContext("2d");
  picture?.drawImage(video, 0, 0);
  const at = (x: number, y: number): Array<number> => [
    ...(picture
      ?.getImageData(
        Math.floor(shown.width * x),
        Math.floor(shown.height * y),
        1,
        1,
      )
      .data.slice(0, 3) ?? []),
  ];
  const far = Number(corner);
  const seen = [at(0.25, 0.25), at(0.75, 0.25), at(0.25, 0.75), at(far, far)];
  const wanted = [
    [255, 0, 0],
    [0, 255, 0],
    [0, 0, 255],
    [255, 255, 255],
  ];
  video.remove();
  URL.revokeObjectURL(video.src);
  return {
    end,
    size: [shown.width, shown.height],
    frames,
    wrong: seen.filter((color, index) =>
      color.some(
        (value, part) => Math.abs(value - (wanted[index]?.[part] ?? 0)) > 40,
      ),
    ),
  };
}

export async function recordCamera(
  facingMode: string,
  mimeType: string,
): Promise<unknown> {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode, width: 640, height: 480 },
  });
  const live = document.createElement("video");
  const video = document.createElement("video");
  for (const element of [live, video]) {
    element.muted = true;
    element.playsInline = true;
    element.style.cssText = "position: fixed; left: 0; top: 0; width: 160px";
  }
  document.body.append(live);
  live.srcObject = stream;
  await live.play();
  const size = [live.videoWidth, live.videoHeight];
  const recorder = new MediaRecorder(stream, { mimeType });
  const blobs: Array<Blob> = [];
  recorder.addEventListener("dataavailable", ({ data }) => blobs.push(data));
  const stopped = new Promise((resolve) => {
    recorder.addEventListener("stop", resolve);
  });
  recorder.start();
  await new Promise((resolve) => setTimeout(resolve, 2000));
  recorder.stop();
  await stopped;
  for (const track of stream.getTracks()) track.stop();
  live.remove();
  document.body.append(video);
  const ended = new Promise<string>((resolve) => {
    video.addEventListener("ended", () => resolve("ended"));
    video.addEventListener("error", () =>
      resolve(video.error?.message ?? "error"),
    );
    setTimeout(resolve, 15_000, "never ended");
  });
  video.src = URL.createObjectURL(new Blob(blobs, { type: mimeType }));
  void video.play();
  const end = await ended;
  const recorded = [video.videoWidth, video.videoHeight];
  const frames = video.getVideoPlaybackQuality().totalVideoFrames;
  video.remove();
  URL.revokeObjectURL(video.src);
  return { end, frames, live: size, recorded };
}

export async function turnCamera(facingMode: string): Promise<unknown> {
  await screen.orientation.lock("portrait");
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode, width: 640, height: 480 },
  });
  const [track] = stream.getVideoTracks();
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.style.cssText = "position: fixed; left: 0; top: 0; width: 160px";
  document.body.append(video);
  video.srcObject = stream;
  await video.play();
  const sizes = (): Record<string, Array<number | undefined>> => {
    const { width, height } = track!.getSettings();
    return {
      video: [video.videoWidth, video.videoHeight],
      track: [width, height],
    };
  };
  const portrait = sizes();
  await screen.orientation.lock("landscape");
  await new Promise((resolve) => setTimeout(resolve, 3000));
  const landscape = sizes();
  screen.orientation.unlock();
  track!.stop();
  video.remove();
  return { portrait, landscape };
}

export async function resizeVideo(): Promise<Array<Array<number>>> {
  const canvas = document.createElement("canvas");
  canvas.width = 80;
  canvas.height = 60;
  const context = canvas.getContext("2d")!;
  const timer = setInterval(() => {
    context.fillStyle = "rgb(220 30 30)";
    context.fillRect(0, 0, canvas.width, canvas.height);
  }, 33);
  const video = document.createElement("video");
  video.muted = true;
  document.body.append(video);
  video.srcObject = canvas.captureStream(30);
  await video.play();
  const sizes = [[video.videoWidth, video.videoHeight]];
  const resized = new Promise((resolve) => {
    video.addEventListener("resize", () => {
      if (video.videoWidth !== 80) resolve(null);
    });
    setTimeout(resolve, 5000, null);
  });
  canvas.width = 60;
  canvas.height = 80;
  await resized;
  sizes.push([video.videoWidth, video.videoHeight]);
  clearInterval(timer);
  for (const track of video.srcObject.getTracks()) track.stop();
  video.remove();
  return sizes;
}
