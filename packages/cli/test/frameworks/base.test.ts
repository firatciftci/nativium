import { ROUTES } from "@nativium/core/internal/build";
import { Controller, HeadlessHost } from "@nativium/core/internal/dev";
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { prerender } from "#prerender";
import { inFrontOf, passOn } from "./front.ts";
import {
  devServer,
  rendersWithoutOrigin,
  SETTLE,
  stop,
  tap,
  text,
} from "./harness.ts";
import { proxy } from "./redirects.ts";
import { bundle, copyApp, root } from "./release.ts";
import { APPS, serveBuilt } from "./web-builds.ts";

type Run = (code: string) => unknown;
type App = {
  title: string;
  first?: string;
  pictures: string;
  edits: Record<string, Array<[from: string, to: string]>>;
  prepare?: (app: string) => void;
};

const NEXT = write({
  "next.config.mjs": 'export default { basePath: "/shop" };\n',
});
const NEXT_SLASH = write({
  "next.config.mjs":
    'export default { basePath: "/shop", trailingSlash: true };\n',
});
const POLICY = { "content-security-policy": "script-src-attr 'none'" };
const HANDLER = `(() => {
  document.body.insertAdjacentHTML("beforeend", '<b class="probe" onclick="globalThis.didRun = true"></b>');
  document.querySelector(".probe").click();
  return globalThis.didRun === true;
})()`;
const PICTURE =
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"></svg>';
const NESTED = PICTURE.replace("24", "48");
const OWN = 'import own from "./own.svg?url&no-inline";\n';
const IMAGES = '<img src={own} alt="" /><img src="/shop/picture.svg" alt="" />';
const ROUTER = `${OWN}import { createRoot } from "react-dom/client";
import { createBrowserRouter, Link } from "react-router";
import { RouterProvider } from "react-router/dom";

const router = createBrowserRouter(
  [
    {
      path: "/",
      element: (
        <main>
          <h1>Home</h1>
          ${IMAGES}
          <ul><li>Item 1</li><li>Item 2</li></ul>
          <Link className="about" to="/about">About</Link>
        </main>
      ),
    },
    {
      path: "/about",
      element: (
        <main>
          <h1>About</h1>
          <Link className="home" to="/">Home</Link>
        </main>
      ),
    },
  ],
  { basename: import.meta.env.BASE_URL },
);
createRoot(document.querySelector("#app")!).render(<RouterProvider {...{ router }} />);
`;
const TO_ABOUT: [string, string] = ['href="/about"', 'href="/shop/about"'];
const TO_HOME: [string, string] = ['href="/"', 'href="/shop/"'];
const NEXT_IMAGES: Array<[string, string]> = [
  [
    'import { useState } from "react";',
    'import { useState } from "react";\nimport own from "./own.svg";',
  ],
  ["<>", `<>${IMAGES.replace("{own}", "{own.src}")}`],
];
const CASES: Record<string, App> = {
  astro: {
    title: "Astro",
    pictures: "src/components",
    edits: {
      "astro.config.mjs": [["  output:", '  base: "/shop",\n  output:']],
      "src/pages/index.astro": [
        TO_ABOUT,
        ['src="/picture.svg"', 'src="/shop/picture.svg"'],
      ],
      "src/components/Counter.tsx": [
        ["import", `${OWN}import`],
        ["<>", '<><img src={own} alt="" />'],
      ],
      "src/pages/about.astro": [TO_HOME],
    },
  },
  next: {
    title: "Next.js",
    first: "/shop",
    pictures: "app",
    edits: { "app/counter.tsx": NEXT_IMAGES },
    prepare: NEXT,
  },
  "next-pages": {
    title: "Next.js",
    first: "/shop",
    pictures: "components",
    edits: { "components/counter.tsx": NEXT_IMAGES },
    prepare: NEXT,
  },
  nuxt: {
    title: "Nuxt",
    pictures: "app/pages",
    edits: {
      "nuxt.config.ts": [
        ["  devtools:", '  app: { baseURL: "/shop/" },\n  devtools:'],
      ],
      "app/pages/index.vue": [
        ['<script setup lang="ts">\n', `<script setup lang="ts">\n${OWN}`],
        ["</h1>", '</h1><img :src="own" alt="" />'],
      ],
    },
  },
  react: {
    title: "Home",
    pictures: "src",
    edits: { "vite.config.ts": [["plugins:", 'base: "/shop/", plugins:']] },
    prepare(app) {
      write({ "src/main.tsx": ROUTER })(app);
      const from = path.join(root, "frameworks/react-router/node_modules");
      const name = "react-router";
      symlinkSync(path.join(from, name), path.join(app, "node_modules", name));
    },
  },
  "react-router": {
    title: "React Router",
    pictures: "app/routes",
    edits: {
      "react-router.config.ts": [["{}", '{ basename: "/shop" }']],
      "app/routes/home.tsx": [
        [
          'import { useState } from "react";',
          `${OWN}import { useState } from "react";`,
        ],
        ["</h1>", `</h1>${IMAGES.replace("/shop/", "/")}`],
      ],
    },
  },
  sveltekit: {
    title: "SvelteKit",
    pictures: "src/routes",
    edits: {
      "vite.config.ts": [["adapter()", 'adapter(), paths: { base: "/shop" }']],
      "src/routes/+page.svelte": [
        TO_ABOUT,
        ['<script lang="ts">\n', `<script lang="ts">\n${OWN}`],
        ["</h1>", `</h1>${IMAGES}`],
      ],
      "src/routes/about/+page.svelte": [TO_HOME],
    },
  },
  "tanstack-start": {
    title: "TanStack Start",
    pictures: "src/routes",
    edits: {
      "vite.config.ts": [["plugins:", 'base: "/shop/", plugins:']],
      "src/routes/index.tsx": [
        [
          'import { useState } from "react";',
          `${OWN}import { useState } from "react";`,
        ],
        ["</h1>", `</h1>${IMAGES}`],
      ],
    },
  },
};
const ADDRESS = String.raw`location.href.slice(location.origin.length).replace(/^\/shop(?=$|\?)/, "/shop/")`;
const PICTURES = "JSON.stringify([...document.images].map(({ src }) => src))";
const REQUESTS = `performance.getEntriesByType("resource").map(({ name }) => new URL(name).pathname)`;

