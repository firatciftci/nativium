import { execFileSync, spawn } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import {
  cli,
  emulator,
  output,
  root,
  runningDevApp,
  simulator,
} from "./a11y-snapshot.ts";

const app = path.join(root, "apps/todo");
const flow = path.join(app, "maestro/todo.yaml");
const platform = process.env.SN_SIMULATOR_UDID == null ? "android" : "ios";
const device = platform === "ios" ? simulator() : emulator();
const port = 5180 + Math.floor(Math.random() * 400);

function drive(script: string): string {
  return output("pnpm", [
    "--dir",
    app,
    "nativium",
    "drive",
    "eval",
    "--on",
    platform,
    "--port",
    String(port),
    "--",
    script,
  ]);
}

execFileSync(
  "node",
  [
    path.join(root, `scripts/build-dev-${platform}.ts`),
    "--device",
    platform === "ios" ? device : (process.env.SN_DEVICE ?? ""),
    app,
  ],
  { stdio: "inherit" },
);
const dev = spawn(
  process.execPath,
  [cli, "dev", platform, "--on", device, "--port", String(port)],
  { cwd: app, stdio: ["ignore", "inherit", "inherit"], detached: true },
);
try {
  const deadline = Date.now() + 600_000;
  for (;;) {
    await delay(3000);
    if (dev.exitCode != null) throw new Error("the dev server exited");
    try {
      drive("1");
      break;
    } catch (error) {
      if (Date.now() > deadline) throw error;
    }
  }
  drive(
    `(() => { for (const button of document.querySelectorAll(".delete")) button.click(); return "cleared"; })()`,
  );
  await delay(1000);
  execFileSync(
    process.env.MAESTRO ?? "maestro",
    [
      "--device",
      device,
      "test",
      "-e",
      `APP_ID=${platform === "ios" ? runningDevApp(device) : "dev.nativium.devapp"}`,
      flow,
    ],
    {
      stdio: "inherit",
      env: {
        ...process.env,
        MAESTRO_CLI_NO_ANALYTICS: "1",
        MAESTRO_DISABLE_UPDATE_CHECK: "true",
      },
    },
  );
} finally {
  try {
    if (dev.pid != null) process.kill(-dev.pid);
  } catch {}
}
