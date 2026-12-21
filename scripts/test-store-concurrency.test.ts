import type { Buffer } from "node:buffer";
import { spawn } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { afterEach, expect, it } from "vitest";

type Round = { role: string; rounds: number; misses: number };

const LOOP = `
  const [module, directory, role] = process.argv.slice(1);
  const { keep, openStore } = await import(module);
  const store = openStore(directory, (key) => "print " + key);
  const file = "scripts/shared.test.ts";
  const keys = ["read:" + file, "env:platform", "env:declared", "read:pnpm-lock.yaml", ...Array.from({ length: 400 }, (_, index) => "read:scripts/module-" + index + ".ts")];
  const record = () => keep(directory, store.entryOf(file, keys, 1000));
  record();
  let misses = 0;
  let rounds = 0;
  const until = Date.now() + 2000;
  while (Date.now() < until) {
    rounds++;
    if (role === "writer") record();
    else if (store.find(file).hit == null) misses++;
  }
  process.stdout.write(JSON.stringify({ role, rounds, misses }));
`;

const IMPORTED = [
  "host-versions.ts",
  "scheduler/plant.ts",
  "test-environment.ts",
];
const scratch: Array<string> = [];
afterEach(() => {
  for (const folder of scratch.splice(0))
    rmSync(folder, { recursive: true, force: true });
});

function folder(): string {
  const made = mkdtempSync(path.join(os.tmpdir(), "nativium-store-"));
  scratch.push(made);
  return made;
}

function planted(plants: Array<[string, string]>, appended = ""): string {
  const copy = folder();
  mkdirSync(path.join(copy, "scheduler"));
  for (const module of IMPORTED)
    copyFileSync(
      path.join(import.meta.dirname, module),
      path.join(copy, module),
    );
  let source = readFileSync(
    path.join(import.meta.dirname, "test-store.ts"),
    "utf8",
  );
  for (const [from, to] of plants) {
    expect(source).toContain(from);
    source = source.replace(from, () => to);
  }
  writeFileSync(path.join(copy, "test-store.ts"), `${source}${appended}`);
  return path.join(copy, "test-store.ts");
}

async function sharedStore(module: string): Promise<number> {
  const directory = folder();
  const rounds = await Promise.all(
    ["writer", "writer", "reader", "reader"].map(
      async (role) =>
        new Promise<Round>((resolve, reject) => {
          const child = spawn(
            process.execPath,
            ["--input-type=module", "-e", LOOP, module, directory, role],
            { stdio: ["ignore", "pipe", "inherit"] },
          );
          let out = "";
          child.stdout.on("data", (data: Buffer) => {
            out += data.toString();
          });
          child.on("error", reject);
          child.on("close", () => {
            resolve(JSON.parse(out) as Round);
          });
        }),
    ),
  );
  const readers = rounds.filter(({ role }) => role === "reader");
  for (const reader of readers) expect(reader.rounds).toBeGreaterThan(50);
  let misses = 0;
  for (const reader of readers) misses += reader.misses;
  return misses;
}

it("always finds a result that two other checkouts rewrite at the same moment, since each record replaces its entry and the latest pointer in one rename and a reader opens the pointer by path, and a control that writes in place lets a reader miss it", async () => {
  const [kept, inPlace] = await Promise.all([
    sharedStore(path.join(import.meta.dirname, "test-store.ts")),
    sharedStore(
      planted(
        [["  renameSync,\n", ""]],
        "\nfunction renameSync(from: string, to: string): void {\n  writeFileSync(to, readFileSync(from));\n  rmSync(from);\n}\n",
      ),
    ),
  ]);
  expect(kept).toBe(0);
  expect(inPlace).toBeGreaterThan(0);
}, 30_000);

it.runIf(process.platform === "linux")(
  "on Linux, where a folder listing beside a rename-over can leave out the renamed entry, a control that lists the folder without the latest pointer lets a reader miss a result",
  async () => {
    expect(
      await sharedStore(
        planted([
          ["const latest = latestOf(file);", "const latest = undefined;"],
        ]),
      ),
    ).toBeGreaterThan(0);
  },
  30_000,
);
