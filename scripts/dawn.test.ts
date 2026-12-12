import { bundleApp } from "@sveltenative/cli/internal/build";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { androidProject } from "#cli/android";
import { fetchDawn, iosDawn } from "./gpu/dawn.ts";

const temporary: Array<string> = [];

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  for (const directory of temporary.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function scratch(prefix: string): string {
  const directory = mkdtempSync(path.join(tmpdir(), prefix));
  temporary.push(directory);
  return directory;
}

async function build(name: string) {
  return bundleApp(
    path.join(
      import.meta.dirname,
      "..",
      "packages",
      "cli",
      "test",
      "fixtures",
      "capabilities",
      name,
    ),
    { outDir: scratch("sn-dawn-app-"), hasBytecode: false },
  );
}

it("fetches Dawn only for an app that links the GPU unit, and checks its SHA-256", async () => {
  const unused = await build("unused");
  const app = await build("webgpu");
  const home = scratch("sn-dawn-home-");
  vi.stubEnv("HOME", home);
  const fetching = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(new Response("not Dawn"));
  await fetchDawn(iosDawn(unused.linked.units.ios));
  expect(androidProject(unused).gradle.dependencies).not.toContain(
    "dev.sveltenative:gpu",
  );
  expect(fetching).not.toHaveBeenCalled();
  expect(existsSync(path.join(home, ".cache"))).toBe(false);
  expect(androidProject(app).gradle.dependencies).toContain(
    "dev.sveltenative:gpu",
  );
  await expect(fetchDawn(iosDawn(app.linked.units.ios))).rejects.toThrow(
    /SHA-256 [\da-f]{64}, expected 0058f4ac/,
  );
  expect(existsSync(path.join(home, ".cache"))).toBe(false);
}, 60_000);
