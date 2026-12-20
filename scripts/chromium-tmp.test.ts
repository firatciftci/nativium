import { existsSync } from "node:fs";
import { expect, it } from "vitest";
import { chromiumTmp } from "#core-test/fixtures/chromium-tmp";

const SINGLETON = "/org.chromium.Chromium.XXXXXX/SingletonSocket";
const LONG = `/${"t".repeat(89)}`;

function shortened(plant: string): {
  tmp: string;
  didExist: boolean;
  isRemoved: boolean;
} {
  const { env, remove } = chromiumTmp(
    { TMPDIR: LONG, NATIVIUM_SCHEDULER_PLANT: plant },
    "linux",
  );
  const tmp = env.TMPDIR ?? "";
  const didExist = existsSync(tmp);
  remove();
  return { tmp, didExist, isRemoved: !existsSync(tmp) };
}

it("gives Linux Chromium a fresh short TMPDIR, removed on close, when the inherited one is 90 bytes and would put its singleton socket past 100 bytes, keeps a short one, and keeps any TMPDIR on macOS, where Chromium's singleton ignores it, and the control that never shortens keeps the long one", () => {
  expect(LONG).toHaveLength(90);
  const kept = shortened("");
  expect(kept.tmp).not.toBe(LONG);
  expect(`${kept.tmp}${SINGLETON}`.length).toBeLessThanOrEqual(100);
  expect(kept.didExist).toBe(true);
  expect(kept.isRemoved).toBe(true);
  expect(chromiumTmp({ TMPDIR: "/tmp" }, "linux").env.TMPDIR).toBe("/tmp");
  expect(chromiumTmp({ TMPDIR: LONG }, "darwin").env.TMPDIR).toBe(LONG);
  expect(shortened("long-chromium-tmp").tmp).toBe(LONG);
});
