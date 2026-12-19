import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { cache, project } from "./test-cache-fixture.ts";

it(
  "runs tests where the audio services are out of reach, so no test can make coreaudiod ask TCC for the microphone",
  { timeout: 120_000 },
  () => {
    const root = project();
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    writeFileSync(
      path.join(root, "test/audio.test.ts"),
      `import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";
it("can't reach the audio services", () => {
  const played = spawnSync("/usr/bin/afplay", ["-v", "0", "-t", "0.1", "/System/Library/Sounds/Tink.aiff"], { encoding: "utf8" });
  expect(played.status, played.stderr).toBe(1);
  expect(played.stderr).toContain("AudioQueueStart failed");
});
`,
    );
    const { status, output } = cache(root, store);
    expect(status, output).toBe(0);
  },
);
