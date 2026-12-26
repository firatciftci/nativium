import type { ServerResponse } from "node:http";
import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import type { BundleManifest } from "#cli/updates";
import { publicKeyOf } from "#cli/updates";
import { adb } from "./adb.ts";
import { isEventually, listen, suiteExit, target } from "./device.ts";
import { simctl } from "./simctl.ts";

const ID = "dev.nativium.updatesprobe";
const root = path.resolve(import.meta.dirname, "..");
const { platform, udid = "", serial = "" } = target();
const isIos = platform === "ios";
const isControl = process.env.NATIVIUM_DEVICE_CONTROL === "updates";
const results: Array<[string, boolean]> = [];

function check(name: string, got: unknown, expected: unknown): void {
  const isPassing = got === expected;
  results.push([name, isPassing]);
  process.stdout.write(
    `${isPassing ? "ok" : "FAILED"} ${name}${isPassing ? "" : ` (${String(got)}, not ${String(expected)})`}\n`,
  );
}

function newKey(): string {
  return generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({
    type: "pkcs8",
    format: "pem",
  });
}

const [key, laterKey, strangerKey] = [newKey(), newKey(), newKey()];
const app = mkdtempSync(
  path.join(root, "packages/core/test/fixtures/.dev-updates-"),
);
const served = path.join(app, "served");
const starts: Array<string> = [];
const notices: Array<boolean> = [];
const wasm: Array<number> = [];
const found: Array<string | null> = [];
const asked: Array<string> = [];

function serve(url: string, response: ServerResponse): void {
  const file = path.join(served, path.normalize(url));
  if (url === "/next") {
    response.end(asked.pop() ?? "wait");
  } else if (existsSync(file)) {
    response.end(readFileSync(file));
  } else {
    response.writeHead(404).end();
  }
}

const NEED = isIos
  ? "purpose:NSCameraUsageDescription"
  : "permission:android.permission.CAMERA";
const server = createServer((request, response) => {
  response.setHeader("access-control-allow-origin", "*");
  if (request.method !== "POST") {
    serve(request.url ?? "", response);
    return;
  }
  const chunks: Array<Uint8Array> = [];
  request.on("data", (chunk: Uint8Array) => {
    chunks.push(chunk);
  });
  request.on("end", () => {
    const report = JSON.parse(Buffer.concat(chunks).toString()) as {
      started?: string;
      hasNotices?: boolean;
      wasm?: number;
      found?: string | null;
    };
    if (report.started != null) starts.push(report.started);
    if (report.hasNotices != null) notices.push(report.hasNotices);
    if (report.wasm != null) wasm.push(report.wasm);
    if (report.found !== undefined) found.push(report.found);
    response.end();
  });
});
const port = await listen(server);
const url = `http://localhost:${port}/`;

const MAIN = `import { updates } from "@nativium/core/native";

async function send(report: { started?: string; hasNotices?: boolean; wasm?: number; found?: string | null }): Promise<void> {
  await fetch("${url}report", { method: "POST", body: JSON.stringify(report) });
}

if (version === "slow") await new Promise((resolve) => setTimeout(resolve, 8000));
document.body.textContent = version;
if (import.meta.env.NATIVIUM_PLATFORM === "ios")
  try {
    const response = await fetch(\`\${import.meta.env.BASE_URL}value.wasm\`);
    const { instance } = await WebAssembly.instantiate(await response.arrayBuffer());
    await send({ wasm: (instance.exports.value as () => number)() });
  } catch (error) {
    console.error(error);
    await send({ wasm: -1 });
  }
async function hasNotices(): Promise<boolean> {
  try {
    const response = await fetch(\`\${import.meta.env.BASE_URL}licenses.json\`);
    const licenses = await response.json() as Array<{ name: string }>;
    return licenses.some(({ name }) => name === "hermes");
  } catch {
    return false;
  }
}

setTimeout(async () => send({ started: version, hasNotices: await hasNotices() }), 500);
setInterval(async () => {
  const response = await fetch("${url}next");
  if ((await response.text()) !== "check") return;
  try {
    const update = await updates.update();
    await send({ found: update == null ? null : "update" });
  } catch (error) {
    await send({ found: error instanceof Error ? error.name : String(error) });
  }
}, 250);
`;

