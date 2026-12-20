import { parentPort } from "node:worker_threads";
import { binding } from "#binding";
import { headlessWebRTC } from "#headless-gl";
import { trackBinding } from "#headless-tracks";
import { OP, Wire } from "#web/parts/webrtc/wire";

const host = headlessWebRTC();
if (host == null) throw new Error("no headless WebRTC");
const VIDEO = 1;
const AUDIO = 2;
const captured: Array<number> = [];
for (const kind of [VIDEO, AUDIO]) {
  const track = trackBinding.trackFakeCapture(kind, 320, 240, 30, 48_000, 1);
  trackBinding.trackAdopt(track);
  trackBinding.trackAdopt(trackBinding.trackClone(track));
  captured.push(track);
}
const wire = new Wire(host);
const channel = host.webrtcLoad(() => {});
for (let index = 0; index < 2; index += 1)
  wire
    .number(channel)
    .number(0)
    .string("all")
    .string("balanced")
    .string("require")
    .number(0)
    .number(0)
    .flag(false)
    .call(OP.createPeer);
const native = binding as {
  recorderCreate: (config: string, events: () => void) => number;
  audioContext: (options: string, events: () => void) => number;
  audioCreate: (context: number, kind: string, options: string) => number;
  audioCall: (id: number, method: string, args: Array<number>) => number;
};
native.recorderCreate(
  JSON.stringify({
    container: "webm",
    audio: { track: captured[1], codec: "opus", bitrate: 64_000 },
  }),
  () => {},
);
const context = native.audioContext("{}", () => {});
const oscillator = native.audioCreate(context, "oscillator", "{}");
const destination = native.audioCreate(context, "destination", "{}");
native.audioCall(oscillator, "connect", [destination, 0, 0]);
native.audioCall(oscillator, "param:frequency", []);
native.audioCall(oscillator, "start", [0]);
native.audioCall(context, "resume", []);
parentPort?.on("message", () => {
  parentPort?.postMessage("alive");
});
parentPort?.postMessage("ready");
