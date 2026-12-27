import { HeadlessHost } from "@nativium/core/internal/dev";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { afterAll, expect, it, vi } from "vitest";
import { SETTLE, stop, text } from "./harness.ts";
import { bundle, copyApp, root } from "./release.ts";
import { serveBuilt } from "./web-builds.ts";

type Edits = Array<[from: string, to: string]>;

const parent = path.join(import.meta.dirname, "../.scratch");
mkdirSync(parent, { recursive: true });
const scratch = mkdtempSync(path.join(parent, "app-answers-"));

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

const USER = String.raw`/\buser=(\w+)/.exec(cookie ?? "")?.[1] ?? "nobody"`;

function reactPage(name: string, session: string, next = "<ul>"): Edits {
  return [
    [
      'import { useState } from "react"',
      'import { useEffect, useState } from "react"',
    ],
    [next, `<p className="user">{ user }</p>${next}`],
    [
      `function ${name}() {`,
      `function ${name}() {
  const [user, setUser] = useState("");
  useEffect(() => {
    void ${session}.then(({ user }) => {
      setUser(user);
    });
  }, []);`,
    ],
  ];
}

const SESSION: Edits = [
  [
    "export const Route",
    `const getSession = createServerFn({ method: "GET" }).handler(() => {
  const cookie = getRequestHeader("cookie");
  return { user: ${USER} };
});
export const Route`,
  ],
  [
    'import { createServerFn } from "@tanstack/react-start";',
    `import { createServerFn } from "@tanstack/react-start";
import { getRequestHeader } from "@tanstack/react-start/server";`,
  ],
];

const QUERY = {
  "src/router.tsx": `import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { setupRouterSsrQueryIntegration } from "@tanstack/react-router-ssr-query";
import { routeTree } from "./routeTree.gen";
export function getRouter() {
  const queryClient = new QueryClient();
  const router = createRouter({ routeTree, context: { queryClient } });
  setupRouterSsrQueryIntegration({ router, queryClient });
  return router;
}`,
};