function valueModule(value: number): Uint8Array {
  const type = [1, 5, 1, 0x60, 0, 1, 0x7f];
  const exported = [7, 9, 1, 5, ...Buffer.from("value"), 0, 0];
  const code = [10, 6, 1, 4, 0, 0x41, value, 0x0b];
  return Uint8Array.from([
    0,
    ...Buffer.from("asm"),
    1,
    0,
    0,
    0,
    ...type,
    3,
    2,
    1,
    0,
    ...exported,
    ...code,
  ]);
}

const VERSIONS = ["store", "good", "crashing", "slow", "later"];

function nativium(version: string, args: Array<string>): void {
  writeFileSync(
    path.join(app, "public/value.wasm"),
    valueModule(VERSIONS.indexOf(version)),
  );
  writeFileSync(
    path.join(app, "main.ts"),
    `const version: string = "${version}";\n${MAIN}`,
  );
  execFileSync(
    process.execPath,
    [path.join(root, "packages/cli/src/cli.ts"), ...args],
    { cwd: app, stdio: ["ignore", "inherit", "inherit"] },
  );
}

function publish(folder: string): void {
  rmSync(served, { recursive: true, force: true });
  cpSync(folder, served, { recursive: true });
}

function buildUpdate(version: string, sequence: number): string {
  nativium(version, [
    "update",
    platform,
    "--key",
    path.join(app, "key.pem"),
    "--sequence",
    String(sequence),
  ]);
  const folder = path.join(app, "updates", version);
  cpSync(path.join(app, "dist/update"), folder, { recursive: true });
  return folder;
}

function publishChanged(
  folder: string,
  change: Partial<BundleManifest>,
  privateKey = key,
): void {
  publish(folder);
  const file = path.join(served, `${platform}.json`);
  const envelope = JSON.parse(readFileSync(file, "utf8")) as {
    manifest: string;
  };
  const manifest = JSON.stringify({
    ...(JSON.parse(envelope.manifest) as BundleManifest),
    ...change,
  });
  const signature = sign(
    "sha256",
    Buffer.from(`nativium update 1\n${manifest}`),
    privateKey,
  ).toString("base64");
  writeFileSync(file, JSON.stringify({ format: 1, manifest, signature }));
}

function changeFiles(change: (bytes: Buffer) => Uint8Array): void {
  const folder = path.join(served, "files");
  for (const name of readdirSync(folder)) {
    const file = path.join(folder, name);
    writeFileSync(file, change(readFileSync(file)));
  }
}

const started: Array<number> = [];

function crash(): void {
  const pid = started.at(-1);
  if (pid != null) process.kill(pid, "SIGKILL");
  else adb(serial, ["shell", "am", "force-stop", ID]);
}

function start(): void {
  if (isIos)
    started.push(
      Number(
        simctl(["launch", "--terminate-running-process", udid, ID])
          .trim()
          .split(": ")
          .at(-1),
      ),
    );
  else
    adb(serial, [
      "shell",
      "am",
      "start",
      "-S",
      "-W",
      "-n",
      `${ID}/dev.nativium.NativiumActivity`,
    ]);
}

async function launch(): Promise<string | undefined> {
  const count = starts.length;
  start();
  await isEventually(() => starts.length > count, 60_000);
  return starts[count];
}

function goHome(): void {
  if (isIos) simctl(["launch", udid, "com.apple.Preferences"]);
  else adb(serial, ["shell", "input", "keyevent", "KEYCODE_HOME"]);
}

