import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, expect, it } from "vitest";
import { embedNativeWasm, precompileAndroidWasm, precompileWasm } from "#wasm";

const ANSWER = Uint8Array.from([
  0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x05, 0x01, 0x60, 0x00,
  0x01, 0x7f, 0x03, 0x02, 0x01, 0x00, 0x07, 0x05, 0x01, 0x01, 0x66, 0x00, 0x00,
  0x0a, 0x06, 0x01, 0x04, 0x00, 0x41, 0x2a, 0x0b,
]);

const roots: Array<string> = [];

function folder(): string {
  const root = mkdtempSync(path.join(tmpdir(), "sn-wasm-"));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

function hash(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function key(bytes: Uint8Array): string {
  return `${hash(bytes)}.pulley`;
}

it("precompiles the bundle's .wasm files and inlined modules for iOS, once each", () => {
  const bundle = folder();
  const target = folder();
  const other = ANSWER.with(32, 0x2b);
  const zipped = ANSWER.with(32, 0x2c);
  mkdirSync(path.join(bundle, "assets"));
  writeFileSync(path.join(bundle, "assets", "answer.wasm"), ANSWER);
  writeFileSync(path.join(bundle, "copy.wasm"), ANSWER);
  writeFileSync(path.join(bundle, "broken.wasm"), ANSWER.subarray(0, 20));
  writeFileSync(
    path.join(bundle, "main.js"),
    `const a = "data:application/wasm;base64,${Buffer.from(other).toString("base64")}"; const b = "${gzipSync(zipped).toString("base64")}"; const c = "${gzipSync("text").toString("base64")}";`,
  );
  const keys = [key(ANSWER), key(other), key(zipped)].toSorted((a, b) =>
    a.localeCompare(b),
  );
  expect(precompileWasm(bundle, target)).toEqual(keys);
  expect(
    readdirSync(path.join(target, "__nativium", "precompiled")).toSorted(
      (a, b) => a.localeCompare(b),
    ),
  ).toEqual(keys);
});

it("names Android's precompiled modules by their module and their code, which the app checks before it loads one", () => {
  const bundle = folder();
  const target = folder();
  writeFileSync(path.join(bundle, "answer.wasm"), ANSWER);
  precompileAndroidWasm(bundle, target);
  const precompiled = path.join(target, "__nativium", "precompiled", "aarch64");
  const [file = "", ...others] = readdirSync(precompiled);
  expect(others).toEqual([]);
  expect(file).toBe(
    `${hash(ANSWER)}.${hash(readFileSync(path.join(precompiled, file)))}.cwasm`,
  );
});

it("embeds native code for every bundled module in the app's text segment", () => {
  const bundle = folder();
  const project = folder();
  writeFileSync(path.join(bundle, "answer.wasm"), ANSWER);
  writeFileSync(path.join(bundle, "broken.wasm"), ANSWER.subarray(0, 20));
  expect(embedNativeWasm(bundle, project, "aarch64-apple-ios")).toEqual([
    hash(ANSWER),
  ]);
  const source = readFileSync(path.join(project, "wasm", "code.s"), "utf8");
  expect(source).toContain(".section __TEXT,__wasm,");
  expect(source).toContain(`.ascii "${hash(ANSWER)}"`);
  expect(embedNativeWasm(folder(), project, "aarch64-apple-ios")).toEqual([]);
  expect(readdirSync(project)).toEqual([]);
});
