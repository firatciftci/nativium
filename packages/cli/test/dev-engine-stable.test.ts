import type * as FileSystem from "node:fs";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import type * as Hosts from "nativium/internal/hosts";

const calls: Array<Array<string>> = [];

vi.mock("@nativium/vite/internal/engine", () => ({
  engineTable: async () => ({
    code: "globalThis.answer = 42;\n",
    map: { version: 3, sources: [], names: [], mappings: "" },
    maps: new Map(),
  }),
}));

vi.mock("node:fs", async (original) => {
  const fs = await original<typeof FileSystem>();
  return {
    ...fs,
    existsSync: (file: string) =>
      file.includes(`${path.sep}hermesc${path.sep}`) || fs.existsSync(file),
  };
});

vi.mock("nativium/internal/hosts", async (original) => ({
  ...(await original<typeof Hosts>()),
  host: () => ({ checkout: null }),
  run: (_command: string, args: Array<string>) => {
    calls.push(args);
    const output = args.find((arg) => arg.startsWith("-out="));
    if (output != null) writeFileSync(output.slice(5), "");
  },
}));

const { devEngine } = await import("nativium/internal/engine");

it("hands hermesc the same arguments wherever it compiles, so the dev engine bytecode is the same in every app", async () => {
  const output = realpathSync(
    mkdtempSync(path.join(tmpdir(), "sn-engine-out-")),
  );
  await devEngine(path.join(output, "one"));
  await devEngine(path.join(output, "two"));
  const [first, second] = calls.map((args) =>
    args.filter((arg) => !arg.startsWith("-out=")),
  );
  expect(first).toBeDefined();
  expect(first).toEqual(second);
});
