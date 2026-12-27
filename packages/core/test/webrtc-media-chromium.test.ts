import { chromium } from "playwright-core";
import { afterAll, describe, expect, inject, it } from "vitest";
import { installWindow } from "#dom/window";
import { canvasRun } from "#headless-canvas";
import { headlessWebRTC } from "#headless-gl";
import { headlessTracks, trackBinding } from "#headless-tracks";
import { connectCanvas } from "#web/canvas-commands";
import { grantActivation } from "#web/events";
import * as mediastream from "#web/mediastream";
import * as webrtc from "#web/parts/webrtc";
import { outputLevel } from "#web/parts/webrtc/api";
import {
  acceptCanvas,
  acceptVideo,
  dtmf,
  playVideo,
  receiveVideo,
  resizeVideo,
  rtpExtras,
  sendCanvas,
  sendVideo,
  stats,
  stopCanvas,
  stopVideo,
  transceivers,
  transports,
} from "./fixtures/webrtc-probes.ts";

installWindow();
Reflect.set(globalThis, "__nativium", {
  webrtc: headlessWebRTC,
  tracks: headlessTracks,
});
connectCanvas(canvasRun);
const parts = Object.entries({ ...webrtc, ...mediastream });
for (const [name, value] of parts)
  if (/^[A-Z]/.test(name)) Reflect.set(globalThis, name, value);

const VIDEO = 1;
const { args, context: PHONE } = inject("phone");
const server = await chromium.launchServer({
  args: [...args, "--disable-features=WebRtcHideLocalIpsWithMdns"],
});
const browser = await chromium.connect(server.wsEndpoint());
const page = await browser.newPage(PHONE);
await page.goto("about:blank");

afterAll(async () => {
  await server.close();
});

async function gathered(pc: RTCPeerConnection): Promise<string> {
  await new Promise<void>((resolve) => {
    if (pc.iceGatheringState === "complete") {
      resolve();
      return;
    }
    pc.addEventListener("icegatheringstatechange", () => {
      if (pc.iceGatheringState === "complete") resolve();
    });
  });
  return pc.localDescription?.sdp ?? "";
}

