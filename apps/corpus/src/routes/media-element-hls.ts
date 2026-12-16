import Hls from "hls.js";
import type { Route } from "#probe";

function level(analyser: AnalyserNode): number {
  const samples = new Float32Array(analyser.fftSize);
  analyser.getFloatTimeDomainData(samples);
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return Math.sqrt(sum / samples.length);
}

const route: Route = async (root, probe) => {
  const context = new AudioContext();
  await context.resume();
  const video = document.createElement("video");
  video.playsInline = true;
  video.style.width = "320px";
  video.style.height = "180px";
  root.append(video);
  const analyser = new AnalyserNode(context, { fftSize: 2048 });
  context.createMediaElementSource(video).connect(analyser);
  const hls = new Hls({ startLevel: 0 });
  hls.attachMedia(video);
  hls.loadSource("/fixtures/hls/master.m3u8");
  await probe.waitFor("metadata", () => video.readyState >= 1, 8000);
  await video.play();
  await probe.waitFor("sound", () => level(analyser) > 0.01, 8000);
  video.pause();
  await new Promise((resolve) => setTimeout(resolve, 400));
  probe.equal("paused", level(analyser), 0);
  hls.destroy();
  await context.close();
};

export default route;
