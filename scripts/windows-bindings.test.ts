import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { checkWindowsBindings, takeBinding } from "./windows-bindings.ts";

it("packing accepts only the Windows bindings that the workflow built from the same commit", () => {
  const scratch = mkdtempSync(path.join(tmpdir(), "sn-windows-bindings-"));
  onTestFinished(() => {
    rmSync(scratch, { recursive: true, force: true });
  });
  const made = path.join(scratch, "made");
  const folders = ["arm64", "x64"].map((name) => path.join(scratch, name));
  const [arm64 = "", x64 = ""] = folders;
  const check = (commit: string) => () => {
    checkWindowsBindings(commit, folders);
  };
  const take = (folder: string) => () => {
    takeBinding(made, folder, "bbb");
  };
  const refused =
    /from bbb\. Push that commit, run `gh workflow run windows\.yml` on it, and once it passes run `pnpm run windows-bindings`/;
  for (const folder of [made, ...folders]) mkdirSync(folder);
  writeFileSync(path.join(arm64, "nativium.node"), "older");
  writeFileSync(path.join(arm64, "dropped.node"), "older");
  expect(check("bbb")).toThrow(refused);
  expect(take(arm64)).toThrow(
    "the Windows workflow's download for arm64 doesn't hold nativium-gpu.node and nativium.node",
  );
  writeFileSync(path.join(made, "nativium.node"), "built");
  expect(take(arm64)).toThrow("download for arm64 doesn't hold");
  expect(existsSync(path.join(arm64, "dropped.node"))).toBe(true);
  writeFileSync(path.join(made, "nativium-gpu.node"), "built");
  take(arm64)();
  expect(existsSync(path.join(arm64, "dropped.node"))).toBe(false);
  expect(check("bbb")).toThrow(refused);
  take(x64)();
  expect(check("bbb")).not.toThrow();
  expect(check("ccc")).toThrow(/from ccc\./);
  writeFileSync(path.join(x64, "nativium.node"), "edited");
  expect(check("bbb")).toThrow(refused);
  take(x64)();
  for (const name of ["nativium.node", "nativium-gpu.node"])
    rmSync(path.join(x64, name));
  writeFileSync(
    path.join(x64, "BUILT.json"),
    `${JSON.stringify({ commit: "bbb", files: {} }, null, 2)}\n`,
  );
  expect(check("bbb")).toThrow(refused);
});
