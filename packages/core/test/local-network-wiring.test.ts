import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { HeadlessNatives } from "#headless-natives";
import type { Host } from "#host";
import type { WebRTCHost } from "#web/parts/webrtc/wire";
import { setPermissionControls } from "#native/permissions";
import { createFetch } from "#web/fetch";
import { askForLocalNetwork } from "#web/local-network";
import { RTCPeerConnection } from "#web/parts/webrtc";
import { XMLHttpRequest } from "#web/xhr";
import { launch } from "@nativium/core/headless";
import Counter from "./fixtures/Counter.ts";

const REPORTER = Symbol.for("nativium.family");
const FAMILIES = Symbol.for("nativium.families");
const ANDROID = path.resolve(import.meta.dirname, "../../../hosts/android");
const PRINTER = "http://192.168.1.5/";

const warnings: Array<string> = [];

beforeEach(() => {
  warnings.length = 0;
  vi.spyOn(console, "warn").mockImplementation((text: unknown) => {
    if (String(text).includes('"local-network"')) warnings.push(String(text));
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(globalThis, REPORTER);
  Reflect.deleteProperty(globalThis, FAMILIES);
  Reflect.deleteProperty(globalThis, "__nativium");
});

function transport() {
  const ids: Array<number> = [];
  const native: Host = {
    apply: () => {},
    baseURL: "http://localhost:5173/",
    request: (id) => {
      ids.push(id);
    },
    requestSync: () => [
      JSON.stringify({ error: "refused" }),
      new ArrayBuffer(0),
    ],
    cancelRequest: () => {},
  };
  return { fetch: createFetch(native), native, ids };
}

function body(source: string, name: string): string {
  const [, rest = ""] = source.split(`fun ${name}(`);
  const [own = ""] = rest.split(
    /\n {2}(?:private |internal )?(?:fun|class|object) |\n\}/,
    1,
  );
  return own;
}

async function state(): Promise<PermissionState> {
  const status = await navigator.permissions.query({
    name: "local-network" as PermissionName,
  });
  return status.state;
}

it("names the capability when a release app's fetch to the local network fails, and still rejects with a TypeError", async () => {
  Reflect.set(globalThis, FAMILIES, []);
  const { fetch, native, ids } = transport();
  const failed = expect(fetch(PRINTER)).rejects.toThrow(
    new TypeError("Failed to fetch"),
  );
  await vi.waitFor(() => {
    expect(ids).toHaveLength(1);
  });
  native.completed?.(ids[0] ?? 0, "timeout");
  await failed;
  expect(warnings).toHaveLength(1);
});

it("reports the capability when an app fetches from the local network in development", async () => {
  const reported: Array<string> = [];
  Reflect.set(globalThis, REPORTER, (name: string) => {
    reported.push(name);
  });
  const { fetch, ids } = transport();
  void fetch(PRINTER);
  await vi.waitFor(() => {
    expect(ids).toHaveLength(1);
  });
  expect(reported).toEqual(["local-network"]);
});

it("names the capability when a release app's synchronous request to the local network fails", () => {
  Reflect.set(globalThis, FAMILIES, []);
  transport();
  const request = new XMLHttpRequest();
  request.open("GET", PRINTER, false);
  expect(() => request.send()).toThrow("Failed to load");
  expect(warnings).toHaveLength(1);
});

it("names the capability when a release app's WebSocket to the local network fails", async () => {
  Reflect.set(globalThis, FAMILIES, []);
  const ids: Array<number> = [];
  const app = launch(Counter, {
    modules: { "sn.sockets": { open: (id: number) => void ids.push(id) } },
  });
  try {
    const socket = new WebSocket("ws://192.168.1.5/");
    const failed = new Promise((resolve) => {
      socket.addEventListener("error", resolve);
    });
    await vi.waitFor(() => {
      expect(ids).toHaveLength(1);
    });
    (app.natives as HeadlessNatives).emit("sn.sockets", "failed", {
      id: ids[0],
    });
    await failed;
    expect(warnings).toHaveLength(1);
  } finally {
    await app.destroy();
  }
});

it("names the capability when a release app's image from the local network doesn't load", async () => {
  Reflect.set(globalThis, FAMILIES, []);
  const app = launch(Counter, { images: () => null });
  try {
    const image = document.createElement("img");
    const failed = new Promise((resolve) => {
      image.addEventListener("error", resolve);
    });
    image.src = `${PRINTER}photo.png`;
    document.body.append(image);
    app.settle();
    await failed;
    expect(warnings).toHaveLength(1);
  } finally {
    await app.destroy();
  }
});

it("answers a query with the system's state, and asks once a call's other side is on the local network", async () => {
  const asked: Array<string> = [];
  const native: WebRTCHost = {
    webrtcLoad: () => 1,
    webrtcCall: () => 1,
    webrtcPoll: () => 0,
    webrtcRelease: () => {},
  };
  const app = launch(Counter, {
    modules: {
      "sn.permissions": {
        permissionState: async () => (asked.length > 0 ? "denied" : "prompt"),
        requestPermission: async (name: string) => {
          asked.push(name);
          return "denied";
        },
      },
    },
  });
  setPermissionControls(null);
  try {
    expect(await state()).toBe("prompt");
    Reflect.set(globalThis, "__nativium", { webrtc: () => native });
    const peer = new RTCPeerConnection();
    const offer = (address: string) => {
      void peer.addIceCandidate({
        candidate: `candidate:1 1 udp 2113937151 ${address} 51000 typ host`,
        sdpMid: "0",
      });
    };
    offer("203.0.113.5");
    offer("192.168.1.5");
    await vi.waitFor(() => {
      expect(asked).toEqual(["local-network"]);
    });
    expect(await state()).toBe("denied");
    offer("192.168.1.6");
    expect(asked).toHaveLength(1);
    peer.close();
  } finally {
    await app.destroy();
  }
});

it("asks only on Android, and lets a call go on when the question can't be asked", async () => {
  const states: Array<string> = [];
  const ask = async (profile: "android" | "ios") => {
    const app = launch(Counter, {
      profile,
      modules: {
        "sn.permissions": {
          permissionState: async () => {
            states.push(profile);
            throw new Error("gone");
          },
        },
      },
    });
    setPermissionControls(null);
    try {
      await askForLocalNetwork();
    } finally {
      await app.destroy();
    }
  };
  await ask("ios");
  expect(states).toEqual([]);
  await ask("android");
  expect(states).toEqual(["android"]);
  const failures = vi
    .mocked(console.warn)
    .mock.calls.filter(([text]) =>
      String(text).startsWith("the local network question failed"),
    );
  expect(failures).toHaveLength(1);
});

it("keeps Android's answer to the question out of backups, so a reinstalled app asks again", () => {
  const source = readFileSync(
    path.join(ANDROID, "src/main/kotlin/dev/nativium/LocalNetwork.kt"),
    "utf8",
  );
  const store = /getSharedPreferences\("([^"]+)"/.exec(source)?.[1] ?? "";
  expect(store).not.toBe("");
  for (const rules of [
    "nativium_backup_rules.xml",
    "nativium_data_extraction_rules.xml",
  ])
    expect(
      readFileSync(
        path.join(ANDROID, "devapp/src/main/res/xml", rules),
        "utf8",
      ),
    ).toContain(`path="${store}.xml"`);
});

