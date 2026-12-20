import { mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const SOCKET_PATH_LIMIT = 100;
const SINGLETON = "/org.chromium.Chromium.XXXXXX/SingletonSocket";

export function chromiumTmp(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
): { env: NodeJS.ProcessEnv; remove: () => void } {
  const inherited = (env.TMPDIR ?? "/tmp").replace(/\/+$/, "");
  const isLongPlanted = (env.NATIVIUM_SCHEDULER_PLANT ?? "")
    .split(",")
    .includes("long-chromium-tmp");
  if (
    platform !== "linux" ||
    isLongPlanted ||
    `${inherited}${SINGLETON}`.length <= SOCKET_PATH_LIMIT
  )
    return { env, remove: () => {} };
  const dir = mkdtempSync(path.join("/tmp", "nvc-"));
  return {
    env: { ...env, TMPDIR: dir },
    remove: () => {
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