function write(files: Record<string, string>): (app: string) => void {
  return (app) => {
    for (const [file, code] of Object.entries(files))
      writeFileSync(path.join(app, file), code);
  };
}

async function withCopy(
  name: string,
  { pictures, edits, prepare }: App,
  run: (app: string, out: string) => Promise<void>,
): Promise<void> {
  const parent = path.join(import.meta.dirname, "../.scratch");
  mkdirSync(parent, { recursive: true });
  const folder = mkdtempSync(path.join(parent, "base-"));
  const app = path.join(folder, name);
  copyApp(path.join(root, "frameworks", name), app);
  prepare?.(app);
  const shared = name === "sveltekit" ? "static" : "public";
  mkdirSync(path.join(app, shared, "shop"), { recursive: true });
  write({
    [path.join(shared, "picture.svg")]: PICTURE,
    [path.join(shared, "shop/picture.svg")]: NESTED,
    [path.join(pictures, "own.svg")]: PICTURE,
  })(app);
  for (const [file, changes] of Object.entries(edits)) {
    let code = readFileSync(path.join(app, file), "utf8");
    for (const [from, to] of changes) {
      expect(code).toContain(from);
      code = code.replace(from, () => to);
    }
    writeFileSync(path.join(app, file), code);
  }
  try {
    await run(app, path.join(folder, "out"));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

async function shows(run: Run, address: string, title: string): Promise<void> {
  await vi.waitFor(async () => {
    expect(await run(`[${ADDRESS}, ${text("h1")}].join(" ")`)).toBe(
      `${address} ${title}`,
    );
  }, SETTLE);
}

async function walk(
  run: Run,
  title: string,
  act: (code: string) => unknown,
): Promise<void> {
  await shows(run, "/shop/", title);
  expect(await run(`${REQUESTS}.includes("/")`)).toBe(false);
  await act(tap(".about"));
  await shows(run, "/shop/about", "About");
  await act("location.reload()");
  await shows(run, "/shop/about", "About");
  await act(tap(".home"));
  await shows(run, "/shop/", title);
  await act("location.reload()");
  await shows(run, "/shop/", title);
  await act(
    'history.replaceState(null, "", "/?tab=notes#more"); location.reload()',
  );
  await shows(run, "/shop/?tab=notes#more", title);
  await act('location.assign("/shop/about?tab=notes")');
  await shows(run, "/shop/about?tab=notes", "About");
}

async function showsPictures(run: Run, native: string): Promise<void> {
  await vi.waitFor(async () => {
    const sources = JSON.parse(String(await run(PICTURES))) as Array<string>;
    const shown = sources.map((source) => new URL(source).pathname.slice(1));
    const bundled = readdirSync(native, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".svg"))
      .filter(
        (file) => readFileSync(path.join(native, file), "utf8") === PICTURE,
      );
    expect(shown).toHaveLength(2);
    expect(bundled).toHaveLength(2);
    expect(new Set(bundled)).toEqual(new Set(shown));
    const folder = path.dirname(
      shown.find((file) => path.basename(file) === "picture.svg") ?? "",
    );
    expect(
      readFileSync(path.join(native, folder, "shop/picture.svg"), "utf8"),
    ).toBe(NESTED);
  }, SETTLE);
}

async function open(
  url: string,
  script: string,
  use: (run: Run) => Promise<void>,
): Promise<void> {
  const host = new HeadlessHost(url, { script });
  try {
    await host.start();
    await use((code) => host.evaluate(code));
  } finally {
    host.close();
  }
}

async function withRelease(
  name: string,
  app: App,
  use: (release: {
    folder: string;
    native: string;
    origin: string;
    asked: Array<string>;
  }) => Promise<void>,
): Promise<void> {
  await withCopy(name, app, async (folder, out) => {
    await bundle(folder, out);
    const { child, output, started } = serveBuilt(
      name,
      APPS[name]?.server == null ? path.join(out, "web") : folder,
    );
    const asked: Array<string> = [];
    let front: Awaited<ReturnType<typeof proxy>> | null = null;
    try {
      const { origin } = new URL(await started);
      const opened = await proxy(
        origin.replace("0.0.0.0", "127.0.0.1"),
        (url) => {
          asked.push(new URL(url, origin).pathname);
          return null;
        },
        null,
      );
      front = opened;
      const native = path.join(out, "native");
      await use({ folder, native, origin: opened.origin, asked });
    } catch (error) {
      throw new Error(`${String(error)}\n${output.join("")}`, { cause: error });
    } finally {
      front?.close();
      await stop(child);
    }
  });
}

describe.for(Object.entries(CASES))(
  "frameworks/%s under a base path",
  ([name, app]) => {
    const { title, first = "/shop/" } = app;

    it("opens on its first page in development", async () => {
      await withCopy(name, app, async (folder) => {
        const { child, output, started } = devServer(folder, ["headless"]);
        let controller: Controller | null = null;
        try {
          const connected = await Controller.connect(await started);
          controller = connected;
          const run: Run = async (code) =>
            connected.drive("eval", [code], "headless");
          await shows(run, "/shop/", title);
          expect(await run("location.pathname")).toBe(first);
          await walk(run, title, async (code) =>
            run(`void setTimeout(() => { ${code}; })`),
          );
        } catch (error) {
          throw new Error(`${String(error)}\n${output.join("")}`, {
            cause: error,
          });
        } finally {
          controller?.close();
          await stop(child);
        }
      });
    }, 300_000);

    it("opens on its first page in a release build, and records that page", async () => {
      await withRelease(name, app, async (release) => {
        const { folder, native, origin, asked } = release;
        await open(origin, path.join(native, "main.js"), async (run) => {
          await shows(run, "/shop/", title);
          expect(await run("location.pathname")).toBe(first);
          await run("history.back()");
          await new Promise((resolve) => {
            setTimeout(resolve, 300);
          });
          await shows(run, "/shop/", title);
          await showsPictures(run, native);
          await walk(run, title, (code) => run(code));
        });
        await rendersWithoutOrigin(native, title);
        const main = path.join(native, "main.js");
        const script = readFileSync(main, "utf8").replace(
          `globalThis.${ROUTES} = `,
          "void ",
        );
        writeFileSync(main, script);
        const front = await inFrontOf(origin, (_, request, response) => {
          passOn(request, response, origin, {
            added: (type) => (type.includes("html") ? POLICY : {}),
          });
          return true;
        });
        try {
          const routes = await prerender(
            { root: folder, outDir: native, hooks: undefined },
            async () => ({ url: front.origin, close: async () => {} }),
          );
          expect(Object.keys(routes.responses)).not.toContain("/");
          expect(asked).not.toContain("/");
          writeFileSync(
            main,
            `globalThis.${ROUTES} = ${JSON.stringify(routes)};\n${script}`,
          );
          await open(front.origin, main, async (run) => {
            await shows(run, "/shop/", title);
            expect(await run(HANDLER)).toBe(name === "react");
          });
        } finally {
          front.close();
        }
      });
    }, 600_000);
  },
);

it.for(["next", "next-pages"])(
  "opens frameworks/%s on /shop/ when its addresses end with a slash and its first page leaves a rejection unhandled",
  { timeout: 600_000 },
  async (name) => {
    const app = CASES[name];
    if (app == null) throw new Error(`no ${name}`);
    await withRelease(
      name,
      {
        ...app,
        prepare(folder) {
          NEXT_SLASH(folder);
          appendFileSync(
            path.join(folder, app.pictures, "counter.tsx"),
            'if (typeof window !== "undefined") void Promise.reject(new Error("left"));\n',
          );
        },
      },
      async ({ native, origin, asked }) => {
        await open(origin, path.join(native, "main.js"), async (run) => {
          await shows(run, "/shop/", app.title);
          expect(await run("location.pathname")).toBe("/shop/");
          await run(tap(".about"));
          await shows(run, "/shop/about/", "About");
        });
        await rendersWithoutOrigin(
          native,
          app.title,
          name === "next" ? "rgb(1, 2, 3)" : null,
        );
        expect(asked).not.toContain("/");
      },
    );
  },
);
