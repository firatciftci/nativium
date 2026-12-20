import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";

type Suite = { cases: Array<string>; files: Array<string> };

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { suites: { type: "string" } },
});
const count = Number(positionals[0] ?? 10);
const state = path.join(
  process.env.NATIVIUM_WPT_ALONE_STATE ??
    path.join(os.homedir(), ".cache/nativium/wpt-alone"),
  "isolated.json",
);

async function builtIn(): Promise<Array<Suite>> {
  const { WEBRTC_ENCODED, WEBRTC_SUBSET } =
    await import("../packages/core/test/webrtc-wpt.ts");
  const { WEBAUDIO_SUBSET } =
    await import("../packages/core/test/webaudio-wpt.ts");
  const shards = (name: string, parts: number) =>
    Array.from(
      { length: parts },
      (_, index) => `packages/core/test/${name}.${index}.test.ts`,
    );
  return [
    { cases: WEBRTC_SUBSET, files: shards("webrtc-wpt", 6) },
    { cases: WEBRTC_ENCODED, files: shards("webrtc-encoded-wpt", 3) },
    {
      cases: WEBAUDIO_SUBSET,
      files: ["packages/core/test/webaudio-wpt.test.ts"],
    },
  ];
}

function readState(): Record<string, number> {
  try {
    return JSON.parse(readFileSync(state, "utf8")) as Record<string, number>;
  } catch {
    return {};
  }
}

const suites =
  values.suites == null
    ? await builtIn()
    : (JSON.parse(readFileSync(values.suites, "utf8")) as Array<Suite>);
const isolated = readState();
const candidates: Array<{ name: string; file: string; at: number }> = [];
for (const { cases, files } of suites)
  for (const [index, name] of cases.entries())
    candidates.push({
      name,
      file: files[index % files.length] ?? "",
      at: isolated[name] ?? 0,
    });
const picked = candidates
  .toSorted((left, right) => left.at - right.at)
  .slice(0, count);
const failed: Array<string> = [];
for (const { name, file } of picked) {
  const started = performance.now();
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [path.join(import.meta.dirname, "test-cache.ts"), file],
    {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, SN_WPT_ONLY: name, NATIVIUM_TEST_AUDIT: "1" },
    },
  );
  const seconds = ((performance.now() - started) / 1000).toFixed(1);
  if (status === 0) {
    process.stdout.write(`alone ok: ${name} (${file}, ${seconds} s)\n`);
    isolated[name] = Date.now();
    continue;
  }
  failed.push(name);
  const reason =
    `${stdout}${stderr}`
      .split("\n")
      .find((line) =>
        /×|AssertionError|Error:|infrastructure failure/.test(line),
      )
      ?.trim()
      .slice(0, 200) ?? `exit ${status}`;
  process.stdout.write(
    `alone FAILED: ${name} failed when it ran alone in ${file} (${seconds} s): ${reason}; rerun with SN_WPT_ONLY=${JSON.stringify(name)} NATIVIUM_TEST_AUDIT=1 node scripts/test-cache.ts ${file}\n`,
  );
}
mkdirSync(path.dirname(state), { recursive: true });
writeFileSync(state, `${JSON.stringify(isolated, null, 2)}\n`);
process.stdout.write(
  `wpt alone: ${picked.length - failed.length} of ${picked.length} cases passed alone, the least recently isolated first\n`,
);
process.exitCode = failed.length > 0 ? 1 : 0;