function stored(): Array<string> {
  if (isIos) {
    const data = simctl(["get_app_container", udid, ID, "data"]).trim();
    return readdirSync(
      path.join(data, "Library/Application Support/dev.nativium.updates"),
    );
  }
  const folder = `/data/user/0/${ID}/no_backup/dev.nativium.updates`;
  return adb(serial, ["shell", "su", "0", "ls", folder]).trim().split(/\s+/);
}

async function ask(): Promise<string | null | undefined> {
  const count = found.length;
  asked.push("check");
  await isEventually(() => found.length > count, 60_000);
  return found[count];
}

function builtApp(): string {
  const folder = path.join(app, "dist", platform);
  const extension = isIos ? ".app" : ".apk";
  const built = readdirSync(folder, { recursive: true, encoding: "utf8" }).find(
    (name) => name.endsWith(extension),
  );
  if (built == null) throw new Error(`no ${extension} in ${folder}`);
  return path.join(folder, built);
}

function bundleIn(built: string): string {
  if (isIos) return path.join(built, "app");
  const folder = path.join(app, "unpacked");
  execFileSync("unzip", ["-q", built, "assets/app/*", "-d", folder]);
  return path.join(folder, "assets/app");
}

function checkStoreBuild(): void {
  const bundle = bundleIn(builtApp());
  const { files, needs } = JSON.parse(
    readFileSync(path.join(bundle, "update.json"), "utf8"),
  ) as BundleManifest;
  const held = new Set(
    readdirSync(bundle, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name !== "update.json")
      .map((entry) => {
        const file = path.join(entry.parentPath, entry.name);
        const hash = createHash("sha256").update(readFileSync(file));
        return `${path.relative(bundle, file)} ${hash.digest("hex")}`;
      }),
  );
  const listed = new Set(
    Object.entries(files).map(([file, { hash }]) => `${file} ${hash}`),
  );
  check(
    "the store build lists exactly the files it holds",
    [...held, ...listed]
      .filter((file) => !held.has(file) || !listed.has(file))
      .join(", "),
    "",
  );
  check(
    "a config hook's setting is in what it needs",
    needs.includes(NEED),
    true,
  );
}

function install(): void {
  const built = builtApp();
  uninstall();
  if (isIos) simctl(["install", udid, built]);
  else {
    adb(serial, ["install", "-r", built]);
    adb(serial, ["reverse", `tcp:${port}`, `tcp:${port}`]);
  }
}

function uninstall(): void {
  try {
    if (isIos) simctl(["uninstall", udid, ID]);
    else adb(serial, ["uninstall", ID]);
  } catch {}
}

const files = {
  "index.html":
    '<!doctype html><html lang="en"><body><script type="module" src="/main.ts"></script></body></html>\n',
  "key.pem": key,
  "package.json": JSON.stringify({
    name: "updates-probe",
    version: "1.0.0",
    private: true,
    type: "module",
  }),
  "vite.config.ts": `import { nativium } from "@nativium/vite";

export default {
  plugins: [
    nativium({
      entry: "/main.ts",
      app: {
        name: "Updates",
        id: "${ID}",
        updates: {
          url: "${url}",
          publicKeys: ${JSON.stringify([key, laterKey].map((item) => publicKeyOf(item)))},
        },
      },
      hooks: {
        ios: ({ plists }) => {
          plists.Updates.info.NSCameraUsageDescription = "Scans codes";
        },
        android: ({ manifest }) => {
          (manifest.permissions ??= []).push("android.permission.CAMERA");
        },
      },
    }),
  ],
};
`,
};

