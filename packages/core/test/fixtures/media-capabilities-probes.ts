type Outcome =
  | [string, boolean, boolean, boolean, unknown]
  | [string, string, string];

export async function capabilityAnswers(): Promise<Array<Outcome>> {
  const base = {
    video: { width: 640, height: 360, bitrate: 250_000, framerate: 30 },
    audio: { channels: "2", bitrate: 128_000, samplerate: 44_100 },
  };
  const video = (
    contentType: string,
    extra: Record<string, unknown> = {},
  ): Record<string, unknown> => ({ contentType, ...base.video, ...extra });
  const audio = (
    contentType: string,
    extra: Record<string, unknown> = {},
  ): Record<string, unknown> => ({ contentType, ...base.audio, ...extra });
  const cases: Array<[string, () => Promise<MediaCapabilitiesInfo>]> = [];
  const decode = (label: string, config: unknown): void => {
    cases.push([
      label,
      async () =>
        navigator.mediaCapabilities.decodingInfo(
          config as MediaDecodingConfiguration,
        ),
    ]);
  };
  const encode = (label: string, config: unknown): void => {
    cases.push([
      label,
      async () =>
        navigator.mediaCapabilities.encodingInfo(
          config as MediaEncodingConfiguration,
        ),
    ]);
  };
  const h264 = 'video/mp4; codecs="avc1.42c01e"';
  const aac = 'audio/mp4; codecs="mp4a.40.2"';
  decode("file h264", { type: "file", video: video(h264) });
  decode("source h264", { type: "media-source", video: video(h264) });
  decode("source main", {
    type: "media-source",
    video: video('video/mp4; codecs="avc1.4d401f"', {
      width: 1280,
      height: 720,
    }),
  });
  decode("source hevc", {
    type: "media-source",
    video: video('video/mp4; codecs="hvc1.1.6.L93.B0"'),
  });
  decode("source aac", { type: "media-source", audio: audio(aac) });
  decode("source both", {
    type: "media-source",
    video: video(h264),
    audio: audio(aac),
  });
  decode("file mp3", { type: "file", audio: audio("audio/mpeg") });
  decode("source mp3", { type: "media-source", audio: audio("audio/mpeg") });
  decode("source webm", {
    type: "media-source",
    video: video('video/webm; codecs="vp8"'),
  });
  decode("source bogus codec", {
    type: "media-source",
    video: video('video/mp4; codecs="bogus"'),
  });
  decode("source unknown type", {
    type: "media-source",
    video: video("video/x-unknown"),
  });
  decode("no codecs", { type: "media-source", video: video("video/mp4") });
  decode("two video codecs", {
    type: "media-source",
    video: video('video/mp4; codecs="avc1.42c01e,avc1.4d401f"'),
  });
  decode("audio in video", {
    type: "media-source",
    video: video('video/mp4; codecs="mp4a.40.2"'),
  });
  decode("empty", { type: "media-source" });
  decode("no type", { video: video(h264) });
  decode("bad type", { type: "nope", video: video(h264) });
  decode("bad content type", { type: "file", video: video("nope") });
  decode("missing framerate", {
    type: "file",
    video: { contentType: h264, width: 1, height: 1, bitrate: 1 },
  });
  decode("zero framerate", {
    type: "file",
    video: video(h264, { framerate: 0 }),
  });
  decode("webrtc", { type: "webrtc", video: video("video/H264") });
  decode("hdr", {
    type: "file",
    video: video(h264, { hdrMetadataType: "smpteSt2086" }),
  });
  decode("spatial audio", {
    type: "file",
    audio: audio(aac, { spatialRendering: true }),
  });
  decode("key system", {
    type: "file",
    video: video(h264),
    keySystemConfiguration: { keySystem: "org.w3.clearkey" },
  });
  decode("file webm vp9", {
    type: "file",
    video: video('video/webm; codecs="vp9"'),
  });
  decode("file ogg opus", {
    type: "file",
    audio: audio('audio/ogg; codecs="opus"'),
  });
  decode("file wav", { type: "file", audio: audio("audio/wav") });
  decode("file aac adts", { type: "file", audio: audio("audio/aac") });
  decode("file flac", { type: "file", audio: audio("audio/flac") });
  decode("file quicktime", {
    type: "file",
    video: video('video/quicktime; codecs="avc1.42c01e"'),
  });
  decode("file mp4 no codecs", { type: "file", video: video("video/mp4") });
  decode("file p3", { type: "file", video: video(h264, { colorGamut: "p3" }) });
  decode("file rec2020", {
    type: "file",
    video: video(h264, { colorGamut: "rec2020" }),
  });
  decode("file pq", {
    type: "file",
    video: video(h264, { transferFunction: "pq" }),
  });
  decode("file bad gamut", {
    type: "file",
    video: video(h264, { colorGamut: "nope" }),
  });
  decode("bad channels", {
    type: "file",
    audio: audio(aac, { channels: "x" }),
  });
  decode("webrtc opus", { type: "webrtc", audio: audio("audio/opus") });
  decode("webrtc vp8", { type: "webrtc", video: video("video/VP8") });
  decode("webrtc mp4", { type: "webrtc", video: video(h264) });
  decode("both invalid video", {
    type: "file",
    video: video("nope"),
    audio: audio(aac),
  });
  encode("record h264", { type: "record", video: video(h264) });
  encode("encode empty", { type: "webrtc" });
  encode("encode bad type", { type: "file", video: video(h264) });
  encode("webrtc h264", { type: "webrtc", video: video("video/H264") });
  encode("webrtc vp8", { type: "webrtc", video: video("video/VP8") });
  encode("webrtc opus", { type: "webrtc", audio: audio("audio/opus") });
  encode("webrtc mp4", { type: "webrtc", video: video(h264) });
  encode("webrtc scalability", {
    type: "webrtc",
    video: video("video/VP8", { scalabilityMode: "L1T2" }),
  });
  encode("webrtc bad scalability", {
    type: "webrtc",
    video: video("video/VP8", { scalabilityMode: "nope" }),
  });
  const log: Array<Outcome> = [];
  for (const [label, run] of cases) {
    try {
      const info = await run();
      log.push([
        label,
        info.supported,
        info.smooth,
        info.powerEfficient,
        Object.keys(info)
          .toSorted((left, right) => left.localeCompare(right))
          .join(","),
      ]);
    } catch (error) {
      const failure = error as { name: string; message: string };
      log.push([label, failure.name, failure.message]);
    }
  }
  return log;
}
