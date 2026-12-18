import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";

const root = path.resolve(import.meta.dirname, "..");
const SUITES: Record<string, string> = {
  a11y: "scripts/device-a11y.ts",
  apps: "scripts/apps-device.ts",
  paint: "scripts/device-paint.ts",
  selection: "scripts/device-selection.ts",
  text: "scripts/device-text.ts",
  twins: "scripts/ui-twins.ts",
  wasm: "scripts/wasm-device.ts",
  webrtc: "scripts/webrtc/device.ts",
  windows: "scripts/windows-device.ts",
};

const argv = process.argv.slice(2);
const separator = argv.indexOf("--");
const own = separator === -1 ? argv : argv.slice(0, separator);
const extra = separator === -1 ? [] : argv.slice(separator);
const { values, positionals: names } = parseArgs({
  args: own,
  allowPositionals: true,
  options: {
    on: { type: "string", default: "sn-ios,sn-android" },
    leased: { type: "boolean", default: false },
  },
});
const unknown = names.filter((name) => SUITES[name] == null);
if (names.length === 0 || unknown.length > 0)
  throw new Error(
    `name suites to run (${unknown.length > 0 ? `unknown: ${unknown.join(", ")}; ` : ""}known: ${Object.keys(SUITES).join(", ")})`,
  );

if (values.leased) {
  const device = process.env.SN_DEVICE ?? "";
  const failed: Array<string> = [];
  for (const name of names) {
    const started = Date.now();
    const { status } = spawnSync(
      process.execPath,
      [path.join(root, SUITES[name] ?? ""), ...extra.slice(1)],
      { cwd: root, stdio: "inherit" },
    );
    const seconds = Math.round((Date.now() - started) / 1000);
    if (status !== 0) failed.push(name);
    process.stdout.write(
      `suite ${name} on ${device}: ${status === 0 ? "ok" : "FAILED"} in ${seconds} s\n`,
    );
  }
  process.exitCode = failed.length > 0 ? 1 : 0;
} else {
  const devices = values.on.split(",").filter((device) => device !== "");
  const runs = devices.map(
    async (device) =>
      new Promise<[string, number | null]>((resolve) => {
        const child = spawn(
          process.execPath,
          [
            path.join(root, "scripts/heavy.ts"),
            `--device=${device}`,
            "node",
            "scripts/device-run.ts",
            "--leased",
            ...names,
            ...extra,
          ],
          { cwd: root, stdio: "inherit" },
        );
        child.on("exit", (code) => resolve([device, code]));
      }),
  );
  const results = await Promise.all(runs);
  for (const [device, code] of results)
    process.stdout.write(`${device}: ${code === 0 ? "ok" : "FAILED"}\n`);
  process.exitCode = results.every(([, code]) => code === 0) ? 0 : 1;
}
