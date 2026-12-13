import { execFileSync } from "node:child_process";

export function simctl(args: Array<string>, seconds = 300): string {
  try {
    return execFileSync("xcrun", ["simctl", ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: seconds * 1000,
      killSignal: "SIGKILL",
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch (error) {
    if ((error as { signal?: string }).signal === "SIGKILL")
      throw new Error(
        `xcrun simctl ${args.join(" ")} ran over ${seconds} s and was stopped`,
      );
    throw error;
  }
}