const APPS: Array<{
  name: string;
  title?: string;
  page: string;
  edits: Edits;
  files: Record<string, string>;
}> = [
  {
    name: "react-router",
    page: "app/routes/home.tsx",
    edits: reactPage(
      "Home",
      'fetch("/api/session").then((answer) => answer.json())',
    ),
    files: {
      "app/routes/session.ts": `export function loader({ request }) {
  const cookie = request.headers.get("cookie");
  return Response.json({ user: ${USER} });
}`,
      "app/routes.ts": `import { index, route } from "@react-router/dev/routes";
export default [
  index("routes/home.tsx"),
  route("about", "routes/about.tsx"),
  route("api/session", "routes/session.ts"),
];`,
    },
  },
  {
    name: "sveltekit",
    page: "src/routes/+page.svelte",
    edits: [
      [
        'let name = $state("");',
        `let name = $state("");
  let user = $state("");
  $effect(() => {
    void fetch("/api/session")
      .then((answer) => answer.json())
      .then((session) => {
        user = session.user;
      });
  });`,
      ],
      ["<ul>", '<p class="user">{user}</p><ul>'],
    ],
    files: {
      "src/routes/api/session/+server.ts": `export function GET({ request }) {
  const cookie = request.headers.get("cookie");
  return Response.json({ user: ${USER} });
}`,
    },
  },
  {
    name: "react-router",
    title: "react-router and a first page that redirects",
    page: "app/routes/home.tsx",
    edits: [
      ["import { Link,", "import { Link, redirect,"],
      [
        'return { items: ["Item 1", "Item 2"] };',
        'throw redirect("/welcome");',
      ],
    ],
    files: {
      "app/routes/welcome.tsx": `export function loader({ request }) {
  const cookie = request.headers.get("cookie");
  return { user: ${USER} };
}
export default function Welcome({ loaderData }) {
  return <><p className="user">{ loaderData.user }</p><ul><li>Item 1</li></ul></>;
}`,
      "app/routes.ts": `import { index, route } from "@react-router/dev/routes";
export default [
  index("routes/home.tsx"),
  route("about", "routes/about.tsx"),
  route("welcome", "routes/welcome.tsx"),
];`,
    },
  },
  {
    name: "sveltekit",
    title: "sveltekit and a first page that redirects",
    page: "src/routes/+page.server.ts",
    edits: [
      [
        'import type { PageServerLoad } from "./$types";',
        'import { redirect } from "@sveltejs/kit";',
      ],
      [
        'export const load: PageServerLoad = () => ({ items: ["Item 1", "Item 2"] });',
        'export const load = () => redirect(307, "/welcome");',
      ],
    ],
    files: {
      "src/routes/welcome/+page.server.ts": `export function load({ request }) {
  const cookie = request.headers.get("cookie");
  return { user: ${USER} };
}`,
      "src/routes/welcome/+page.svelte": `<script>
  let { data } = $props();
</script>
<p class="user">{ data.user }</p><ul><li>Item 1</li></ul>`,
    },
  },
  {
    name: "tanstack-start",
    title: "tanstack-start and a component that asks while a loader runs",
    page: "src/routes/index.tsx",
    edits: [
      [
        '.handler(() => [\n  "Item 1",\n  "Item 2",\n]);',
        `.handler(async () => {
  await new Promise((resolve) => setTimeout(resolve, 500));
  return ["Item 1", "Item 2"];
});`,
      ],
    ],
    files: {
      "src/routes/__root.tsx": `import { createRootRoute, Outlet } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { getRequestHeader } from "@tanstack/react-start/server";
import { useEffect, useState } from "react";
const getSession = createServerFn({ method: "GET" }).handler(() => {
  const cookie = getRequestHeader("cookie");
  return { user: ${USER} };
});
function Session() {
  const [user, setUser] = useState("");
  useEffect(() => {
    void getSession().then(({ user }) => {
      setUser(user);
    });
  }, []);
  return <p className="user">{ user }</p>;
}
export const Route = createRootRoute({
  shellComponent: ({ children }) => (
    <html lang="en">
      <head><title>TanStack Start</title></head>
      <body><Session />{ children }</body>
    </html>
  ),
  component: Outlet,
});`,
    },
  },
  {
    name: "tanstack-start",
    page: "src/routes/index.tsx",
    edits: [...reactPage("Home", "getSession()"), ...SESSION],
    files: {},
  },
  {
    name: "tanstack-start",
    title: "tanstack-start and TanStack Query",
    page: "src/routes/index.tsx",
    edits: [
      [
        "loader: async () => getItems(),",
        "loader: async ({ context }) => context.queryClient.ensureQueryData(session),",
      ],
      [
        "const items = Route.useLoaderData();",
        `const items = ["Item 1"];
  const loaded = Route.useLoaderData().user;
  const { user } = useSuspenseQuery(session).data;`,
      ],
      [
        "<ul>",
        '<p className="user">{ user === loaded ? user : "two users" }</p><ul>',
      ],
      [
        "export const Route",
        `const session = queryOptions({
  queryKey: ["session"],
  queryFn: async () => getSession(),
  staleTime: 60_000,
});
export const Route`,
      ],
      ...SESSION,
      [
        'import { useState } from "react";',
        `import { queryOptions, useSuspenseQuery } from "@tanstack/react-query";
import { useState } from "react";`,
      ],
    ],
    files: QUERY,
  },
  {
    name: "nuxt",
    page: "app/pages/index.vue",
    edits: [
      [
        'const name = ref("");',
        `const name = ref("");
const user = ref("");
onMounted(async () => {
  const session = await $fetch("/api/session");
  user.value = session.user;
});`,
      ],
      ["<ul>", '<p class="user">{{ user }}</p><ul>'],
    ],
    files: {
      "server/api/session.ts": `export default defineEventHandler((event) => {
  const cookie = getHeader(event, "cookie");
  return { user: ${USER} };
});`,
    },
  },
  {
    name: "next",
    page: "app/counter.tsx",
    edits: reactPage(
      "Counter",
      'fetch("/api/session").then((answer) => answer.json())',
      '<p className="greeting">',
    ),
    files: {
      "app/api/session/route.ts": `export function GET(request) {
  const cookie = request.headers.get("cookie");
  return Response.json({ user: ${USER} });
}`,
    },
  },
  {
    name: "astro",
    page: "src/pages/index.astro",
    edits: [
      ["export const prerender = true;", 'return Astro.redirect("/welcome");'],
    ],
    files: {
      "src/pages/welcome.astro": `---
const cookie = Astro.request.headers.get("cookie");
const user = ${USER};
---
<html lang="en">
  <head><title>Welcome</title></head>
  <body><p class="user">{ user }</p><ul><li>Item 1</li></ul></body>
</html>`,
    },
  },
];

async function build(
  label: string,
  { name, page, edits, files }: (typeof APPS)[number],
): Promise<{ name: string; copy: string; out: string }> {
  const copy = path.join(scratch, label);
  copyApp(path.join(root, "frameworks", name), copy);
  let source = readFileSync(path.join(copy, page), "utf8");
  for (const [from, to] of edits) {
    expect(source).toContain(from);
    source = source.replace(from, () => to);
  }
  writeFileSync(path.join(copy, page), source);
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(copy, file)), { recursive: true });
    writeFileSync(path.join(copy, file), content);
  }
  const out = `${copy}-out`;
  await bundle(copy, out);
  return { name, copy, out };
}

