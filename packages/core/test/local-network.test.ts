import { afterEach, expect, it, vi } from "vitest";
import {
  explainLocalFailure,
  hasLocalCandidate,
  noteLocalURL,
} from "#web/local-network";

const REPORTER = Symbol.for("nativium.family");
const FAMILIES = Symbol.for("nativium.families");
const PAGE = "http://192.168.1.9:5173/";

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(globalThis, REPORTER);
  Reflect.deleteProperty(globalThis, FAMILIES);
});

it("reports a request to the local network once in development, and not one to the page's own server", () => {
  const reported: Array<string> = [];
  Reflect.set(globalThis, REPORTER, (name: string) => {
    reported.push(name);
  });
  for (const url of [
    "https://example.com/",
    "https://10.example.com/",
    "https://printer.local.example.com/",
    "https://fdic.example.com/",
    "https://example.com/?next=http://192.168.1.5/",
    "http://172.32.0.1/",
    "http://localhost:3000/",
    "http://192.168.1.9:8080/",
  ])
    noteLocalURL(url, PAGE);
  expect(reported).toEqual([]);
  Reflect.set(globalThis, FAMILIES, []);
  noteLocalURL("http://192.168.1.5/", PAGE);
  expect(reported).toEqual([]);
  Reflect.deleteProperty(globalThis, FAMILIES);
  noteLocalURL("http://192.168.1.5/", PAGE);
  noteLocalURL("ws://printer.local:631/", PAGE);
  expect(reported).toEqual(["local-network"]);
});

it("names the capability when a request to the local network fails in a release build that lacks it", () => {
  const warn = vi.spyOn(console, "warn").mockReturnValue();
  explainLocalFailure("http://192.168.1.5/");
  Reflect.set(globalThis, FAMILIES, ["local-network"]);
  explainLocalFailure("http://192.168.1.5/");
  Reflect.set(globalThis, FAMILIES, []);
  explainLocalFailure("https://example.com/");
  explainLocalFailure("https://example.com/?next=http://192.168.1.5/");
  expect(warn).not.toHaveBeenCalled();
  explainLocalFailure("http://192.168.1.5/");
  expect(warn.mock.calls).toEqual([
    [
      'http://192.168.1.5/ is on the local network, and this app doesn\'t declare that it uses it; add "local-network" to capabilities.include in nativium()',
    ],
  ]);
});

it.each([
  ["10.0.0.4", true],
  ["172.20.0.4", true],
  ["100.64.0.4", true],
  ["fe80::4", true],
  ["fd12:3::4", true],
  ["0b6a1c1e-7a4c-4d1f-9d4e-1a2b3c4d5e6f.local", true],
  ["203.0.113.4", false],
  ["2001:db8::4", false],
])(
  "knows whether a call's other side is on the local network: %s",
  (address, isLocal) => {
    expect(
      hasLocalCandidate(
        `v=0\r\na=candidate:1 1 udp 2113937151 ${address} 51 typ host raddr 192.168.1.4 rport 1\r\n`,
      ),
    ).toBe(isLocal);
  },
);

it("gives navigator.permissions the system's own answer", async () => {
  vi.resetModules();
  await import("#web/permissions");
  const { permissionSource } = await import("#native/permissions");
  expect(permissionSource("local-network")).not.toBeNull();
});
