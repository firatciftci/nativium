import type { RecorderHost } from "./web/parts/recorder.ts";
import { binding } from "./binding.ts";

const native = binding as {
  recorderCreate?: RecorderHost["create"];
  recorderPause: RecorderHost["pause"];
  recorderResume: RecorderHost["resume"];
  recorderFlush: RecorderHost["flush"];
  recorderStop: RecorderHost["stop"];
  recorderTake: RecorderHost["take"];
  recorderLevel: RecorderHost["level"];
  recorderError: RecorderHost["error"];
  recorderRelease: RecorderHost["release"];
  recorderLive: RecorderHost["live"];
  recorderCapabilities: RecorderHost["capabilities"];
};

export function headlessRecorder(): RecorderHost | null {
  const create = native.recorderCreate;
  if (create == null) return null;
  return {
    create,
    pause: native.recorderPause,
    resume: native.recorderResume,
    flush: native.recorderFlush,
    stop: native.recorderStop,
    take: native.recorderTake,
    level: native.recorderLevel,
    error: native.recorderError,
    release: native.recorderRelease,
    live: native.recorderLive,
    capabilities: native.recorderCapabilities,
  };
}
