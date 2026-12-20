import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Worker } from "node:worker_threads";
import { describe, expect, it } from "vitest";
import { headlessAudio } from "#headless-audio";
import { headlessWebRTC } from "#headless-gl";
import { headlessRecorder } from "#headless-recorder";
import { headlessTracks } from "#headless-tracks";
import { OP } from "#web/parts/webrtc/wire";

const webrtc = headlessWebRTC();
const audio = headlessAudio();
const recorder = headlessRecorder();
const FIXTURE = path.join(
  import.meta.dirname,
  "fixtures",
  "runtime-teardown-worker.ts",
);

type Live = { tracks: number; audio: number; recorders: number; peers: number };

function live(): Live {
  return {
    tracks: headlessTracks.live(),
    audio: audio?.live() ?? 0,
    recorders: recorder?.live() ?? 0,
    peers:
      webrtc?.webrtcCall(
        OP.livePeers,
        new ArrayBuffer(8),
        new ArrayBuffer(8),
        null,
        0,
        0,
      ) ?? 0,
  };
}

async function settled(expected: Live): Promise<Live> {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (JSON.stringify(live()) === JSON.stringify(expected)) break;
    await delay(50);
  }
  return live();
}

describe.runIf(webrtc != null && audio != null && recorder != null)(
  "runtime teardown",
  () => {
    it("releases the capture sources, recorders, audio contexts, and peer connections a runtime created when the runtime is torn down, without close() or stop()", async () => {
      const before = live();
      const worker = new Worker(FIXTURE);
      const exited = new Promise<string>((resolve) => {
        worker.once("exit", () => {
          resolve("exited");
        });
      });
      const reply = async (): Promise<unknown> =>
        Promise.race([
          new Promise<unknown>((resolve, reject) => {
            worker.once("message", resolve);
            worker.once("error", reject);
          }),
          exited,
        ]);
      expect(await reply()).toBe("ready");
      worker.postMessage("ping");
      expect(await reply()).toBe("alive");
      const running = live();
      expect(running.tracks).toBeGreaterThan(before.tracks);
      expect(running.audio).toBeGreaterThan(before.audio);
      expect(running.recorders).toBeGreaterThan(before.recorders);
      expect(running.peers).toBeGreaterThan(before.peers);
      await worker.terminate();
      expect(await settled(before)).toEqual(before);
    }, 60_000);
  },
);
