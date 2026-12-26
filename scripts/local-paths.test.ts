import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { afterAll, expect, it, vi } from "vitest";
import { filesNaming } from "./local-paths.ts";

const directory = mkdtempSync(path.join(tmpdir(), "nativium-local-paths-"));

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

it("compiles Rust and C without the home folder's path in the output", async () => {
  const folder = realpathSync(
    mkdtempSync(path.join(tmpdir(), "nativium-home-")),
  );
  try {
    vi.stubEnv("HOME", folder);
    vi.resetModules();
    const { cFlags, rustFlags } = await import("./local-paths.ts");
    vi.unstubAllEnvs();
    const rust = path.join(folder, "one.rs");
    writeFileSync(rust, 'pub fn one() { panic!("one"); }\n');
    const c = path.join(folder, "one.c");
    writeFileSync(c, "const char *one(void) { return __FILE__; }\n");
    const build = (flags: Array<string>, cflags: Array<string>): string => {
      const name = `built-${flags.length}`;
      const target = path.join(directory, name, "package");
      mkdirSync(target, { recursive: true });
      execFileSync("rustc", [
        "--crate-type=lib",
        "--emit=obj",
        "-Cdebuginfo=2",
        ...flags,
        "-o",
        path.join(target, "rust.o"),
        rust,
      ]);
      execFileSync("cc", [
        "-c",
        "-g",
        ...cflags,
        "-o",
        path.join(target, "c.o"),
        c,
      ]);
      const archive = path.join(directory, `${name}.tgz`);
      execFileSync("tar", ["-czf", archive, "-C", path.dirname(target), "."]);
      return archive;
    };
    expect(new Set(filesNaming(build([], []), folder))).toEqual(
      new Set(["package/c.o", "package/rust.o"]),
    );
    const { CARGO_ENCODED_RUSTFLAGS = "" } = rustFlags();
    const { CFLAGS = "" } = cFlags();
    expect(
      filesNaming(
        build(CARGO_ENCODED_RUSTFLAGS.split("\u{1F}"), CFLAGS.split(" ")),
        folder,
      ),
    ).toEqual([]);
  } finally {
    vi.unstubAllEnvs();
    rmSync(folder, { recursive: true, force: true });
  }
});

it("takes a package that holds an empty jar", () => {
  const target = path.join(directory, "empty", "package");
  mkdirSync(target, { recursive: true });
  const jar = Buffer.alloc(22);
  jar.write("PK\u{5}\u{6}", "latin1");
  writeFileSync(path.join(target, "classes.jar"), jar);
  writeFileSync(path.join(target, "path.txt"), homedir());
  const archive = path.join(directory, "empty.tgz");
  execFileSync("tar", ["-czf", archive, "-C", path.dirname(target), "."]);
  expect(filesNaming(archive)).toEqual(["package/path.txt"]);
});

it("tells our own build on a GitHub runner from Dawn's, whose release was built in the same home folder", () => {
  const target = path.join(directory, "runner", "package");
  mkdirSync(target, { recursive: true });
  const dawn = "/home/runner/work/dawn/dawn/src/dawn/native/Buffer.cpp\0";
  writeFileSync(path.join(target, "dawn.so"), dawn.repeat(2));
  writeFileSync(
    path.join(target, "ours.so"),
    `${dawn}/home/runner/work/nativium/nativium/crates/gpu/src/lib.rs\0`,
  );
  const archive = path.join(directory, "runner.tgz");
  execFileSync("tar", ["-czf", archive, "-C", path.dirname(target), "."]);
  expect(filesNaming(archive, "/home/runner")).toEqual(["package/ours.so"]);
});
