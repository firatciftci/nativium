import type { ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { adb } from "./adb.ts";
import { isEventually, listen, suiteExit, target } from "./device.ts";
import { simctl } from "./simctl.ts";

const ID = "dev.nativium.syncprobe";
const SYNC_JOB = 0x6e_73_79_6e;
const root = path.resolve(import.meta.dirname, "..");
const { platform, udid = "", serial = "" } = target();
const isIos = platform === "ios";
const results: Array<[string, boolean]> = [];

function check(name: string, got: string, expected: string): void {
  const isPassing = got === expected;
  results.push([name, isPassing]);
  process.stdout.write(
    `${isPassing ? "ok" : "FAILED"} ${name}${isPassing ? "" : ` (${got}, not ${expected})`}\n`,
  );
}

const app = mkdtempSync(
  path.join(root, "packages/core/test/fixtures/.dev-sync-"),
);
const events: Array<string> = [];
const served = { script: "", count: 0 };
const orders: Array<string> = [];
const held: Array<ServerResponse> = [];
const sockets = new Set<Duplex>();

function answer(url: string, response: ServerResponse): void {
  response.setHeader("access-control-allow-origin", "*");
  const [, kind = "", text = ""] = decodeURIComponent(url).split("/", 3);
  if (kind === "event") events.push(text);
  if (kind === "event" && text.startsWith("send")) held.push(response);
  else response.end(kind === "order" ? (orders.shift() ?? "") : "");
}

const server = createServer((request, response) => {
  if (request.url !== "/served.js") {
    answer(request.url ?? "", response);
    return;
  }
  served.count += 1;
  response.writeHead(served.script === "" ? 404 : 200, {
    "content-type": "text/javascript",
  });
  response.end(served.script);
});
server.on("upgrade", (request, socket) => {
  const accept = createHash("sha1")
    .update(
      `${request.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`,
    )
    .digest("base64");
  socket.on("error", () => {});
  socket.write(
    `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
  );
  sockets.add(socket);
});
const port = await listen(server);
const url = `http://localhost:${port}/`;

const MAIN = `const { sync, periodicSync } = await navigator.serviceWorker.register("/worker.js");
const tell = async (text: string) => fetch("${url}event/" + encodeURIComponent(text));
document.body.textContent = "Syncs";
async function registerDue(tag: string) {
  const { now } = Date;
  Date.now = () => now() - 13 * 60 * 60 * 1000;
  await periodicSync.register(tag);
  Date.now = now;
  if (tag === "daily in the page") dispatchEvent(new Event("online"));
}
await navigator.serviceWorker.ready;
await tell("page opened");
setInterval(async () => {
  const tag = await (await fetch("${url}order")).text();
  if (tag === "") return;
  if (tag.startsWith("daily")) await registerDue(tag);
  else if (tag.startsWith("send with")) {
    const served = await navigator.serviceWorker.register("/served.js", { scope: "/served/" });
    while (served.active == null) await new Promise((resolve) => setTimeout(resolve, 50));
    await served.sync.register(tag);
  }
  else await sync.register(tag);
  await tell("registered " + tag);
}, 250);
`;

const WORKER = `async function run(tag) {
  const pages = await clients.matchAll({ includeUncontrolled: true });
  const owner = pages.length > 0 ? "the page" : "the wake";
  await fetch("${url}event/" + encodeURIComponent(tag + " by " + owner));
}

addEventListener("sync", (event) => event.waitUntil(run(event.tag)));
addEventListener("periodicsync", (event) => event.waitUntil(run(event.tag)));
addEventListener("push", (event) => event.waitUntil(run("push")));
`;

served.script = WORKER;

const files = {
  "index.html":
    '<!doctype html><html lang="en"><body><script type="module" src="/main.ts"></script></body></html>\n',
  "main.ts": MAIN,
  "public/worker.js": WORKER,
  "package.json": JSON.stringify({
    name: "sync-probe",
    version: "1.0.0",
    private: true,
    type: "module",
  }),
  "vite.config.ts": `import { nativium } from "@nativium/vite";

export default {
  plugins: [nativium({ entry: "/main.ts", app: { name: "Sync", id: "${ID}", origin: "${url}" } })],
};
`,
};

function build(): string {
  mkdirSync(path.join(app, "public"));
  for (const [name, text] of Object.entries(files))
    writeFileSync(path.join(app, name), text);
  mkdirSync(path.join(app, "node_modules/@nativium"), { recursive: true });
  symlinkSync(
    path.join(root, "packages/core"),
    path.join(app, "node_modules/@nativium/core"),
  );
  execFileSync(
    process.execPath,
    [
      path.join(root, "packages/cli/src/cli.ts"),
      "build",
      platform,
      isIos ? "--simulator" : "--debug-key",
      "--driver",
    ],
    { cwd: app, stdio: ["ignore", "inherit", "inherit"] },
  );
  const folder = path.join(app, "dist", platform);
  const extension = isIos ? ".app" : ".apk";
  const built = readdirSync(folder, { recursive: true, encoding: "utf8" }).find(
    (name) => name.endsWith(extension),
  );
  if (built == null) throw new Error(`no ${extension} in ${folder}`);
  return path.join(folder, built);
}

function uninstall(): void {
  try {
    if (isIos) simctl(["uninstall", udid, ID]);
    else adb(serial, ["uninstall", ID]);
  } catch {}
}

function launch(...args: Array<string>): number {
  if (isIos)
    return Number(
      simctl(["launch", udid, ID, ...args])
        .trim()
        .split(" ")
        .at(-1),
    );
  const activity = `${ID}/dev.nativium.NativiumActivity`;
  adb(serial, ["shell", "am", "start", "-W", "-n", activity]);
  return 0;
}

function leaveRecents(): void {
  const list = adb(serial, ["shell", "am", "stack", "list"]);
  const task = new RegExp(String.raw`taskId=(\d+): ${ID}/`).exec(list)?.[1];
  if (task == null) throw new Error(`${ID} has no task in ${list}`);
  adb(serial, ["shell", "am", "stack", "remove", task]);
}

async function happens(event: string, count = 1): Promise<void> {
  const isSeen = await isEventually(
    () => events.filter((seen) => seen === event).length >= count,
    60_000,
  );
  if (!isSeen)
    throw new Error(`"${event}" didn't happen after ${events.join(", ")}`);
}

function release(): void {
  for (const response of held.splice(0)) response.end();
}

function runs(isPeriodic = false): string {
  return events
    .filter(
      (event) =>
        event.includes(" by ") && event.startsWith("daily") === isPeriodic,
    )
    .join(", ");
}

async function runWakeJob(): Promise<void> {
  adb(serial, ["shell", "input", "keyevent", "KEYCODE_HOME"]);
  leaveRecents();
  await delay(3000);
  try {
    adb(serial, [
      "shell",
      "cmd",
      "jobscheduler",
      "run",
      "-f",
      ID,
      String(SYNC_JOB),
    ]);
  } catch {}
}

async function wakeWithoutThePage(pid: number): Promise<void> {
  if (isIos) {
    process.kill(pid, "SIGKILL");
    await delay(1000);
    launch(
      "-nativiumServer",
      url,
      "-nativiumServiceWake",
      Buffer.from("{}").toString("base64"),
    );
  } else await runWakeJob();
  await happens("send by the wake");
  if (!isIos) launch();
  await happens("page opened", 2);
}

const BUDGET = JSON.stringify({
  awarded: Date.now(),
  chunks: [{ amount: 100, expires: Date.now() + 1e9 }],
});

const FAULTS = {
  read: `ALTER TABLE items RENAME TO stored;
CREATE VIEW items AS SELECT key, CASE key WHEN 'nativium:push-budget' THEN json('{') ELSE value END AS value FROM stored;
CREATE TRIGGER planted INSTEAD OF INSERT ON items BEGIN INSERT OR REPLACE INTO stored VALUES (NEW.key, NEW.value); END;`,
  write: `CREATE TRIGGER planted BEFORE INSERT ON items WHEN NEW.key = 'nativium:push-budget' BEGIN SELECT RAISE(ABORT, 'planted'); END;`,
};

async function budgetAfterPush(fault?: keyof typeof FAULTS): Promise<string> {
  const container = (name: string): string =>
    simctl(["get_app_container", udid, ID, name]).trim();
  const folder = path.join(
    container("groups").split("\t", 2).at(1) ?? container("data"),
    "Library/Nativium",
    ID,
    "Engine",
  );
  const name = readdirSync(folder).find((file) => file.endsWith(".sqlite"));
  if (name == null) throw new Error(`no records in ${folder}`);
  const sql = (input: string): string =>
    execFileSync("sqlite3", ["-bail", path.join(folder, name)], {
      input: `.timeout 5000\n${input}\n`,
      encoding: "utf8",
    }).trim();
  const [worker] = JSON.parse(
    sql("SELECT value FROM items WHERE key = 'nativium:service-workers';"),
  ) as Array<{ scope: string }>;
  const subscriptions = JSON.stringify([
    { id: "planted", scope: worker?.scope },
  ]);
  sql(`INSERT OR REPLACE INTO items VALUES ('nativium:push', '${subscriptions}'), ('nativium:push-budget', '${BUDGET}');
DELETE FROM items WHERE key = 'nativium:extension-peak-footprint';
${fault == null ? "" : FAULTS[fault]}`);
  const pushes = events.filter((event) => event === "push by the wake").length;
  const push = JSON.stringify({ nativium: { subscription: "planted" } });
  launch(
    "-nativiumServer",
    url,
    "-nativiumServicePush",
    Buffer.from(push).toString("base64"),
  );
  await happens("push by the wake", pushes + 1);
  const isHandled = await isEventually(
    () =>
      sql(
        "SELECT value FROM items WHERE key = 'nativium:extension-peak-footprint';",
      ) !== "",
    30_000,
  );
  if (!isHandled) throw new Error("the push was never handled");
  simctl(["terminate", udid, ID]);
  const table = fault === "read" ? "stored" : "items";
  const budget = sql(
    `SELECT value FROM ${table} WHERE key = 'nativium:push-budget';`,
  );
  if (fault != null) sql("DROP TRIGGER planted;");
  if (fault === "read")
    sql("DROP VIEW items; ALTER TABLE stored RENAME TO items;");
  return budget === BUDGET ? "kept" : "changed";
}

const FIRST = "send by the page, send by the wake";

try {
  const built = build();
  uninstall();
  if (isIos) simctl(["install", udid, built]);
  else {
    adb(serial, ["install", "-r", built]);
    adb(serial, ["reverse", `tcp:${port}`, `tcp:${port}`]);
  }
  const pid = launch();
  orders.push("send", "daily in the wake");
  await happens("send by the page");
  await happens("registered daily in the wake");
  process.stdout.write(
    "the page's handler runs; the page goes away, and the wake is started directly, not by the system's schedule\n",
  );
  await wakeWithoutThePage(pid);
  check("a sync whose page went away runs again in the wake", runs(), FIRST);
  await delay(12_000);
  check("a page that opens meanwhile leaves it to the wake", runs(), FIRST);
  orders.push("later", "send");
  await happens("later by the page");
  await happens("registered send", 2);
  await delay(6000);
  check(
    "it runs its own, and keeps one that's registered again for later",
    runs(),
    `${FIRST}, later by the page`,
  );
  release();
  await happens("send by the page", 2);
  release();
  await delay(12_000);
  check(
    "the one registered again runs once when the wake's ends",
    runs(),
    `${FIRST}, later by the page, send by the page`,
  );
  orders.push("daily in the page");
  await happens("daily in the page by the page");
  await delay(6000);
  check(
    "a periodic sync that's due runs once, in the wake or in the page",
    runs(true),
    "daily in the wake by the wake, daily in the page by the page",
  );
  if (!isIos) {
    orders.push("send with a worker that goes away", "send after it");
    await happens("send with a worker that goes away by the page");
    await happens("send after it by the page");
    served.script = "";
    served.count = 0;
    await runWakeJob();
    const isNext = await isEventually(
      () => events.includes("send after it by the wake"),
      20_000,
    );
    check(
      "a worker that can't load ends, and the wake goes on to the next one",
      String(isNext),
      "true",
    );
    release();
    await delay(60_000);
    check(
      "a sync whose worker can't load starts it once in a minute, which asks for its script twice",
      `${served.count} requests`,
      "2 requests",
    );
  } else {
    simctl(["terminate", udid, ID]);
    check("a silent push spends budget", await budgetAfterPush(), "changed");
    check(
      "a push that can't read the budget doesn't save over it",
      await budgetAfterPush("read"),
      "kept",
    );
    check(
      "a push that can't save the budget keeps the one before",
      await budgetAfterPush("write"),
      "kept",
    );
  }
} finally {
  uninstall();
  if (!isIos) {
    adb(serial, ["reverse", "--remove-all"]);
  }
  server.close();
  server.closeAllConnections();
  for (const socket of sockets) socket.destroy();
  rmSync(app, { recursive: true, force: true });
}

process.exitCode = suiteExit(results);
