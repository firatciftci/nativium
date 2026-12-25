import type { AddressInfo } from "node:net";
import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import process from "node:process";
import { adb } from "./adb.ts";
import { isEventually, target } from "./device.ts";

type Check = (name: string, isPassing: boolean) => void;
type Drive = (op: "eval" | "tap", args: Array<string>) => Promise<unknown>;

const { platform, udid = "", serial = "" } = target();
const PAGE = `<body style="margin:0;height:100vh" onclick="open()"><script>
  parent.postMessage("shown", "*");
  try { top.Reflect.get = null; parent.postMessage("reached", "*"); } catch {}
  onblur = () => parent.postMessage("left", "*");
</script>`;

function processes(...args: Array<string>): Array<number> {
  const { stdout } = spawnSync("pgrep", args, { encoding: "utf8" });
  return stdout.split("\n").filter(Boolean).map(Number);
}

function simulatorWebProcesses(): Array<number> {
  return processes("-f", `launchd_sim .*${udid}`).flatMap((launcher) =>
    processes("-P", String(launcher), "-f", "WebContentExtension"),
  );
}

function emulatorWebProcesses(): Array<number> {
  return adb(serial, ["shell", "ps", "-A"])
    .split("\n")
    .filter((line) => /webview.*sandboxed_process/iu.test(line))
    .map((line) => Number(line.trim().split(/\s+/u, 2)[1]));
}

function didEndWebProcesses(shown: string, check: Check): boolean {
  const found =
    platform === "ios" ? simulatorWebProcesses() : emulatorWebProcesses();
  for (const pid of found)
    if (platform === "ios") process.kill(pid, "SIGKILL");
    else adb(serial, ["shell", "su", "0", "kill", "-9", String(pid)]);
  const isEnded = found.length > 0;
  check(
    `the guard ended the web processes with ${shown} open: ${found.length}`,
    isEnded,
  );
  return isEnded;
}

function provider(): ReturnType<typeof createServer> {
  const answers: Record<string, unknown> = {
    "/config.json": {
      accounts_endpoint: "/accounts",
      id_assertion_endpoint: "/assert",
      login_url: "/login",
    },
    "/accounts": { accounts: [] },
  };
  return createServer((request, response) => {
    const answer = answers[request.url ?? ""];
    response.writeHead(200, {
      "content-type": answer == null ? "text/html" : "application/json",
      "access-control-allow-origin": request.headers.origin ?? "*",
      "access-control-allow-credentials": "true",
    });
    response.end(answer == null ? "<p>Sign in</p>" : JSON.stringify(answer));
  });
}

async function didSignInEnd(drive: Drive, check: Check): Promise<boolean> {
  const seen: Array<string> = [];
  const server = provider();
  server.on("request", ({ url = "" }) => {
    seen.push(url);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;
  adb(serial, ["reverse", `tcp:${port}`, `tcp:${port}`]);
  try {
    await drive("eval", [
      `globalThis.signedIn = "waiting"; document.querySelector(".plus").addEventListener("click", () => { navigator.credentials.get({ identity: { mode: "active", providers: [{ configURL: "http://localhost:${port}/config.json", clientId: "1" }] } }).then(() => { signedIn = "in"; }, (error) => { signedIn = error.name; }); }, { once: true })`,
    ]);
    await drive("tap", [".plus"]);
    const isOpen = await isEventually(async () => seen.includes("/login"));
    if (!isOpen || (await drive("eval", ["signedIn"])) !== "waiting")
      return false;
    return (
      didEndWebProcesses("a sign-in", check) &&
      (await isEventually(
        async () => (await drive("eval", ["signedIn"])) !== "waiting",
      ))
    );
  } finally {
    server.close();
    adb(serial, ["reverse", "--remove", `tcp:${port}`]);
  }
}

export async function checkWebProcesses(
  drive: Drive,
  check: Check,
): Promise<void> {
  const count = async (message: string): Promise<number> =>
    Number(
      await drive("eval", [
        `heard.filter((each) => each === ${JSON.stringify(message)}).length`,
      ]),
    );
  await drive("eval", [
    `{
      const frame = document.createElement("iframe");
      frame.id = "framed";
      frame.setAttribute("sandbox", "allow-scripts allow-popups");
      frame.style.cssText = "position: fixed; inset: 0; width: 100vw; height: 100vh; z-index: 9";
      frame.srcdoc = ${JSON.stringify(PAGE)};
      globalThis.mark = "kept";
      globalThis.heard = [];
      addEventListener("message", (event) => heard.push(event.data));
      document.body.append(frame);
    }`,
  ]);
  const isShown = await isEventually(async () => (await count("shown")) === 1);
  check(
    "a page without 'allow-same-origin' can't reach the app's built-ins",
    isShown && (await count("reached")) === 0,
  );
  if (platform === "android") {
    const [width = 0, height = 0] = (
      /(\d+)x(\d+)/u.exec(adb(serial, ["shell", "wm", "size"]))?.slice(1) ?? []
    ).map(Number);
    adb(serial, [
      "shell",
      "input",
      "tap",
      String(Math.round(width / 2)),
      String(Math.round(height / 2)),
    ]);
    await isEventually(async () => (await count("left")) > 0, 5000);
  }
  const isEnded = didEndWebProcesses(
    platform === "ios" ? "a frame" : "a frame and a blank window",
    check,
  );
  check(
    "a frame comes back after its web process ends, and the app goes on",
    isEnded &&
      (await isEventually(async () => (await count("shown")) === 2)) &&
      (await drive("eval", ["mark"])) === "kept",
  );
  await drive("eval", ['document.querySelector("#framed").remove()']);
  if (platform === "android")
    check(
      "a sign-in ends when its web process does",
      (await didSignInEnd(drive, check)) &&
        (await drive("eval", ["mark"])) === "kept",
    );
}
