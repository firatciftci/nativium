import { Howl, Howler } from "howler";
import type { Route } from "#probe";

function wav(seconds: number): string {
  const rate = 8000;
  const samples = Math.round(rate * seconds);
  const buffer = new ArrayBuffer(44 + samples * 2);
  const view = new DataView(buffer);
  const text = (offset: number, value: string): void => {
    for (const [index, char] of [...value].entries())
      view.setUint8(offset + index, char.codePointAt(0) ?? 0);
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + samples * 2, true);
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
  view.setUint32(40, samples * 2, true);
  for (let index = 0; index < samples; index++)
    view.setInt16(
      44 + index * 2,
      Math.round(Math.sin((index / rate) * 440 * 2 * Math.PI) * 8000),
      true,
    );
  return URL.createObjectURL(new Blob([buffer], { type: "audio/wav" }));
}

const route: Route = async (_root, probe) => {
  const source = wav(0.3);
  probe.equal("codec", Howler.codecs("wav"), true);
  const events: Array<string> = [];
  const sound = new Howl({ src: [source], format: ["wav"], volume: 0.2 });
  probe.observe("usingWebAudio", Howler.usingWebAudio);
  probe.equal("web audio", Howler.usingWebAudio, true);
  await new Promise<void>((resolve, reject) => {
    sound.once("load", () => resolve());
    sound.once("loaderror", (_, error) =>
      reject(new Error(`loaderror ${String(error)}`)),
    );
  });
  probe.near("duration", sound.duration(), 0.3, 0.02);
  sound.on("play", () => events.push("play"));
  sound.on("end", () => events.push("end"));
  sound.play();
  await probe.waitFor("ended", () => events.includes("end"), 5000);
  probe.equal("events", events, ["play", "end"]);
  sound.unload();
  URL.revokeObjectURL(source);
};

export default route;
