import type { Server } from "node:http";
import { createServer } from "node:http";
import { afterEach, expect, it } from "vitest";
import { WebDevice } from "#web";

const LIMIT = 5000;
const open: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const close of open.splice(0)) await close();
});

async function failureAgainst(server: Server): Promise<string> {
  server.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const address = server.address();
  if (address == null || typeof address === "string")
    throw new Error("the server has no port");
  const url = `http://127.0.0.1:${address.port}/`;
  const device = new WebDevice(url);
  open.push(async () => {
    await device.close();
    server.closeAllConnections();
    server.close();
  });
  try {
    await device.start(LIMIT);
  } catch (error) {
    expect(String(error)).toContain(url);
    return String(error);
  }
  return "it started";
}

it("fails, naming the server, when the server never answers", async () => {
  expect(await failureAgainst(createServer(() => {}))).toContain(
    `Timeout ${LIMIT}ms exceeded`,
  );
}, 60_000);

it("fails, naming the server, when the hub refuses the connection", async () => {
  const server = createServer((_, response) => response.end("<p>page</p>"));
  expect(await failureAgainst(server)).toContain(
    "closed the browser's hub connection before starting it",
  );
}, 60_000);

it("fails, naming the server, when the hub never answers", async () => {
  const server = createServer((_, response) => response.end("<p>page</p>"));
  server.on("upgrade", () => {});
  expect(await failureAgainst(server)).toContain(
    `didn't start the browser in ${LIMIT / 1000} s`,
  );
}, 60_000);
