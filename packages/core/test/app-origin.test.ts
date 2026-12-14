import { expect, it, vi } from "vitest";
import type { Host } from "#host";
import { createFetch } from "#web/fetch";
import { XMLHttpRequest } from "#web/xhr";

const bundled = new Map([["/data.json", '{"name":"bundled"}']]);
const seen: Array<string> = [];
const host: Host = {
  apply: () => {},
  baseURL: "https://localhost/",
  request: (id, method, url) => {
    seen.push(`${method} ${url}`);
    const file =
      method === "GET" || method === "HEAD"
        ? bundled.get(new URL(url).pathname)
        : undefined;
    setTimeout(() => {
      if (file == null) {
        host.responded?.(id, 404, "Not Found", url, [["content-length", "0"]]);
      } else {
        host.responded?.(id, 200, "OK", url, [
          ["content-type", "application/json"],
        ]);
        if (method === "GET")
          host.received?.(id, new TextEncoder().encode(file).buffer);
      }
      host.completed?.(id, null);
    }, 1);
  },
  cancelRequest: () => {},
  requestSync: (method, url) => [
    JSON.stringify({
      status: 404,
      statusText: "Not Found",
      url,
      headers: [["content-length", "0"]],
    }),
    new ArrayBuffer(0),
  ],
};
const fetch = createFetch(host);
vi.stubGlobal("fetch", fetch);

it("reads a bundled file and gets 404 for anything else on an origin without a server", async () => {
  const found = await fetch("https://localhost/data.json");
  expect(found.status).toBe(200);
  expect(await found.json()).toEqual({ name: "bundled" });
  for (const method of ["GET", "HEAD", "POST"]) {
    const missing = await fetch("https://localhost/missing.json", {
      method,
      ...(method === "POST" && { body: "{}" }),
    });
    expect([
      missing.status,
      missing.statusText,
      missing.ok,
      await missing.text(),
    ]).toEqual([404, "Not Found", false, ""]);
  }
  const xhr = new XMLHttpRequest();
  const events: Array<string> = [];
  for (const type of ["load", "error"])
    xhr.addEventListener(type, () => {
      events.push(type);
    });
  xhr.open("GET", "https://localhost/missing.json");
  xhr.send();
  await vi.waitFor(() => expect(xhr.readyState).toBe(XMLHttpRequest.DONE));
  expect([xhr.status, xhr.statusText, xhr.responseText, events]).toEqual([
    404,
    "Not Found",
    "",
    ["load"],
  ]);
  expect(seen).toContain("POST https://localhost/missing.json");
  const sync = new XMLHttpRequest();
  sync.open("GET", "https://localhost/missing.json", false);
  sync.send();
  expect([sync.status, sync.statusText, sync.responseText]).toEqual([
    404,
    "Not Found",
    "",
  ]);
});
