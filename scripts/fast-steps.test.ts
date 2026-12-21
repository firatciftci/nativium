import process from "node:process";
import { afterEach, expect, it } from "vitest";
import { vitestSummary } from "./fast-steps.ts";

const saved = process.env.NATIVIUM_SCHEDULER_PLANT;

afterEach(() => {
  if (saved == null) delete process.env.NATIVIUM_SCHEDULER_PLANT;
  else process.env.NATIVIUM_SCHEDULER_PLANT = saved;
});

const LOG = [
  " RUN  v4.1.0 /repo",
  "stderr | packages/core/test/webrtc-wpt.0.test.ts > wPT mediacapture-streams/MediaStreamTrack-getCapabilities.https.html matches Chromium",
  "Chromium reference incomplete (harness: 0, Chromium timeout), reran once",
  "",
  "stderr | packages/core/test/recorder-chromium.1.test.ts > records video/webm (slice null) that Chromium plays",
  "Chromium reference incomplete (the reference recording won't play (DEMUXER_ERROR)), reran once",
  "",
  " Test Files  2 passed (2)",
  "      Tests  14 passed (14)",
  "test cache: reused 0 of 2 files, audited 0, recorded 2",
  "rerun because: no result yet (2)",
].join("\n");

it("counts the Chromium reference reruns in a vitest log into the step's summary, zero when there are none, and the control that drops the count leaves it out", () => {
  expect(vitestSummary(LOG)).toBe(
    "Test Files 2 passed (2), Tests 14 passed (14), test cache: reused 0 of 2 files, audited 0, recorded 2, rerun because: no result yet (2), reference reruns: 2",
  );
  const quiet = LOG.split("\n")
    .filter((line) => !line.startsWith("Chromium reference"))
    .join("\n");
  expect(vitestSummary(quiet)).toMatch(/, reference reruns: 0$/);
  process.env.NATIVIUM_SCHEDULER_PLANT = "drop-reference-reruns";
  expect(vitestSummary(LOG)).not.toContain("reference reruns");
});
