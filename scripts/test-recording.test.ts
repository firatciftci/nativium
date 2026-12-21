import { chmodSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { cache, project } from "./test-cache-fixture.ts";
import {
  recordingRefusal,
  SHARED_STORE,
  silentRecording,
} from "./test-recording.ts";

const saved = process.env.NATIVIUM_SCHEDULER_PLANT;
const made: Array<string> = [];

afterEach(() => {
  if (saved == null) delete process.env.NATIVIUM_SCHEDULER_PLANT;
  else process.env.NATIVIUM_SCHEDULER_PLANT = saved;
});

afterAll(() => {
  for (const dir of made) {
    chmodSync(dir, 0o755);
    rmSync(dir, { recursive: true, force: true });
  }
});

function folder(mode: number): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "nativium-recording-"));
  chmodSync(dir, mode);
  made.push(dir);
  return dir;
}

describe("the test cache records a pass", () => {
  it("only from inside a scheduler job when it writes the shared store, and the control record-outside-job records from anywhere", () => {
    const sealed = folder(0o555);
    expect(recordingRefusal({}, sealed)).toMatch(
      /^this run is not inside a scheduler job/,
    );
    expect(recordingRefusal({ NATIVIUM_JOB_ENV: "0123" }, sealed)).toBeNull();
    expect(
      recordingRefusal({ NATIVIUM_TEST_STORE: "/tmp/own-store" }, sealed),
    ).toBeNull();
    process.env.NATIVIUM_SCHEDULER_PLANT = "record-outside-job";
    expect(recordingRefusal({}, sealed)).toBeNull();
  });

  it("only from inside a scheduler job when NATIVIUM_TEST_STORE names the shared store, however it spells it, and the control shared-store-by-name takes any named store for the run's own", () => {
    const sealed = folder(0o555);
    for (const named of [
      SHARED_STORE,
      `${SHARED_STORE}${path.sep}`,
      path.join(SHARED_STORE, "..", "test-results"),
    ])
      expect(recordingRefusal({ NATIVIUM_TEST_STORE: named }, sealed)).toMatch(
        /^this run is not inside a scheduler job/,
      );
    expect(
      recordingRefusal(
        { NATIVIUM_TEST_STORE: SHARED_STORE, NATIVIUM_JOB_ENV: "0123" },
        sealed,
      ),
    ).toBeNull();
    process.env.NATIVIUM_SCHEDULER_PLANT = "shared-store-by-name";
    expect(
      recordingRefusal({ NATIVIUM_TEST_STORE: SHARED_STORE }, sealed),
    ).toBeNull();
  });

  it("only while no plant variable is set, and the control record-planted records under one", () => {
    const sealed = folder(0o555);
    const job = { NATIVIUM_JOB_ENV: "0123" };
    expect(
      recordingRefusal(
        { ...job, NATIVIUM_SCHEDULER_PLANT: "no-detach" },
        sealed,
      ),
    ).toBe("NATIVIUM_SCHEDULER_PLANT is set, so this run may be a control");
    expect(recordingRefusal({ ...job, SN_PLANTED: "1" }, sealed)).toBe(
      "SN_PLANTED is set, so this run may be a control",
    );
    expect(
      recordingRefusal({ ...job, NATIVIUM_SCHEDULER_PLANT: "" }, sealed),
    ).toBeNull();
    process.env.NATIVIUM_SCHEDULER_PLANT = "record-planted";
    expect(
      recordingRefusal(
        { ...job, NATIVIUM_SCHEDULER_PLANT: "no-detach" },
        sealed,
      ),
    ).toBeNull();
  });

  it("only from a sandboxed run, one that can't write the folder it probes, leaving no probe behind, and the control record-unsandboxed records from an open one", () => {
    const job = { NATIVIUM_JOB_ENV: "0123" };
    const open = folder(0o755);
    expect(recordingRefusal(job, open)).toBe(
      `this run can write ${open}, so it isn't sandboxed`,
    );
    expect(readdirSync(open)).toEqual([]);
    expect(recordingRefusal(job, folder(0o555))).toBeNull();
    process.env.NATIVIUM_SCHEDULER_PLANT = "record-unsandboxed";
    expect(recordingRefusal(job, open)).toBeNull();
  });

  it("inside a job, says why when a run passed files it could record and recorded none, and stays quiet when it recorded one, ran outside a job, or passed only files it can't record", () => {
    const quiet = {
      isJob: true,
      passes: 3,
      recordable: 2,
      recorded: 2,
      refusal: null,
      unhandled: 0,
    };
    expect(silentRecording(quiet)).toBeNull();
    expect(silentRecording({ ...quiet, isJob: false, recorded: 0 })).toBeNull();
    expect(
      silentRecording({ ...quiet, recordable: 0, recorded: 0 }),
    ).toBeNull();
    expect(
      silentRecording({ ...quiet, recorded: 0, refusal: "a reason" }),
    ).toBe("a reason");
    expect(silentRecording({ ...quiet, recorded: 0 })).toBe(
      "the store took none of 2 records with complete keys",
    );
    expect(
      silentRecording({ ...quiet, recordable: 0, recorded: 0, unhandled: 1 }),
    ).toBe(
      "vitest reported 1 unhandled errors, so it trusted none of 3 passing files",
    );
  });

  it("inside a job, the plant refuse-always records nothing and prints why in the part's summary", () => {
    const root = project();
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    made.push(root, store);
    const planted = cache(root, store, {
      NATIVIUM_JOB_ENV: "0123456789abcdef",
      NATIVIUM_SCHEDULER_PLANT: "refuse-always",
    });
    expect(planted.status, planted.output).toBe(0);
    expect(planted.output).toContain(
      "test cache: recorded nothing inside a job: the plant refuse-always refuses every record",
    );
  }, 240_000);

  it("from a run that test-cache refuses, it records nothing and says why, and records once the reason is gone", () => {
    const root = project();
    const store = mkdtempSync(path.join(os.tmpdir(), "nativium-cache-store-"));
    made.push(root, store);
    const planted = cache(root, store, {
      SN_PLANTED: "1",
      NATIVIUM_JOB_ENV: "0123456789abcdef",
    });
    expect(planted.status, planted.output).toBe(0);
    expect(planted.output).toContain(
      "test cache: recorded nothing inside a job: SN_PLANTED is set, so this run may be a control",
    );
    expect(planted.output).toMatch(/recorded 0\b/);
    const kept = cache(root, store);
    expect(kept.status, kept.output).toBe(0);
    expect(kept.output).not.toContain("recording nothing");
    expect(kept.output).toMatch(/recorded [1-9]/);
  }, 240_000);
});
