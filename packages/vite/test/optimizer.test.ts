import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer } from "vite";
import { expect, it } from "vitest";
import { optimizerPlugin } from "#optimizer";

async function optimized(root: string, source: string): Promise<string> {
  const server = await createServer({
    root,
    configFile: false,
    logLevel: "silent",
    server: { middlewareMode: true, ws: false },
    optimizeDeps: {
      include: ["probe-dep"],
      noDiscovery: true,
      rolldownOptions: {
        plugins: [
          optimizerPlugin(source, {
            name: "probe",
            transform: (code) => {
              const text = readFileSync(source, "utf8");
              return code.replace("raw", () => text);
            },
          }),
        ],
      },
    },
  });
  try {
    const { client } = server.environments;
    const entry = await client.transformRequest("/main.js");
    const url = /from "([^"]+)"/u.exec(entry?.code ?? "")?.[1] ?? "";
    const dep = await client.transformRequest(url);
    return dep?.code ?? "";
  } finally {
    await server.close();
  }
}

it("optimizes dependencies again when the code of an optimizer plugin changes", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "optimizer-"));
  try {
    const dep = path.join(root, "node_modules", "probe-dep");
    mkdirSync(dep, { recursive: true });
    writeFileSync(
      path.join(dep, "package.json"),
      JSON.stringify({ name: "probe-dep", type: "module", main: "index.js" }),
    );
    writeFileSync(path.join(dep, "index.js"), 'export default "raw";\n');
    writeFileSync(
      path.join(root, "main.js"),
      'import value from "probe-dep";\nexport default value;\n',
    );
    const source = path.join(root, "plugin.txt");
    writeFileSync(source, "first");
    expect(await optimized(root, source)).toContain('"first"');
    writeFileSync(source, "second");
    expect(await optimized(root, source)).toContain('"second"');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