async function checkUpdates(good: string): Promise<void> {
  const crashing = buildUpdate("crashing", 300);
  const slow = buildUpdate("slow", 350);
  const later = buildUpdate("later", 400);

  checkStoreBuild();
  install();
  check("the store build runs first", await launch(), "store");
  check("it serves the native code's licenses", notices[0], true);
  if (isIos) check("it runs its WebAssembly", wasm.at(-1), 0);
  publish(good);
  check("an update is installed", await ask(), "update");
  check("the next launch runs it", await launch(), "good");
  check("it keeps the native code's licenses", notices.at(-1), true);
  if (isIos) check("its changed WebAssembly runs on iOS", wasm.at(-1), 1);
  await delay(12_000);

  publishChanged(later, { sequence: 150 });
  check("a replayed update isn't news", await ask(), null);
  publishChanged(later, { app: "com.example.other" });
  check("another app's update is refused", await ask(), "SecurityError");
  publishChanged(later, { platform: isIos ? "android" : "ios" });
  check("the other platform's update is refused", await ask(), "SecurityError");
  publishChanged(later, { needs: ["family:unknown"] });
  check(
    "an update that needs another family is refused",
    await ask(),
    "NotSupportedError",
  );
  publishChanged(later, {}, strangerKey);
  check(
    "an update signed with another key is refused",
    await ask(),
    "SecurityError",
  );
  publish(later);
  changeFiles((bytes) => Buffer.concat([bytes, Buffer.alloc(1)]));
  check("a file over its size is refused", await ask(), "SecurityError");
  publish(later);
  changeFiles((bytes) => bytes.map((byte) => byte ^ 1));
  check("a changed file is refused", await ask(), "SecurityError");
  check(
    "a refused update leaves no partial folder",
    stored().filter((name) => name.endsWith(".partial")).length,
    0,
  );
  check("the app keeps what it had", await launch(), "good");
  await delay(12_000);

  publish(crashing);
  check("an update that will crash is installed", await ask(), "update");
  for (const [time, seconds] of [
    ["first", 1],
    ["second", 1],
    ["third", 5],
  ] as const) {
    check(
      `the crashing update runs a ${time} time`,
      await launch(),
      "crashing",
    );
    await delay(seconds * 1000);
    crash();
  }
  check("the fourth launch goes back", await launch(), "good");
  check("the dropped update isn't installed again", await ask(), null);

  publish(slow);
  check("a slow update is installed", await ask(), "update");
  start();
  await delay(4000);
  goHome();
  await delay(1500);
  crash();
  check(
    "leaving before the first frame doesn't drop it",
    await launch(),
    "slow",
  );

  publishChanged(later, {}, laterKey);
  check("the second key signs an update", await ask(), "update");
  check("the next launch runs that one", await launch(), "later");
  publishChanged(later, { sequence: 500 });
  check("the replaced key can't sign another", await ask(), "SecurityError");
}

try {
  for (const [name, text] of Object.entries(files))
    writeFileSync(path.join(app, name), text);
  mkdirSync(path.join(app, "node_modules/@nativium"), { recursive: true });
  mkdirSync(path.join(app, "public"));
  symlinkSync(
    path.join(root, "packages/core"),
    path.join(app, "node_modules/@nativium/core"),
  );

  nativium("store", [
    "build",
    platform,
    isIos ? "--simulator" : "--debug-key",
    "--driver",
    "--sequence",
    "100",
  ]);
  const good = buildUpdate("good", 200);
  if (!isControl) await checkUpdates(good);
  else {
    install();
    await launch();
    publishChanged(good, { sequence: 201 });
    const file = path.join(served, `${platform}.json`);
    const { signature } = JSON.parse(
      readFileSync(path.join(good, `${platform}.json`), "utf8"),
    ) as { signature: string };
    const changed = JSON.parse(readFileSync(file, "utf8")) as object;
    writeFileSync(file, JSON.stringify({ ...changed, signature }));
    const answer = await ask();
    check("an update whose text changed after it was signed", answer, "update");
    if (answer === "SecurityError")
      process.stdout.write(
        "control detected: the signature of an update whose text changed after it was signed\n",
      );
  }
} finally {
  uninstall();
  if (!isIos) adb(serial, ["reverse", "--remove-all"]);
  server.close();
  server.closeAllConnections();
  rmSync(app, { recursive: true, force: true });
}

process.exitCode = suiteExit(results);
