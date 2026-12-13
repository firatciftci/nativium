import { writeFileSync } from "node:fs";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { createGenerator } from "ts-json-schema-generator";

function nativeSchema(): string {
  const schema = createGenerator({
    path: fileURLToPath(
      new URL("../packages/core/src/native/config.ts", import.meta.url),
    ),
    tsconfig: fileURLToPath(new URL("../tsconfig.json", import.meta.url)),
    type: "NativeConfig",
    expose: "export",
    jsDoc: "none",
    sortProps: true,
    skipTypeCheck: true,
  }).createSchema("NativeConfig");
  return `${JSON.stringify(
    { ...schema, title: "package.json#nativium" },
    null,
    2,
  )}\n`;
}

writeFileSync(
  process.argv[2] ??
    fileURLToPath(new URL("../packages/vite/schema.json", import.meta.url)),
  nativeSchema(),
);