describe.runIf(headlessWebRTC() != null)(
  "webRTC media against Chromium",
  () => {
    it("manages transceivers like Chromium", async () => {
      const expected = await page.evaluate(transceivers);
      expect(await transceivers()).toEqual(expected);
    }, 30_000);

    it("matches Chromium's codec, header extension, and receiver extras", async () => {
      const expected = await page.evaluate(rtpExtras);
      expect(await rtpExtras()).toEqual(expected);
    }, 30_000);

    it("exposes DTLS and ICE transports like Chromium", async () => {
      const expected = await page.evaluate(transports);
      expect(await transports()).toEqual(expected);
    }, 30_000);

    it("sends DTMF like Chromium", async () => {
      const expected = await page.evaluate(dtmf);
      expect(await dtmf()).toEqual(expected);
    }, 30_000);

    it("reports stats like Chromium", async () => {
      const expected = await page.evaluate(stats);
      expect(await stats()).toEqual(expected);
    }, 30_000);

    it("sends video to a Chromium peer", async () => {
      const source = trackBinding.trackSource(VIDEO, 64, 48);
      const track = mediastream.trackFromHost(trackBinding.trackCreate(source));
      const pc = new RTCPeerConnection();
      pc.addTrack(track as unknown as MediaStreamTrack);
      const timer = setInterval(() => {
        trackBinding.trackSourcePush(source, 64, 48);
      }, 33);
      await pc.setLocalDescription();
      const remote = await page.evaluate(
        async (sdp) => {
          const peer = new RTCPeerConnection();
          const received = new Promise<MediaStreamTrack>((resolve) => {
            peer.ontrack = (event) => resolve(event.track);
          });
          Reflect.set(globalThis, "received", received);
          Reflect.set(globalThis, "receiving", peer);
          await peer.setRemoteDescription({ type: "offer", sdp });
          await peer.setLocalDescription();
          await new Promise<void>((resolve) => {
            if (peer.iceGatheringState === "complete") resolve();
            peer.onicegatheringstatechange = () => {
              if (peer.iceGatheringState === "complete") resolve();
            };
          });
          return peer.localDescription?.sdp ?? "";
        },
        await gathered(pc),
      );
      await pc.setRemoteDescription({ type: "answer", sdp: remote });
      const size = await page.evaluate(async () => {
        const received = Reflect.get(
          globalThis,
          "received",
        ) as Promise<MediaStreamTrack>;
        const video = document.createElement("video");
        video.muted = true;
        video.srcObject = new MediaStream([await received]);
        await video.play();
        await new Promise<void>((resolve) => {
          const check = (): void => {
            if (video.videoWidth > 0) resolve();
            else setTimeout(check, 50);
          };
          check();
        });
        (Reflect.get(globalThis, "receiving") as RTCPeerConnection).close();
        return [video.videoWidth, video.videoHeight];
      });
      clearInterval(timer);
      pc.close();
      expect(size).toEqual([64, 48]);
    }, 30_000);

    it("keeps sending video when the capture clock starts at zero", async () => {
      const source = trackBinding.trackSource(VIDEO, 64, 48);
      const track = mediastream.trackFromHost(trackBinding.trackCreate(source));
      const pc = new RTCPeerConnection();
      pc.addTrack(track as unknown as MediaStreamTrack);
      await pc.setLocalDescription();
      const remote = await page.evaluate(
        async (sdp) => {
          const peer = new RTCPeerConnection();
          Reflect.set(globalThis, "receiving", peer);
          await peer.setRemoteDescription({ type: "offer", sdp });
          await peer.setLocalDescription();
          await new Promise<void>((resolve) => {
            if (peer.iceGatheringState === "complete") resolve();
            peer.onicegatheringstatechange = () => {
              if (peer.iceGatheringState === "complete") resolve();
            };
          });
          return peer.localDescription?.sdp ?? "";
        },
        await gathered(pc),
      );
      await pc.setRemoteDescription({ type: "answer", sdp: remote });
      await new Promise<void>((resolve) => {
        if (pc.connectionState === "connected") resolve();
        pc.onconnectionstatechange = () => {
          if (pc.connectionState === "connected") resolve();
        };
      });
      let tick = 0;
      const timer = setInterval(() => {
        trackBinding.trackSourcePush(source, 64, 48, tick * 33_333);
        tick += 1;
      }, 33);
      const decoded = await page.evaluate(async () => {
        const peer = Reflect.get(globalThis, "receiving") as RTCPeerConnection;
        const deadline = Date.now() + 10_000;
        let frames = 0;
        while (frames < 10 && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 100));
          const report = await peer.getStats();
          const entries = [...report.values()] as Array<{
            type: string;
            kind?: string;
            framesDecoded?: number;
          }>;
          for (const entry of entries)
            if (entry.type === "inbound-rtp" && entry.kind === "video")
              frames = entry.framesDecoded ?? 0;
        }
        peer.close();
        return frames;
      });
      clearInterval(timer);
      pc.close();
      expect(decoded).toBeGreaterThanOrEqual(10);
    }, 30_000);

    it("receives video from a Chromium peer", async () => {
      const sdp = await page.evaluate(async () => {
        const canvas = document.createElement("canvas");
        canvas.width = 80;
        canvas.height = 60;
        const context = canvas.getContext("2d");
        let hue = 0;
        const timer = setInterval(() => {
          hue = (hue + 30) % 360;
          if (context == null) return;
          context.fillStyle = `hsl(${hue} 80% 50%)`;
          context.fillRect(0, 0, 80, 60);
        }, 33);
        const peer = new RTCPeerConnection();
        peer.addTrack(canvas.captureStream(30).getVideoTracks()[0]!);
        Reflect.set(globalThis, "sending", { peer, timer });
        await peer.setLocalDescription();
        await new Promise<void>((resolve) => {
          if (peer.iceGatheringState === "complete") resolve();
          peer.onicegatheringstatechange = () => {
            if (peer.iceGatheringState === "complete") resolve();
          };
        });
        return peer.localDescription?.sdp ?? "";
      });
      const pc = new RTCPeerConnection();
      const events: Array<string> = [];
      const received = new Promise<MediaStreamTrack>((resolve) => {
        pc.ontrack = (event) => {
          events.push(`track ${event.track.kind} ${event.track.muted}`);
          resolve(event.track);
        };
      });
      await pc.setRemoteDescription({ type: "offer", sdp });
      await pc.setLocalDescription();
      const answer = await gathered(pc);
      await page.evaluate(async (remote) => {
        const { peer } = Reflect.get(globalThis, "sending") as {
          peer: RTCPeerConnection;
        };
        await peer.setRemoteDescription({ type: "answer", sdp: remote });
      }, answer);
      const track = await received;
      await new Promise<void>((resolve) => {
        track.onunmute = () => {
          events.push(`unmute ${track.muted}`);
          resolve();
        };
      });
      const key = trackBinding.trackCountFrames(
        mediastream.hostTrack(track as unknown as mediastream.MediaStreamTrack),
      );
      await new Promise((resolve) => setTimeout(resolve, 500));
      const [frames] = trackBinding.trackFrames(key);
      const settings = track.getSettings();
      await page.evaluate(() => {
        const { peer, timer } = Reflect.get(globalThis, "sending") as {
          peer: RTCPeerConnection;
          timer: number;
        };
        clearInterval(timer);
        peer.close();
      });
      pc.close();
      expect(events).toEqual(["track video true", "unmute false"]);
      expect(frames).toBeGreaterThan(3);
      expect([settings.width, settings.height]).toEqual([80, 60]);
    }, 30_000);

    it("plays received video in a video element", async () => {
      const sent = await page.evaluate(sendVideo);
      await page.evaluate(acceptVideo, await receiveVideo(sent));
      const played = (await playVideo()) as Record<string, unknown>;
      await page.evaluate(stopVideo);
      expect({ ...played, isRed: true }).toEqual({
        events: ["loadedmetadata", "playing"],
        size: [80, 60],
        state: [4, false, Infinity],
        isRed: true,
        isBlue: false,
      });
    }, 30_000);

    it("resizes a video with its live track like Chromium", async () => {
      const expected = await page.evaluate(resizeVideo);
      expect(expected).toEqual([
        [80, 60],
        [60, 80],
      ]);
      expect(await resizeVideo()).toEqual(expected);
    }, 30_000);

    it("plays remote audio only through a media element", async () => {
      const sdp = await page.evaluate(async () => {
        const context = new AudioContext();
        await context.resume();
        const oscillator = context.createOscillator();
        const destination = context.createMediaStreamDestination();
        oscillator.connect(destination);
        oscillator.start();
        const peer = new RTCPeerConnection();
        peer.addTrack(destination.stream.getAudioTracks()[0]!);
        Reflect.set(globalThis, "tone", { peer, context });
        await peer.setLocalDescription();
        await new Promise<void>((resolve) => {
          if (peer.iceGatheringState === "complete") resolve();
          peer.onicegatheringstatechange = () => {
            if (peer.iceGatheringState === "complete") resolve();
          };
        });
        return peer.localDescription?.sdp ?? "";
      });
      const pc = new RTCPeerConnection();
      const received = new Promise<MediaStreamTrack>((resolve) => {
        pc.ontrack = (event) => resolve(event.track);
      });
      await pc.setRemoteDescription({ type: "offer", sdp });
      await pc.setLocalDescription();
      const answer = await gathered(pc);
      await page.evaluate(async (remote) => {
        const { peer } = Reflect.get(globalThis, "tone") as {
          peer: RTCPeerConnection;
        };
        await peer.setRemoteDescription({ type: "answer", sdp: remote });
      }, answer);
      const track = await received;
      const level = async (
        isDone: (value: number) => boolean,
      ): Promise<number> => {
        const until = Date.now() + 15_000;
        let value = outputLevel();
        while (!isDone(value) && Date.now() < until) {
          await new Promise((resolve) => setTimeout(resolve, 100));
          value = outputLevel();
        }
        return value;
      };
      const isSounding = (value: number): boolean => value > 0.01;
      const isQuiet = (value: number): boolean => value === 0;
      await new Promise((resolve) => setTimeout(resolve, 800));
      const silent = outputLevel();
      const audio = document.createElement("audio");
      audio.srcObject = new MediaStream([track]);
      grantActivation();
      await audio.play();
      const playing = await level(isSounding);
      audio.muted = true;
      const muted = await level(isQuiet);
      audio.muted = false;
      const resumed = await level(isSounding);
      audio.pause();
      const paused = await level(isQuiet);
      await page.evaluate(async () => {
        const { peer, context } = Reflect.get(globalThis, "tone") as {
          peer: RTCPeerConnection;
          context: AudioContext;
        };
        peer.close();
        await context.close();
      });
      pc.close();
      expect([silent, playing > 0.01, muted, resumed > 0.01, paused]).toEqual([
        0,
        true,
        0,
        true,
        0,
      ]);
    }, 90_000);

    it("sends a captured canvas to a Chromium peer", async () => {
      const sent = await sendCanvas();
      await acceptCanvas(await page.evaluate(receiveVideo, sent));
      const played = await page.evaluate(playVideo);
      await stopCanvas();
      expect(played).toEqual({
        events: ["loadedmetadata", "playing"],
        size: [80, 60],
        state: [4, false, Infinity],
        isRed: false,
        isBlue: true,
      });
    }, 30_000);
  },
);
