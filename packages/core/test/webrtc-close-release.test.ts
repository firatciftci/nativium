import { setTimeout as delay } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { installWindow } from "#dom/window";
import { canvasRun } from "#headless-canvas";
import { headlessWebRTC } from "#headless-gl";
import { headlessTracks } from "#headless-tracks";
import { connectCanvas } from "#web/canvas-commands";
import * as mediastream from "#web/mediastream";
import { RTCPeerConnection } from "#web/parts/webrtc";
import { OP } from "#web/parts/webrtc/wire";

installWindow();
Reflect.set(globalThis, "__nativium", {
  webrtc: headlessWebRTC,
  tracks: headlessTracks,
});
connectCanvas(canvasRun);
for (const [name, value] of Object.entries(mediastream))
  if (/^[A-Z]/.test(name)) Reflect.set(globalThis, name, value);

const host = headlessWebRTC();

function livePeers(): number {
  if (host == null) return 0;
  return host.webrtcCall(
    OP.livePeers,
    new ArrayBuffer(8),
    new ArrayBuffer(8),
    null,
    0,
    0,
  );
}

function canvasTrack(): { track: MediaStreamTrack; stop: () => void } {
  const canvas = document.createElement("canvas");
  canvas.width = 160;
  canvas.height = 120;
  const context = canvas.getContext("2d");
  const timer = setInterval(() => {
    if (context == null) return;
    context.fillStyle = `rgb(${Date.now() % 255} 30 30)`;
    context.fillRect(0, 0, 160, 120);
  }, 33);
  const [track] = canvas.captureStream(30).getVideoTracks();
  if (track == null) throw new Error("no canvas track");
  return {
    track,
    stop: () => {
      clearInterval(timer);
      track.stop();
    },
  };
}

type Stage =
  | "offering"
  | "offered"
  | "checking"
  | "transitioning"
  | "connected"
  | "remote-closing";

async function closeAt(stage: Stage): Promise<Array<RTCPeerConnection>> {
  const pc1 = new RTCPeerConnection();
  const pc2 = new RTCPeerConnection();
  const sent = canvasTrack();
  const received = canvasTrack();
  pc1.addTrack(sent.track);
  pc2.addTrack(received.track);
  pc1.addTransceiver("audio");
  pc1.createDataChannel("data");
  pc1.addEventListener("icecandidate", (event) => {
    const { candidate } = event as RTCPeerConnectionIceEvent;
    if (candidate != null && pc2.signalingState !== "closed")
      void pc2.addIceCandidate(candidate).catch(() => {});
  });
  pc2.addEventListener("icecandidate", (event) => {
    const { candidate } = event as RTCPeerConnectionIceEvent;
    if (candidate != null && pc1.signalingState !== "closed")
      void pc1.addIceCandidate(candidate).catch(() => {});
  });
  const remoteChannel = new Promise<RTCDataChannel>((resolve) => {
    pc2.addEventListener("datachannel", (event) =>
      resolve((event as RTCDataChannelEvent).channel),
    );
  });
  const stop = (): void => {
    sent.stop();
    received.stop();
  };
  const close = (): Array<RTCPeerConnection> => {
    stop();
    pc1.close();
    pc2.close();
    return [pc1, pc2];
  };
  const connected = new Promise<void>((resolve) => {
    pc1.addEventListener("connectionstatechange", () => {
      const isTransition =
        stage === "transitioning" && pc1.connectionState === "connecting";
      if (isTransition) close();
      if (isTransition || pc1.connectionState === "connected") resolve();
    });
  });
  if (stage === "offering") {
    void pc1.createOffer();
    return close();
  }
  const offer = await pc1.createOffer();
  await pc1.setLocalDescription(offer);
  if (stage === "offered") return close();
  await pc2.setRemoteDescription(offer);
  await pc2.setLocalDescription(await pc2.createAnswer());
  const answer = pc2.localDescription;
  if (answer == null) throw new Error("no answer");
  void pc1.setRemoteDescription(answer);
  if (stage === "checking") return close();
  await connected;
  if (stage === "transitioning") return [pc1, pc2];
  await delay(500);
  if (stage === "connected") return close();
  const remote = await remoteChannel;
  const noticed = new Promise<string>((resolve) => {
    remote.addEventListener("close", () => {
      pc2.close();
      resolve(pc2.connectionState);
    });
  });
  stop();
  pc1.close();
  expect(await Promise.race([noticed, delay(10_000, "unnoticed")])).toBe(
    "closed",
  );
  return [pc1, pc2];
}

describe.runIf(host != null)("webRTC close", () => {
  it("releases every native peer connection on close(), without a GC, including close() racing a connection in progress close() from a connectionstatechange handler mid-transition, and close() from the close of a channel whose remote side closed", async () => {
    const held: Array<RTCPeerConnection> = [];
    const stages: Array<Stage> = [
      "offering",
      "offered",
      "checking",
      "transitioning",
      "connected",
      "remote-closing",
    ];
    for (const stage of [...stages, ...stages]) {
      held.push(...(await closeAt(stage)));
      expect({ stage, live: livePeers() }).toEqual({ stage, live: 0 });
    }
    await delay(1000);
    expect(livePeers()).toBe(0);
    expect(held.map((pc) => pc.connectionState)).toEqual(
      held.map(() => "closed"),
    );
  }, 60_000);
});
