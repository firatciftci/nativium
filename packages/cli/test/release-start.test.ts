import { HeadlessHost } from "@nativium/core/internal/dev";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, it } from "vitest";
import { throwOnEarlyReads } from "./frameworks/early-reads.ts";
import { releaseCopy } from "./frameworks/release.ts";

const counter = fileURLToPath(
  new URL("../../../apps/counter", import.meta.url),
);
const out = mkdtempSync(path.join(tmpdir(), "sn-release-start-"));
const bundle = await releaseCopy(counter, out);

afterAll(() => {
  rmSync(out, { recursive: true, force: true });
});

it("reads no top-level value of a release build before it is set", async () => {
  const script = path.join(bundle, "strict.js");
  writeFileSync(
    script,
    throwOnEarlyReads(readFileSync(path.join(bundle, "main.js"), "utf8")),
  );
  const host = new HeadlessHost("https://localhost/", { script });
  await host.start();
  host.close();
}, 60_000);
