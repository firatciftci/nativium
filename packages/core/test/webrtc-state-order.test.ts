import { describe, expect, it } from "vitest";
import type { RTCIceCandidate } from "#web/parts/webrtc";
import { installWindow } from "#dom/window";
import { headlessWebRTC } from "#headless-gl";
import {
  RTCPeerConnection,
  RTCPeerConnectionIceEvent,
} from "#web/parts/webrtc";
import { EVENT } from "#web/parts/webrtc/wire";

installWindow();
Reflect.set(globalThis, "__nativium", { webrtc: headlessWebRTC });

const HELD: ReadonlySet<number> = new Set([EVENT.dtlsState, EVENT.iceState]);
const host = headlessWebRTC();
const plant = {
  deliver: null as (() => void) | null,
  isOn: false,
  isReleasing: false,
  held: new Set<number>(),
  waiting: [] as Array<Uint8Array>,
  ready: [] as Array<Uint8Array>,
};

if (host != null) {
  const { webrtcLoad: load, webrtcPoll: poll } = host;
  host.webrtcLoad = (deliver) => {
    plant.deliver = deliver;
    return load(deliver);
  };
  host.webrtcPoll = (out) => {
    if (plant.isReleasing) {
      const next = plant.ready[0];
      if (next == null) return 0;
      if (next.byteLength > out.byteLength) return next.byteLength;
      plant.ready.shift();
      new Uint8Array(out).set(next);
      return next.byteLength;
    }
    const length = poll(out);
    if (length === 0 || !plant.isOn || length > out.byteLength) return length;
    const kind = new Float64Array(out, 0, 1)[0] ?? 0;
    if (HELD.has(kind)) {
      plant.held.add(kind);
      plant.waiting.push(new Uint8Array(out.slice(0, length)));
      return 0;
    }
    if (kind === EVENT.connectionState) release();
    return length;
  };
}

function release(): void {
  for (const event of plant.waiting.splice(0)) {
    plant.ready.push(event);
    setTimeout(() => {
      plant.isReleasing = true;
      try {
        plant.deliver?.();
      } finally {
        plant.isReleasing = false;
      }
    }, 0);
  }
}

async function holdingTransportStates(
  run: () => Promise<void>,
): Promise<Set<number>> {
  plant.held = new Set();
  plant.isOn = true;
  try {
    await run();
  } finally {
    plant.isOn = false;
    release();
  }
  return plant.held;
}

type Seen = { dtls: string; ice: string };

function watchConnected(pc: RTCPeerConnection, seen: Array<Seen>): void {
  pc.addEventListener("connectionstatechange", () => {
    if (pc.connectionState !== "connected") return;
    const dtls = pc.sctp?.transport;
    seen.push({
      dtls: dtls?.state ?? "none",
      ice: dtls?.iceTransport.state ?? "none",
    });
  });
}

async function connected(pc: RTCPeerConnection): Promise<void> {
  if (pc.connectionState === "connected") return;
  return new Promise((resolve) => {
    pc.addEventListener("connectionstatechange", () => {
      if (pc.connectionState === "connected") resolve();
    });
  });
}

type Progress = { step: string; rejected: Array<unknown> };

async function forward(
  to: RTCPeerConnection,
  candidate: RTCIceCandidate,
  progress: Progress,
): Promise<void> {
  try {
    await to.addIceCandidate(candidate);
  } catch (error) {
    progress.rejected.push(error);
  }
}

async function connectThenClose(
  closeAt: "offer" | "answer" | "racing" | "connected",
  seen: Array<Seen>,
  progress: Progress,
): Promise<void> {
  const pc1 = new RTCPeerConnection();
  const pc2 = new RTCPeerConnection();
  try {
    watchConnected(pc1, seen);
    watchConnected(pc2, seen);
    pc1.createDataChannel("test");
    for (const [from, to] of [
      [pc1, pc2],
      [pc2, pc1],
    ] as const)
      from.addEventListener("icecandidate", (event) => {
        if (!(event instanceof RTCPeerConnectionIceEvent)) return;
        const { candidate } = event;
        if (candidate != null) void forward(to, candidate, progress);
      });
    progress.step = "offer";
    const offer = await pc1.createOffer();
    await pc1.setLocalDescription(offer);
    if (closeAt === "offer") return;
    progress.step = "answer";
    await pc2.setRemoteDescription(offer);
    const answer = await pc2.createAnswer();
    await pc2.setLocalDescription(answer);
    if (closeAt === "answer") return;
    progress.step = "remote answer";
    await pc1.setRemoteDescription(answer);
    if (closeAt === "racing") return;
    progress.step = `connecting (${pc1.connectionState}, ${pc2.connectionState})`;
    await Promise.all([connected(pc1), connected(pc2)]);
  } finally {
    progress.step = "close";
    pc1.close();
    pc2.close();
    progress.step = "closed";
  }
}

const CLOSES = ["offer", "answer", "racing", "connected"] as const;

function misordered(seen: Array<Seen>): Array<Seen> {
  return seen.filter(
    ({ dtls, ice }) =>
      dtls !== "connected" || !["connected", "completed"].includes(ice),
  );
}

describe.runIf(host != null)("webRTC state order", () => {
  it("applies transport states before connectionstatechange, even when they arrive after it", async () => {
    const seen: Array<Seen> = [];
    const held = await holdingTransportStates(async () =>
      connectThenClose("connected", seen, { step: "", rejected: [] }),
    );
    expect(held).toEqual(new Set([EVENT.dtlsState, EVENT.iceState]));
    expect(seen).toHaveLength(2);
    expect(misordered(seen)).toEqual([]);
  }, 30_000);

  it("keeps that order through 500 connect and close cycles, closes racing the connection included", async () => {
    const seen: Array<Seen> = [];
    const held = await holdingTransportStates(async () => {
      for (let index = 0; index < 500; index += 1) {
        const closeAt = CLOSES[index % CLOSES.length] ?? "connected";
        const progress: Progress = { step: "", rejected: [] };
        let timer: ReturnType<typeof setTimeout> | undefined;
        const hung = new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reject(
              new Error(
                `cycle ${index} (${closeAt}) waited 10 s at ${progress.step}`,
              ),
            );
          }, 10_000);
        });
        try {
          await Promise.race([connectThenClose(closeAt, seen, progress), hung]);
        } finally {
          clearTimeout(timer);
        }
      }
    });
    expect(held).toEqual(new Set([EVENT.dtlsState, EVENT.iceState]));
    expect(seen.length).toBeGreaterThanOrEqual(250);
    expect(misordered(seen)).toEqual([]);
  }, 120_000);
});
