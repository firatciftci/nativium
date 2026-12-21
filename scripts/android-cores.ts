import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const CORE_TASK =
  /args\("scripts\/build-android-core\.ts",((?:\s*"[^"]*",)*)\s*nativeDir\.path/;

export function coreBuilds(
  hosts: string,
): Array<{ module: string; flags: Array<string> }> {
  const modules = [
    hosts,
    ...readdirSync(hosts, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.join(hosts, entry.name)),
  ];
  const builds: Array<{ module: string; flags: Array<string> }> = [];
  for (const module of modules) {
    const file = path.join(module, "build.gradle.kts");
    const found = existsSync(file)
      ? CORE_TASK.exec(readFileSync(file, "utf8"))
      : null;
    if (found != null)
      builds.push({
        module,
        flags: [...(found[1] ?? "").matchAll(/"([^"]*)"/g)].map(
          ([, flag = ""]) => flag,
        ),
      });
  }
  return builds;
}

export function buildCores(root: string, abi: string, ndk: string): void {
  const hosts = path.join(root, "hosts", "android");
  const hermes = /^hermesVersion=(.+)$/m.exec(
    readFileSync(path.join(hosts, "gradle.properties"), "utf8"),
  )?.[1];
  if (hermes == null)
    throw new Error(`no hermesVersion in ${hosts}/gradle.properties`);
  for (const { module, flags } of coreBuilds(hosts))
    execFileSync(
      process.execPath,
      [
        "scripts/build-android-core.ts",
        ...flags,
        path.join(module, "build", "nativium-native"),
        hermes,
        abi,
      ],
      {
        cwd: root,
        stdio: ["ignore", "inherit", "inherit"],
        env: { ...process.env, ANDROID_NDK_ROOT: ndk },
      },
    );
}
