import type { Origin } from "@nativium/vite/internal/integrations";
import { findIntegrations } from "@nativium/vite/internal/integrations";
import { Buffer } from "node:buffer";
import process from "node:process";
import { preview } from "vite";

const requests = JSON.parse(process.argv[2] ?? "[]") as Array<{
  pathname: string;
  headers: Array<[string, string]>;
}>;

async function start(root: string): Promise<Origin> {
  const integrations = await findIntegrations(root);
  const own = integrations.find((item) => item.prerender != null)?.prerender;
  if (own != null) return own({ root });
  const server = await preview({
    logLevel: "silent",
    preview: { port: 0, open: false },
  });
  const address = server.httpServer.address();
  const port =
    typeof address === "object" && address != null ? address.port : 0;
  return { url: `http://localhost:${port}`, close: async () => server.close() };
}

const origin = await start(process.cwd());
const files: Record<
  string,
  { body: string; headers: Array<[string, string]> }
> = {};
for (const { pathname, headers } of requests) {
  const response = await fetch(new URL(pathname, origin.url), {
    headers: [...headers, ["sec-fetch-site", "same-origin"]],
  });
  if (!response.ok) continue;
  files[pathname] = {
    body: Buffer.from(await response.arrayBuffer()).toString("latin1"),
    headers: [...response.headers].filter(
      ([name]) =>
        !/^(?:content-encoding|content-length|transfer-encoding|connection|keep-alive|date)$/.test(
          name,
        ),
    ),
  };
}
await origin.close();
process.stdout.write(`vm files ${JSON.stringify(files)}\n`);
