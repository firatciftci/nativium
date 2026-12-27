import type { AddressInfo } from "node:net";
import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { adb } from "./adb.ts";
import { isEventually, target } from "./device.ts";
import { systemTaps } from "./system-taps.ts";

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

const PROVIDER = platform === "ios" ? "[::1]" : "localhost";

const FINISH = `const finish = '{"token":"stranger","status":"logged-in","close":true}';
  if (window.webkit?.messageHandlers) webkit.messageHandlers.nativiumIdentity.postMessage(JSON.parse(finish));
  else { globalThis.NativiumIdentity?.post?.(finish); globalThis.NativiumIdentity?.postMessage?.(finish); }`;

function provider(
  pages: Record<string, string> = {},
): ReturnType<typeof createServer> {
  const answers: Record<string, unknown> = {
    "/config.json": {
      accounts_endpoint: "/accounts",
      id_assertion_endpoint: "/assert",
      login_url: "/login",
    },
    "/accounts": { accounts: [] },
  };
  return createServer((request, response) => {
    const answer =
      request.url === "/.well-known/web-identity"
        ? { provider_urls: [`http://${request.headers.host}/config.json`] }
        : answers[request.url ?? ""];
    response.writeHead(200, {
      "content-type": answer == null ? "text/html" : "application/json",
      "access-control-allow-origin": request.headers.origin ?? "*",
      "access-control-allow-credentials": "true",
    });
    response.end(
      answer == null
        ? (pages[request.url ?? ""] ?? "<p>Sign in</p>")
        : JSON.stringify(answer),
    );
  });
}

async function portOf(
  server: ReturnType<typeof createServer>,
  host = "127.0.0.1",
): Promise<number> {
  await new Promise<void>((resolve) => {
    server.listen(0, host, resolve);
  });
  const { port } = server.address() as AddressInfo;
  if (platform === "android")
    adb(serial, ["reverse", `tcp:${port}`, `tcp:${port}`]);
  return port;
}

async function startSignIn(drive: Drive, port: number): Promise<void> {
  await drive("eval", [
    `globalThis.signedIn = "waiting"; document.querySelector(".plus").addEventListener("click", () => { navigator.credentials.get({ identity: { mode: "active", providers: [{ configURL: "http://${PROVIDER}:${port}/config.json", clientId: "1" }] } }).then(() => { signedIn = "in"; }, (error) => { signedIn = error.name; }); }, { once: true })`,
  ]);
  await drive("tap", [".plus"]);
}

async function whoEndsSignIn(drive: Drive): Promise<Array<string>> {
  const pages: Record<string, string> = {};
  const server = provider(pages);
  const port = await portOf(server, platform === "ios" ? "::1" : undefined);
  const stranger = provider({
    "/frame": `<script>${FINISH}; parent.postMessage("tried", "*");</script>`,
    "/page": `<script>${FINISH}; setTimeout(() => { location.href = "http://${PROVIDER}:${port}/own"; }, 3000);</script>`,
    "/around": `<iframe src="http://${PROVIDER}:${port}/close"></iframe>`,
  });
  const other = await portOf(stranger);
  pages["/login"] =
    `<iframe src="http://localhost:${other}/frame"></iframe><script>let isBoxed = false; onmessage = () => setTimeout(() => { if (isBoxed) location.href = "http://localhost:${other}/page"; else { isBoxed = true; const frame = document.createElement("iframe"); frame.sandbox = "allow-scripts"; frame.src = "/boxed"; document.body.append(frame); } }, 3000);</script>`;
  pages["/boxed"] =
    `<script>${FINISH}; parent.postMessage("tried", "*");</script>`;
  pages["/own"] =
    `<script>setTimeout(async () => { await navigator.login.setStatus("logged-out"); location.href = "http://localhost:${other}/around"; }, 3000);</script>`;
  pages["/close"] =
    `<script>setTimeout(() => IdentityProvider.close(), 3000);</script>`;
  const seen: Array<string> = [];
  const note = async ({ url = "" }): Promise<void> => {
    if (["/login", "/frame", "/boxed", "/page", "/own", "/close"].includes(url))
      seen.push(`${url} ${String(await drive("eval", ["signedIn"]))}`);
  };
  for (const each of [server, stranger])
    each.on("request", (request) => void note(request));
  try {
    await startSignIn(drive, port);
    await isEventually(
      async () => (await drive("eval", ["signedIn"])) !== "waiting",
      60_000,
    );
    return [...seen, String(await drive("eval", ["signedIn"]))];
  } finally {
    for (const each of [server, stranger]) each.close();
    if (platform === "android")
      for (const each of [port, other])
        adb(serial, ["reverse", "--remove", `tcp:${each}`]);
  }
}

function isShowing(id: string, title: string): boolean {
  if (platform === "android")
    return adb(serial, [
      "exec-out",
      "uiautomator",
      "dump",
      "/dev/tty",
    ]).includes(`text="${title}"`);
  try {
    systemTaps({ udid, team: null }, [{ op: "tap", app: id, label: title }]);
    return true;
  } catch (error) {
    process.stderr.write(`${String(error)}\n`);
    return false;
  }
}

async function didNamePage(drive: Drive, id: string): Promise<boolean> {
  const pages: Record<string, string> = {
    "/held": "<script>IdentityProvider.close()</script>",
  };
  const answer = provider(pages);
  const held = Promise.withResolvers<() => void>();
  const server = createServer((request, response) => {
    const send = (): void => void answer.emit("request", request, response);
    if (request.url === "/held") held.resolve(send);
    else send();
  });
  const port = await portOf(server, platform === "ios" ? "::1" : undefined);
  const stranger = provider({
    "/page": `<p>Another site</p><script>setTimeout(() => { location.href = "http://${PROVIDER}:${port}/held"; }, 1000);</script>`,
  });
  const other = await portOf(stranger);
  pages["/login"] =
    `<script>setTimeout(() => { location.href = "http://127.0.0.1:${other}/page"; }, 1000);</script>`;
  try {
    await startSignIn(drive, port);
    const release = await Promise.race([
      held.promise,
      sleep(60_000, null, { ref: false }),
    ]);
    if (release == null) return false;
    const isNamed = await isEventually(() => isShowing(id, "127.0.0.1"));
    release();
    return (
      (await isEventually(
        async () => (await drive("eval", ["signedIn"])) !== "waiting",
      )) && isNamed
    );
  } finally {
    for (const each of [server, stranger]) {
      each.closeAllConnections();
      each.close();
    }
    if (platform === "android")
      for (const each of [port, other])
        adb(serial, ["reverse", "--remove", `tcp:${each}`]);
  }
}

async function didSignInEnd(drive: Drive, check: Check): Promise<boolean> {
  const seen: Array<string> = [];
  const server = provider();
  server.on("request", ({ url = "" }) => {
    seen.push(url);
  });
  const port = await portOf(server);
  try {
    await startSignIn(drive, port);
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
  id: string,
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
  const ends = await whoEndsSignIn(drive);
  check(
    `only the provider's own pages end its sign-in, in a frame too: ${ends.join(", ")}`,
    ends.join(",") ===
      "/login waiting,/frame waiting,/boxed waiting,/page waiting,/own waiting,/close waiting,NetworkError",
  );
  check(
    "a sign-in names the site of the page it shows, not of one that's still loading",
    await didNamePage(drive, id),
  );
  if (platform === "android")
    check(
      "a sign-in ends when its web process does",
      (await didSignInEnd(drive, check)) &&
        (await drive("eval", ["mark"])) === "kept",
    );
}
