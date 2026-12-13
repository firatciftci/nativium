import { parseSpec } from "@nativium/core/internal/build";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { viewComponent } from "#view-component";

it("generates the component of a native view", async () => {
  const file = fileURLToPath(
    new URL("fixtures/gauge.native.ts", import.meta.url),
  );
  const spec = parseSpec(file, readFileSync(file, "utf8"));
  if (spec == null) throw new Error("no spec");
  await expect(viewComponent(spec)).toMatchFileSnapshot(
    "fixtures/golden/gauge.view.svelte",
  );
});
