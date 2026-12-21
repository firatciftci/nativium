import { Buffer } from "node:buffer";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import process from "node:process";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import type { Outcome } from "./test-outcome.ts";
import { cache } from "./test-cache-fixture.ts";
import { accepted, framed, runInner } from "./test-outcome.ts";
import { wall } from "./test-schedule.ts";
import {
  entriesOf,
  fixture,
  folder,
  PLAIN,
  removeFolders,
} from "./test-store-seal.ts";
import { folderOf } from "./test-store.ts";

const saved = process.env.NATIVIUM_SCHEDULER_PLANT;

afterEach(() => {
  if (saved == null) delete process.env.NATIVIUM_SCHEDULER_PLANT;
  else process.env.NATIVIUM_SCHEDULER_PLANT = saved;
});

afterAll(removeFolders);

const NAME = "0123456789abcdef01234567.json";
const STORE = folder();

function outcomeOf(code: number): Outcome {
  return {
    code,
    fullPath: null,
    kept: [{ file: PLAIN, name: NAME, text: "{}" }],
    used: [],
    unread: new Set(),
    upkeep: {
      root: "/",
      at: "2026-12-21T12:00:00.000Z",
      walls: new Map([[PLAIN, 1]]),
      audited: new Set(),
      disagreements: new Map(),
      reused: 0,
    },
    recording: {
      isJob: false,
      passes: 1,
      recordable: 1,
      refusal: null,
      unhandled: 0,
    },
    summary: {
      reused: 0,
      audited: 0,
      disagreements: [],
      total: 1,
      passed: new Map([[PLAIN, 1]]),
      reasons: new Map(),
      unrun: [],
      part: undefined,
      shuffle: null,
    },
    lines: "",
  };
}

async function ended(bytes: Buffer, end: string) {
  const message = path.join(folder(), "message");
  writeFileSync(message, bytes);
  return runInner(
    process.execPath,
    [
      "-e",
      `const fs = require("node:fs"); fs.writeFileSync(3, fs.readFileSync(${JSON.stringify(message)})); ${end}`,
    ],
    process.env,
    STORE,
  );
}

const KILL = 'process.kill(process.pid, "SIGKILL"); setTimeout(() => {}, 9000)';

describe("what the process that runs the tests hands over", () => {
  it.each([0, 1, 75])(
    "is taken whole when the process ends with the code %i that the message names",
    async (code) => {
      const outcome = outcomeOf(code);
      expect(await ended(framed(outcome), `process.exit(${code})`)).toEqual({
        code,
        outcome,
      });
    },
  );

  it("is dropped after a signal or another code than the message names, and the control unmatched-outcome takes both", async () => {
    const green = outcomeOf(0);
    expect(await ended(framed(green), KILL)).toEqual({
      code: 137,
      outcome: null,
    });
    expect(await ended(framed(green), "process.exit(1)")).toEqual({
      code: 1,
      outcome: null,
    });
    expect(await ended(framed(outcomeOf(1)), "process.exit(0)")).toEqual({
      code: 0,
      outcome: null,
    });
    process.env.NATIVIUM_SCHEDULER_PLANT = "unmatched-outcome";
    expect(await ended(framed(green), KILL)).toEqual({
      code: 137,
      outcome: green,
    });
    expect(await ended(framed(green), "process.exit(1)")).toEqual({
      code: 1,
      outcome: green,
    });
  });

  it("is dropped when it is missing, cut off anywhere, or holds bytes of another writer, and the control unframed-outcome takes the last", async () => {
    const outcome = outcomeOf(0);
    const whole = framed(outcome);
    for (let length = 0; length < whole.length; length++)
      expect(
        accepted(0, whole.subarray(0, length), STORE),
        String(length),
      ).toBeNull();
    expect(accepted(0, whole, STORE)).toEqual(outcome);
    const mixed = Buffer.concat([whole, Buffer.from("forged")]);
    expect(accepted(0, mixed, STORE)).toBeNull();
    expect(await ended(whole.subarray(0, -1), "process.exit(0)")).toEqual({
      code: 0,
      outcome: null,
    });
    process.env.NATIVIUM_SCHEDULER_PLANT = "unframed-outcome";
    expect(accepted(0, mixed, STORE)).toEqual(outcome);
  });

  it("is dropped when bytes follow its one value inside the frame, whatever they are, and the control padded-outcome takes the padded one", () => {
    const outcome = outcomeOf(0);
    const whole = framed(outcome);
    const inside = (tail: Buffer) => {
      const header = Buffer.alloc(4);
      header.writeUInt32BE(whole.length - 4 + tail.length);
      return Buffer.concat([header, whole.subarray(4), tail]);
    };
    const forged = framed({ ...outcomeOf(0), kept: [] });
    expect(accepted(0, inside(forged), STORE)).toBeNull();
    expect(accepted(0, inside(Buffer.from(" \n")), STORE)).toBeNull();
    process.env.NATIVIUM_SCHEDULER_PLANT = "padded-outcome";
    expect(accepted(0, inside(Buffer.from(" \n")), STORE)).toEqual(outcome);
  });

  it("is dropped whole when a name in it could leave the folder its file maps to, a link included, and the control unchecked-names takes the ../ forgery", () => {
    const escape = path.relative(
      folderOf(STORE, PLAIN),
      path.join(path.dirname(STORE), "escaped.txt"),
    );
    const names = [
      escape,
      `../${NAME}`,
      path.join(folderOf(STORE, PLAIN), NAME),
      `a/${NAME}`,
      `a\\${NAME}`,
      "..",
      ".",
      "",
      "latest",
      "wall",
    ];
    for (const name of names) {
      const kept = outcomeOf(0);
      kept.kept.push({ file: PLAIN, name, text: "forged" });
      expect(accepted(0, framed(kept), STORE), name).toBeNull();
      const used = outcomeOf(0);
      used.used.push({ file: PLAIN, name });
      expect(accepted(0, framed(used), STORE), name).toBeNull();
    }
    const late = outcomeOf(0);
    late.upkeep.at = "../../escaped";
    expect(accepted(0, framed(late), STORE)).toBeNull();
    const linkedFolder = folder();
    mkdirSync(path.dirname(folderOf(linkedFolder, PLAIN)), { recursive: true });
    symlinkSync(folder(), folderOf(linkedFolder, PLAIN));
    expect(accepted(0, framed(outcomeOf(0)), linkedFolder)).toBeNull();
    const linkedEntry = folder();
    mkdirSync(folderOf(linkedEntry, PLAIN), { recursive: true });
    symlinkSync(
      path.join(folder(), "elsewhere"),
      path.join(folderOf(linkedEntry, PLAIN), NAME),
    );
    expect(accepted(0, framed(outcomeOf(0)), linkedEntry)).toBeNull();
    expect(accepted(0, framed(outcomeOf(0)), STORE)).toEqual(outcomeOf(0));
    const forged = outcomeOf(0);
    forged.kept.push({ file: PLAIN, name: escape, text: "forged" });
    process.env.NATIVIUM_SCHEDULER_PLANT = "unchecked-names";
    expect(accepted(0, framed(forged), STORE)).toEqual(forged);
  });

  it("passes any exit code through when it only refuses to record", () => {
    for (const code of [0, 1, 137])
      expect(accepted(code, framed({ refused: "why" }), STORE)).toEqual({
        refused: "why",
      });
    expect(accepted(0, framed({ refused: 1 } as never), STORE)).toBeNull();
  });

  it("is taken from a red run, and the control only-green-outcomes drops it", () => {
    const red = outcomeOf(1);
    expect(accepted(1, framed(red), STORE)).toEqual(red);
    process.env.NATIVIUM_SCHEDULER_PLANT = "only-green-outcomes";
    expect(accepted(1, framed(red), STORE)).toBeNull();
  });
});

