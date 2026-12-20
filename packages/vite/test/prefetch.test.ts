import type { HotPayload } from "vite";
import { expect, it } from "vitest";
import { importsOf, Prefetcher, WARM } from "#dev-prefetch";

type Sent = { id: string; data: [string, string, { cached: boolean }] };

const GRAPH: Record<string, Array<string>> = {
  "/a.js": ["/b.js", "/c.js"],
  "/b.js": ["/d.js"],
  "/c.js": [],
  "/d.js": [],
};

function codeOf(url: string): string {
  return (GRAPH[url] ?? [])
    .map((dep) => `await __vite_ssr_import__("${dep}", {});`)
    .join("\n");
}

function request(id: string, url: string, isCached = false): HotPayload {
  return {
    type: "custom",
    event: "vite:invoke",
    data: {
      name: "fetchModule",
      id: `send:${id}`,
      data: [url, "", { cached: isCached }],
    },
  };
}

function setup() {
  const posted: Array<Sent> = [];
  const delivered: Array<{ id: string; code: string }> = [];
  const prefetcher = new Prefetcher(
    (payload) => {
      posted.push((payload as { data: Sent }).data);
    },
    (payload) => {
      const data = (
        payload as { data: { id: string; data: { result: { code: string } } } }
      ).data;
      delivered.push({ id: data.id, code: data.data.result.code });
    },
    () => false,
  );
  const wasHandled = (sent: Sent): boolean =>
    prefetcher.receive({
      type: "custom",
      event: "vite:invoke",
      data: {
        id: sent.id.replace("send:", "response:"),
        data: { result: { code: codeOf(sent.data[0]) } },
      },
    });
  return { posted, delivered, prefetcher, wasHandled };
}

it("finds the static imports of transformed modules", () => {
  expect(importsOf(codeOf("/a.js"))).toEqual(["/b.js", "/c.js"]);
  expect(importsOf('await __vite_ssr_import__("node:fs");')).toEqual([]);
});

it("fetches a module's imports before the runner asks for them", async () => {
  const { posted, delivered, prefetcher, wasHandled } = setup();
  prefetcher.send(request("1", "/a.js"));
  expect(posted.map((sent) => sent.data[0])).toEqual(["/a.js"]);
  expect(wasHandled(posted[0]!)).toBe(false);
  expect(posted.map((sent) => sent.data[0])).toEqual([
    "/a.js",
    "/b.js",
    "/c.js",
  ]);
  expect(wasHandled(posted[1]!)).toBe(true);
  expect(posted.map((sent) => sent.data[0])).toContain("/d.js");
  prefetcher.send(request("2", "/b.js"));
  prefetcher.send(request("3", "/c.js"));
  expect(posted).toHaveLength(4);
  wasHandled(posted[2]!);
  await Promise.resolve();
  expect(delivered).toEqual([
    { id: "response:2", code: codeOf("/b.js") },
    { id: "response:3", code: codeOf("/c.js") },
  ]);
});

it("forwards cached requests and drops prefetched code after an update", () => {
  const { posted, prefetcher, wasHandled } = setup();
  prefetcher.send(request("1", "/a.js"));
  wasHandled(posted[0]!);
  wasHandled(posted[1]!);
  prefetcher.receive({ type: "update", updates: [] });
  prefetcher.send(request("2", "/b.js"));
  prefetcher.send(request("3", "/a.js", true));
  expect(posted.slice(-2).map((sent) => sent.id)).toEqual(["send:2", "send:3"]);
});

it("fetches a module the runner asks for after an update afresh, though a prefetch of it from before the update is still in flight", async () => {
  const { posted, delivered, prefetcher, wasHandled } = setup();
  prefetcher.send(request("1", "/a.js"));
  wasHandled(posted[0]!);
  const before = posted.find((sent) => sent.data[0] === "/b.js")!;
  prefetcher.receive({ type: "update", updates: [] });
  prefetcher.send(request("2", "/b.js"));
  expect(posted.at(-1)?.id).toBe("send:2");
  wasHandled(before);
  await Promise.resolve();
  expect(delivered.map((answer) => answer.id)).not.toContain("response:2");
});

it("refetches and re-evaluates a module whose prefetched code the runner never took, since the server counts that code as served", () => {
  const { posted, prefetcher, wasHandled } = setup();
  prefetcher.send(request("1", "/a.js"));
  wasHandled(posted[0]!);
  const dropped = posted.find((sent) => sent.data[0] === "/b.js")!;
  const kept = posted.find((sent) => sent.data[0] === "/c.js")!;
  wasHandled(kept);
  prefetcher.receive({ type: "update", updates: [] });
  wasHandled(dropped);
  for (const [id, url] of [
    ["2", "/b.js"],
    ["3", "/c.js"],
  ] as const) {
    prefetcher.send(request(id, url, true));
    const sent = posted.at(-1)!;
    expect(sent.id).toBe(`send:${id}`);
    expect(sent.data[2].cached).toBe(false);
    const response = {
      type: "custom" as const,
      event: "vite:invoke",
      data: {
        id: `response:${id}`,
        data: { result: { code: codeOf(url), invalidate: false } },
      },
    };
    expect(prefetcher.receive(response)).toBe(false);
    expect(response.data.data.result.invalidate).toBe(true);
  }
  prefetcher.send(request("4", "/b.js", true));
  expect(posted.at(-1)?.id).toBe("send:3");
});

it("answers cached checks for verified modules until an update arrives", async () => {
  const { posted, delivered, prefetcher, wasHandled } = setup();
  prefetcher.send(request("1", "/a.js"));
  wasHandled(posted[0]!);
  prefetcher.send(request("2", "/a.js", true));
  prefetcher.send(request("3", "/a.js", true));
  await Promise.resolve();
  expect(posted.filter((sent) => sent.data[0] === "/a.js")).toHaveLength(1);
  expect(delivered.map((answer) => answer.id)).toEqual([
    "response:2",
    "response:3",
  ]);
  prefetcher.receive({ type: "update", updates: [] });
  prefetcher.send(request("4", "/a.js", true));
  expect(posted.at(-1)?.id).toBe("send:4");
  wasHandled(posted.at(-1)!);
  prefetcher.send(request("5", "/a.js", true));
  expect(posted.filter((sent) => sent.data[0] === "/a.js")).toHaveLength(2);
});

it("replays the answer for a module served under another URL", async () => {
  const { posted, delivered, prefetcher } = setup();
  prefetcher.send(request("1", "/@alias"));
  prefetcher.receive({
    type: "custom",
    event: "vite:invoke",
    data: {
      id: "response:1",
      data: { result: { code: "", url: "/real.js", invalidate: true } },
    },
  });
  prefetcher.send(request("2", "/@alias"));
  await Promise.resolve();
  expect(posted).toHaveLength(1);
  expect(delivered).toEqual([{ id: "response:2", code: "" }]);
});

it("fetches the modules of the last session as soon as the hub lists them", async () => {
  const { posted, delivered, prefetcher, wasHandled } = setup();
  expect(
    prefetcher.receive({
      type: "custom",
      event: WARM,
      data: [
        ["/d.js", "/b.js"],
        ["/c.js", "/a.js"],
      ],
    }),
  ).toBe(true);
  expect(posted.map((sent) => [sent.data[0], sent.data[1]])).toEqual([
    ["/d.js", "/b.js"],
    ["/c.js", "/a.js"],
  ]);
  for (const sent of posted) wasHandled(sent);
  prefetcher.send(request("1", "/d.js"));
  await Promise.resolve();
  expect(delivered).toEqual([{ id: "response:1", code: "" }]);
  expect(posted).toHaveLength(2);
});
