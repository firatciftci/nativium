import { Controller } from "@nativium/core/internal/dev";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { afterAll, expect, it, vi } from "vitest";
import { devServer, SETTLE, stop } from "./harness.ts";
import {
  bundle,
  copyApp,
  MARKER,
  plant,
  releaseBuild,
  root,
  SECRET,
  VARIABLES,
} from "./release.ts";

const SERVER_MODULES = ["astro:env/server", "astro:config/server"];
const parent = path.join(import.meta.dirname, "../.scratch");
mkdirSync(parent, { recursive: true });
const scratch = mkdtempSync(path.join(parent, "private-variables-"));

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

function filesWith(folder: string, text: string): Array<string> {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => readFileSync(file).includes(text))
    .map((file) => path.relative(folder, file));
}

const NEXT_PAGE = "planted-page";
const NEXT_PROPS = "planted-in-get-server-side-props";
const NEXT_FILES = {
  "server-only.ts": `export const read = (from: string) => \`\${from} ${SECRET} \${process.env["PLANTED_IN_FILE"]}\`;`,
  "pages/planted.tsx": `import { read } from "../server-only";
export const getServerSideProps = async () => {
  const own = "${NEXT_PROPS}" + process.env["PLANTED_IN_SHELL"];
  return { props: { size: (own + read("props")).length } };
};
export default function Planted({ size }: { size: number }) {
  return <main><h1>{String(size)} ${NEXT_PAGE}</h1></main>;
}
`,
  "pages/api/planted.ts": `import type { NextApiRequest, NextApiResponse } from "next";
import { read } from "../../server-only";
export default function handler(_: NextApiRequest, response: NextApiResponse) {
  response.json({ size: ("${SECRET}" + read("api")).length });
}
`,
};

function astroCopy(name: string, more: string): string {
  const copy = path.join(scratch, name);
  copyApp(path.join(root, "frameworks/astro"), copy);
  plant(copy, "astro", more);
  return copy;
}

async function bundled(copy: string): Promise<string> {
  const out = `${copy}-out`;
  await bundle(copy, out);
  return path.join(out, "native");
}

it.each(readdirSync(path.join(root, "frameworks")))(
  "keeps private variables out of the app's bundle with %s",
  async (name) => {
    const app = path.join(root, "frameworks", name);
    const native = path.join(await releaseBuild(app), "native");
    expect(filesWith(native, MARKER)).not.toEqual([]);
    expect(filesWith(native, SECRET)).toEqual([]);
  },
  900_000,
);

it("keeps private variables and Astro's server modules out of the app in development", async () => {
  const copy = astroCopy(
    "development",
    `globalThis.answers = {};
${SERVER_MODULES.map((name) => `import("${name}").then(() => { answers["${name}"] = "loaded"; }, () => { answers["${name}"] = "refused"; });`).join("\n")}
`,
  );
  const { child, output, started } = devServer(copy, ["headless"], VARIABLES);
  let controller: Controller | null = null;
  try {
    const connected = await Controller.connect(await started);
    controller = connected;
    await vi.waitFor(
      async () => {
        expect(
          JSON.parse(
            String(
              await connected.drive(
                "eval",
                ["JSON.stringify(globalThis.answers)"],
                "headless",
              ),
            ),
          ),
        ).toEqual(
          Object.fromEntries(SERVER_MODULES.map((name) => [name, "refused"])),
        );
      },
      { ...SETTLE, timeout: 120_000 },
    );
    const read = String(
      await connected.drive("eval", ["globalThis.planted"], "headless"),
    );
    expect(read).toContain(MARKER);
    expect(read).not.toContain(SECRET);
  } catch (error) {
    throw new Error(`${String(error)}\n${output.join("")}`, { cause: error });
  } finally {
    controller?.close();
    await stop(child);
  }
}, 300_000);

it.each(SERVER_MODULES)(
  "refuses a release build whose app code imports %s",
  async (name) => {
    const copy = astroCopy(name.replaceAll(/\W/g, "-"), "");
    const config = path.join(copy, "astro.config.mjs");
    writeFileSync(
      config,
      readFileSync(config, "utf8").replace(
        "defineConfig({",
        () => `defineConfig({
  vite: {
    plugins: [
      {
        name: "planted",
        enforce: "pre",
        transform(code, id) {
          return this.environment.name === "native" && id.endsWith("/planted.ts")
            ? \`import * as server from "${name}";\\n\${code}\\nglobalThis.server = server;\`
            : null;
        },
      },
    ],
  },`,
      ),
    );
    await expect(bundled(copy)).rejects.toThrow(
      `The "${name}" module is only available server-side`,
    );
  },
  900_000,
);

it("keeps what getServerSideProps and an API route read out of the app's bundle", async () => {
  const copy = path.join(scratch, "next-pages");
  copyApp(path.join(root, "frameworks/next-pages"), copy);
  plant(copy, "next-pages");
  for (const [file, code] of Object.entries(NEXT_FILES))
    writeFileSync(path.join(copy, file), code);
  const native = await bundled(copy);
  expect(filesWith(native, NEXT_PAGE)).not.toEqual([]);
  expect(filesWith(native, SECRET)).toEqual([]);
  expect(
    filesWith(native, NEXT_PROPS).filter((file) => !file.endsWith(".map")),
  ).toEqual([]);
}, 900_000);

it("keeps the code of Astro's actions out of the app's bundle", async () => {
  const copy = astroCopy(
    "actions",
    'import { actions } from "astro:actions";\nglobalThis.plantedAction = actions.plantedAction;\n',
  );
  mkdirSync(path.join(copy, "src/actions"));
  writeFileSync(
    path.join(copy, "src/actions/index.ts"),
    `import { defineAction } from "astro:actions";
export const server = {
  plantedAction: defineAction({ handler: () => "${SECRET}" }),
};
`,
  );
  const native = await bundled(copy);
  expect(filesWith(native, "plantedAction")).not.toEqual([]);
  expect(filesWith(native, SECRET)).toEqual([]);
}, 900_000);
