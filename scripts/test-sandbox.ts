import process from "node:process";

export const SANDBOX = "NATIVIUM_SANDBOX";

const AUDIO = ["com.apple.audio.audiohald", "com.apple.audio.coreaudiod"];
const UNSANDBOXED = ["/bin/ps"];

export function sandboxed(
  command: string,
  args: Array<string>,
): { command: string; args: Array<string> } | undefined {
  if (process.platform !== "darwin") return undefined;
  const services = AUDIO.map((name) => `(global-name ${JSON.stringify(name)})`);
  const tools = UNSANDBOXED.map((tool) => `(literal ${JSON.stringify(tool)})`);
  return {
    command: "/usr/bin/sandbox-exec",
    args: [
      "-p",
      `(version 1)(allow default)(deny mach-lookup ${services.join(" ")})(allow process-exec ${tools.join(" ")} (with no-sandbox))`,
      command,
      ...args,
    ],
  };
}
