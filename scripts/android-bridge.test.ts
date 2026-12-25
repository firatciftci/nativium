import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");
const header = readFileSync(
  path.join(root, "hosts/android/src/main/cpp/bridge.hpp"),
  "utf8",
);
const folder = mkdtempSync(path.join(os.tmpdir(), "android-bridge-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

function run(name: string, source: string, seconds: number, flags = ["-O1"]) {
  const place = path.join(folder, name);
  mkdirSync(place);
  writeFileSync(path.join(place, "bridge.hpp"), source);
  const program = path.join(place, "bridge");
  execFileSync("c++", [
    "-std=c++20",
    "-pthread",
    ...flags,
    `-I${place}`,
    path.join(root, "hosts/android/test/bridge.cpp"),
    "-o",
    program,
  ]);
  const ran = spawnSync(program, [String(seconds)], { encoding: "utf8" });
  return `${ran.stdout}${ran.stderr}`;
}

const FAULTS: Array<[string, string, string, string]> = [
  [
    "answers that run ahead of the events before them",
    "inboxes_[index(side)].push_back(std::move(call));",
    "if (call->kind == Kind::Ask) inboxes_[index(side)].push_front(std::move(call)); else inboxes_[index(side)].push_back(std::move(call));",
    "an answer came before the events posted ahead of it",
  ],
  [
    "a UI thread that serves nothing while it waits",
    "if (!serves || !serve(here, guard)) changed_.wait(guard);",
    "if (!serves || here == Side::Ui || !serve(here, guard)) changed_.wait(guard);",
    "the two threads wait for each other",
  ],
  [
    "answers that don't belong to the call they're raised in",
    "if (serves) call->raisedBy = runs_;",
    "",
    "the two threads wait for each other",
  ],
  [
    "events raised inside a call that wait for the page's task",
    "(*found)->runsPage && std::any_of",
    "false && std::any_of",
    "an event raised inside a call ran after the answer that followed it",
  ],
  [
    "events served whenever JavaScript waits",
    "return !call->runsPage || isInside(call, Kind::Ask);",
    "return true;",
    "an earlier event interrupted the page's task",
  ],
  [
    "core reads that wait for the page's task",
    "return !call->runsPage || isInside(call, Kind::Ask);",
    "return isInside(call, Kind::Ask);",
    "a call that runs no page code waited for the page's task",
  ],
  [
    "accessibility reads that wait for the page's task",
    "return !call->runsPage || isInside(call, Kind::Ask);",
    "return !call->runsPage && call->kind == Kind::Post || isInside(call, Kind::Ask);",
    "an accessibility read waited for the page's task",
  ],
  [
    "a measurement that may call back",
    "if (serves && isMeasuring_) return false;",
    "",
    "the two threads wait for each other",
  ],
  [
    "a bridge that serves until it's idle",
    "while (due-- > 0 && serve(side, guard)) {",
    "while (serve(side, guard)) {",
    "a message waited until the bridge was idle",
  ],
  [
    "frames that aren't held back",
    "return isHeld_;\n  }\n\n  void commit",
    "return isHeld_ = false;\n  }\n\n  void commit",
    "JavaScript piled up frames",
  ],
  [
    "a page that waits until its last frame is applied",
    "return isHeld_;\n  }\n\n  void commit",
    "while (*state_ != State::Applied) usleep(100);\n    return isHeld_ = false;\n  }\n\n  void commit",
    "a timer, a message, a ping, or a read waited for the UI thread",
  ],
  [
    "calls that pass the frame held back before them",
    "if (isHeld_) behind_.push_back(std::move(body));\n    else toUi_",
    "toUi_",
    "a call passed the frame it was made after",
  ],
  [
    "calls dropped behind the frame held back before them",
    "for (auto& body : std::exchange(behind_, {})) toUi_(std::move(body));",
    "behind_.clear();",
    "a call was lost, sent twice, or out of order",
  ],
  [
    "a frame that still counts as held after it's sent",
    "isHeld_ = false;\n    *state_ = State::Sent;",
    "*state_ = State::Sent;",
    "a call was lost, sent twice, or out of order",
  ],
  [
    "a held frame that nobody sends",
    "if (state->exchange(State::Applied) == State::Wanted) resume();",
    "*state = State::Applied;",
    "the last change was never drawn",
  ],
  [
    "a UI thread that keeps serving after its answer",
    "if (!serves || !serve(here, guard)) changed_.wait(guard);",
    "if (!serves || !serve(here, guard)) changed_.wait(guard); else while (serve(here, guard)) {}",
    "the UI thread had its answer and went on serving JavaScript",
  ],
  [
    "a value that passes another event of its module",
    "if (!queued->latest) return false;",
    "",
    "a value moved ahead of another event of its module",
  ],
];

describe("the bridge between the Android host's two threads", () => {
  it("keeps order, answers, and measurements apart", () => {
    const ran = run("whole", header, 2);
    expect(ran).toContain("passed");
  }, 120_000);

  it.runIf(process.platform === "darwin")(
    "has no data race",
    () => {
      const ran = run("race", header, 2, ["-O1", "-g", "-fsanitize=thread"]);
      expect(ran).toContain("passed");
      expect(ran).not.toContain("WARNING: ThreadSanitizer");
    },
    120_000,
  );

  it.each(FAULTS)(
    "notices %s",
    (name, right, wrong, sign) => {
      expect(header.split(right)).toHaveLength(2);
      const ran = run(
        name.replaceAll(/\W/g, "-"),
        header.replace(right, () => wrong),
        1,
      );
      expect(ran).toContain(sign);
    },
    120_000,
  );
});