async function launches(
  { name, copy, out }: Awaited<ReturnType<typeof build>>,
  starts: Array<string>,
  isLastOffline = false,
): Promise<Array<unknown>> {
  const { child, output, started } = serveBuilt(name, copy);
  let host: HeadlessHost | null = null;
  try {
    const url = await started;
    const opened = new HeadlessHost(url.replace("0.0.0.0", "127.0.0.1"), {
      script: path.join(out, "native/main.js"),
    });
    host = opened;
    await opened.start();
    const seen: Array<unknown> = [];
    for (const [index, cookie] of starts.entries()) {
      if (isLastOffline && index === starts.length - 1) await stop(child);
      if (index > 0)
        opened.evaluate(
          `document.cookie = "${cookie}"; document.querySelector(".user").textContent = ""; location.assign("/")`,
        );
      await vi.waitFor(() => {
        expect(opened.evaluate(text("ul"))).toContain("Item 1");
        expect(opened.evaluate(text(".user"))).not.toBe("");
      }, SETTLE);
      await new Promise((resolve) => {
        setTimeout(resolve, 1000);
      });
      seen.push(opened.evaluate(text(".user")));
    }
    return seen;
  } catch (error) {
    throw new Error(`${String(error)}\n${output.join("")}`, { cause: error });
  } finally {
    host?.close();
    await stop(child);
  }
}

it.each(
  APPS.map((app, index) => ({ app, index, title: app.title ?? app.name })),
)(
  "shows who is signed in at every launch with $title",
  async ({ app, index }) => {
    const built = await build(`${app.name}-${index}`, app);
    expect(await launches(built, ["", "user=ada", "user=grace"])).toEqual([
      "nobody",
      "ada",
      "grace",
    ]);
  },
  900_000,
);

it("starts a Next.js app without a connection on the last page the server sent", async () => {
  const built = await build("next-kept", {
    name: "next",
    page: "app/page.tsx",
    edits: [],
    files: {
      "next.config.mjs": `const value = "private, max-age=0, stale-while-revalidate=86400";
export default {
  headers: async () => [{ source: "/", headers: [{ key: "cache-control", value }] }],
};`,
      "app/page.tsx": `import { headers } from "next/headers";
export default async function Home() {
  const cookie = (await headers()).get("cookie");
  return <main><p className="user">{${USER}}</p><ul><li>Item 1</li></ul></main>;
}`,
    },
  });
  expect(await launches(built, ["", "user=ada", "user=ada"], true)).toEqual([
    "nobody",
    "ada",
    "ada",
  ]);
}, 900_000);

it("opens a SvelteKit page whose universal load asks the app's own server, at every launch and without a connection", async () => {
  const built = await build("sveltekit-universal", {
    name: "sveltekit",
    page: "src/routes/+page.svelte",
    edits: [["<ul>", '<p class="user">{data.user}</p><ul>']],
    files: {
      "src/routes/+page.server.ts": "export {};",
      "src/routes/+page.ts": `export async function load({ fetch }) {
  const answer = await fetch("/api/session");
  return { ...(await answer.json()), items: ["Item 1"] };
}`,
      "src/routes/api/session/+server.ts": `export function GET({ request }) {
  const cookie = request.headers.get("cookie");
  return Response.json({ user: ${USER} });
}`,
    },
  });
  expect(await launches(built, ["", "user=ada", "user=grace"])).toEqual([
    "nobody",
    "ada",
    "grace",
  ]);
  expect(await launches(built, ["", ""], true)).toEqual(["nobody", "nobody"]);
}, 900_000);

it("starts a SvelteKit app with a public variable that changed on the server", async () => {
  const built = await build("sveltekit-env", {
    name: "sveltekit",
    page: "src/routes/+page.svelte",
    edits: [
      [
        '<script lang="ts">',
        '<script lang="ts">\n  import { GREETING } from "$app/env/public";',
      ],
      ["<ul>", '<p class="user">{GREETING}</p><ul>'],
    ],
    files: {
      ".env": "GREETING=old",
      "src/env.ts": `import { defineEnvVars } from "@sveltejs/kit/env";
export const variables = defineEnvVars({ GREETING: { public: true } });`,
    },
  });
  writeFileSync(path.join(built.copy, ".env"), "GREETING=new");
  expect(await launches(built, ["", ""])).toEqual(["old", "new"]);
}, 900_000);