const NOTHING = "test cache: recorded nothing: the process that ran the tests";

it.each([
  ["exits 0 before it hands anything over", "process.exit(0);", 0, 75],
  [
    "exits 0 in the middle of its message",
    "writeSync(3, new Uint8Array([0, 0, 1, 0, 255])); process.exit(0);",
    0,
    75,
  ],
  ["exits 1 before it hands anything over", "process.exit(1);", 1, 1],
  ["is killed", 'process.kill(process.pid, "SIGKILL");', 137, 137],
])(
  "records nothing and doesn't pass when the process that runs the tests %s, and the control pass-without-outcome gives back that process's code",
  { timeout: 120_000 },
  (_, end, code, status) => {
    const root = fixture({
      "setup.ts": `import { writeSync } from "node:fs";
import process from "node:process";
export default function setup(): () => void {
  writeSync(1, "");
  return () => { ${end} };
}
`,
      "test/inject.test.ts":
        'import { expect, it } from "vitest";\nit("passes", () => { expect(1).toBe(1); });\n',
    });
    const store = folder();
    const run = cache(root, store);
    expect(run.status, run.output).toBe(status);
    expect(run.output).toContain(`${NOTHING} ended with ${code} and`);
    expect(run.output).toMatch(/Tests .*6 passed/);
    expect(readdirSync(store)).toEqual([]);
    const planted = cache(root, store, {
      NATIVIUM_SCHEDULER_PLANT: "pass-without-outcome",
    });
    expect(planted.status, planted.output).toBe(code);
    expect(readdirSync(store)).toEqual([]);
  },
);

it(
  "keeps the passes and the times of a red run, so one failing file doesn't make the others run again, and marks what the next run reuses as used",
  { timeout: 120_000 },
  () => {
    const red = "test/red.test.ts";
    const root = fixture({
      [red]:
        'import { expect, it } from "vitest";\nit("fails", () => { expect(1).toBe(2); });\n',
    });
    const store = folder();
    const first = cache(root, store);
    expect(first.status, first.output).toBe(1);
    expect(first.output).toContain("reused 0 of 7 files, audited 0, recorded");
    expect(entriesOf(store, PLAIN)).toHaveLength(1);
    expect(entriesOf(store, red)).toEqual([]);
    for (const file of [PLAIN, red])
      expect(wall(store, file), file).toBeGreaterThan(0);
    const [entry = ""] = entriesOf(store, PLAIN);
    utimesSync(entry, 1000, 1000);
    const second = cache(root, store);
    expect(second.status, second.output).toBe(1);
    const { ran } = JSON.parse(
      readFileSync(
        path.join(root, ".nativium/test-cache/last-run.json"),
        "utf8",
      ),
    ) as { ran: Array<string> };
    expect(ran).toContain(red);
    expect(ran).not.toContain(PLAIN);
    expect(statSync(entry).mtimeMs).toBeGreaterThan(1_000_000);
  },
);
