import process from "node:process";

export const SANDBOX = "NATIVIUM_SANDBOX";

const AUDIO = ["com.apple.audio.audiohald", "com.apple.audio.coreaudiod"];

export function sandboxed(
  command: string,
  args: Array<string>,
): { command: string; args: Array<string> } | undefined {
  if (process.platform !== "darwin") return undefined;
  const services = AUDIO.map((name) => `(global-name ${JSON.stringify(name)})`);
  return {
    command: "/usr/bin/sandbox-exec",
    args: [
      "-p",
      `(version 1)(allow default)(deny mach-lookup ${services.join(" ")})`,
      command,
      ...args,
    ],
  };
}
