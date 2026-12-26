import fs, { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, it, vi } from "vitest";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const tracer = pathToFileURL(path.join(root, "scripts/test-trace.ts")).href;

it("records what a release is built from, and nothing else, both when it builds one and when it finds one, so the test cache and the coverage map see the same inputs in any order of the tests", async () => {
  const app = path.join(root, "frameworks/react-router");
  mkdirSync(path.join(root, ".nativium"), { recursive: true });
  const folder = mkdtempSync(path.join(root, ".nativium/release-reads-"));
  const traces = path.join(folder, "traces");
  mkdirSync(traces);
  vi.stubEnv("NATIVIUM_TEST_TRACE", traces);
  vi.stubEnv("NATIVIUM_TEST_TRACE_FILE", "the test");
  vi.stubEnv("NODE_OPTIONS", `--import=${tracer}`);
  vi.resetModules();
  const { releaseBuild } = await import("./release.ts");
  const stat = vi.spyOn(fs, "statSync");
  syncBuiltinESMExports();
  const takeReads = (): Array<string> => {
    const files = stat.mock.calls.map(([file]) =>
      path.relative(root, String(file)).replaceAll("\\", "/"),
    );
    stat.mockClear();
    return files.filter((file) => /^(?:frameworks|packages)\//.test(file));
  };
  try {
    const built = await releaseBuild(app, folder);
    const fresh = takeReads();
    expect(readdirSync(traces)).toEqual([]);
    expect(await releaseBuild(app, folder)).toBe(built);
    expect(takeReads()).toEqual(fresh);
    expect(fresh).toEqual(
      expect.arrayContaining([
        "frameworks/react-router/app/routes/home.tsx",
        "packages/react-router/src/vite.ts",
      ]),
    );
  } finally {
    stat.mockRestore();
    syncBuiltinESMExports();
    vi.unstubAllEnvs();
    rmSync(folder, { recursive: true, force: true });
  }
}, 300_000);