it("never lets a request that holds the app's thread wait for the user's answer on Android, since the question needs that thread", () => {
  const folder = path.join(ANDROID, "src/main/kotlin/dev/nativium");
  const kotlin = (name: string) =>
    readFileSync(path.join(folder, name), "utf8");
  const local = kotlin("LocalNetwork.kt");
  expect(local.match(/answer\.get\(\)/g)).toHaveLength(1);
  expect(local).toMatch(/if \(canWait && [^\n]+\) answer\.get\(\)/);
  expect(local.match(/canWait = true/g)).toHaveLength(3);
  expect(body(local, "guard")).toContain("canWait = true");
  expect(body(local, "admit").match(/canWait = true/g)).toHaveLength(2);
  const waiting = [
    ...local.matchAll(/class (\w+)\([^)]*val canWait: Boolean\)/g),
  ].map(([, name = ""]) => name);
  expect(new Set(waiting)).toEqual(
    new Set(["LocalCleartext", "LocalCleartextSocket", "Names", "Sockets"]),
  );
  for (const name of waiting)
    expect(body(local, "through")).toContain(`${name}(context, canWait)`);
  expect(body(local, "withoutWaiting")).toContain("dispatcher(unwaiting)");
  expect(body(local, "withoutWaiting")).toContain("canWait = false");
  const holding = readdirSync(folder).filter(
    (name) =>
      name.endsWith(".kt") &&
      /CountDownLatch[\s\S]*(?:newCall|scriptCall)\(|\.newCall\([^\n]*\.execute\(\)|call\.execute\(\)/.test(
        kotlin(name),
      ),
  );
  expect(new Set(holding)).toEqual(
    new Set([
      "BackgroundFetchHost.kt",
      "BundleUpdates.kt",
      "NativiumView.kt",
      "Network.kt",
      "ServiceRuntime.kt",
    ]),
  );
  expect(body(kotlin("Network.kt"), "requestSync")).toContain(
    "LocalNetwork.withoutWaiting(",
  );
  expect(body(kotlin("Clients.kt"), "scriptCall")).toContain(
    "LocalNetwork.withoutWaiting(",
  );
  expect(body(kotlin("NativiumView.kt"), "workerScript")).toContain(
    "scriptCall(http, url)",
  );
  const service = kotlin("ServiceRuntime.kt");
  expect(body(service, "workerScript")).toContain("load(url, redirect)");
  expect(body(service, "load")).toContain("scriptCall(http, url)");
});

it("refuses a request that Android would block before it connects, since Android only lets it time out", () => {
  const local = readFileSync(
    path.join(ANDROID, "src/main/kotlin/dev/nativium/LocalNetwork.kt"),
    "utf8",
  );
  const [connect = ""] = body(local, "connect").split("\n        }\n", 1);
  const attempts = connect
    .split("\n")
    .filter((line) => line.includes("super.connect("));
  expect(attempts).toHaveLength(2);
  for (const line of attempts)
    expect(line).toMatch(/if \(.*isGranted\(context\)/);
  expect(connect).toMatch(
    /throw IOException\(reason\(context, endpoint\.hostString\)\)$/,
  );
});
