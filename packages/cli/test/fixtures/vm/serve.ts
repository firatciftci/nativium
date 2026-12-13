import { Buffer } from "node:buffer";
import process from "node:process";
import { preview } from "vite";

const requests = JSON.parse(process.argv[2] ?? "[]") as Array<{
  pathname: string;
  headers: Array<[string, string]>;
}>;
const server = await preview({
  logLevel: "silent",
  preview: { port: 0, open: false },
});
const address = server.httpServer.address();
const port = typeof address === "object" && address != null ? address.port : 0;
const files: Record<
  string,
  { body: string; headers: Array<[string, string]> }
> = {};
for (const { pathname, headers } of requests) {
  const response = await fetch(`http://localhost:${port}${pathname}`, {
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
await server.close();
process.stdout.write(`vm files ${JSON.stringify(files)}\n`);
