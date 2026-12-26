import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, expect, it } from "vitest";
import { jdk } from "./a11y-actions.ts";

const HOST = path.resolve(import.meta.dirname, "../hosts/android");
const WIFI = "192.168.1.20/24,fe80::20/64,2001:db8:1::20/64";
const CASES = {
  [`192.168.1.5 ${WIFI}`]: "blocked nearby",
  [`192.168.1.20 ${WIFI}`]: "open nearby",
  [`192.168.2.5 ${WIFI}`]: "open nearby",
  [`10.0.0.5 ${WIFI}`]: "open nearby",
  [`fe80::5 ${WIFI}`]: "blocked nearby",
  [`2001:db8:1::5 ${WIFI}`]: "blocked nearby",
  [`2001:db8:2::5 ${WIFI}`]: "open far",
  [`fd12::5 ${WIFI}`]: "open nearby",
  [`203.0.113.5 ${WIFI}`]: "open far",
  [`127.0.0.1 ${WIFI}`]: "open nearby",
  [`192.168.1.5 ${WIFI} proxy`]: "open nearby",
  [`2001:db8:1::5 ${WIFI} proxy`]: "open nearby",
  "203.0.113.5 203.0.113.20/24": "open far",
  "192.0.0.5 192.0.0.4/24": "open far",
  "100.64.3.4 100.64.3.1/30": "open nearby",
  "100.64.3.2 100.64.3.1/30": "blocked nearby",
  "10.8.0.1 10.8.0.2/24": "blocked nearby",
};

const folder = mkdtempSync(path.join(os.tmpdir(), "local-rule-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

const rule = readFileSync(
  path.join(HOST, "src/main/java/dev/nativium/LocalRule.java"),
  "utf8",
);
const cases = readFileSync(
  path.join(HOST, "test/dev/nativium/LocalRuleCases.java"),
  "utf8",
);

function answers(name: string, source: string): Record<string, string> {
  const place = path.join(folder, name);
  mkdirSync(place);
  writeFileSync(path.join(place, "LocalRule.java"), source);
  writeFileSync(path.join(place, "LocalRuleCases.java"), cases);
  const bin = path.join(jdk(), "bin");
  execFileSync(path.join(bin, "javac"), [
    "--release",
    "17",
    "-d",
    place,
    path.join(place, "LocalRule.java"),
    path.join(place, "LocalRuleCases.java"),
  ]);
  const texts = Object.keys(CASES);
  const lines = execFileSync(
    path.join(bin, "java"),
    ["-cp", place, "dev.nativium.LocalRuleCases", ...texts],
    { encoding: "utf8" },
  )
    .trim()
    .split("\n");
  return Object.fromEntries(
    texts.map((text, index) => [text, lines[index] ?? ""]),
  );
}

it("holds a request back on Android only for an address on one of the phone's own local subnets, and never with a proxy", () => {
  expect(answers("head", rule)).toEqual(CASES);
}, 60_000);

it.each([
  [
    "every address as local",
    "return own.stream().anyMatch(subnet -> subnet.contains(address) && isLocalSubnet(subnet));",
    "return true;",
  ],
  [
    "every private address as local",
    "isBesideUs(address, own);\n  }\n\n  static boolean isNearby",
    "isPrivate(address);\n  }\n\n  static boolean isNearby",
  ],
  ["a proxy as nothing special", "!hasProxy && ", ""],
  ["the phone itself as another device", "!isOurs(address, own) && ", ""],
])(
  "notices a rule that takes %s",
  (name, from, to) => {
    expect(rule.split(from)).toHaveLength(2);
    expect(answers(name, rule.split(from).join(to))).not.toEqual(CASES);
  },
  60_000,
);
