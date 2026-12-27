import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { afterEach, expect, it, vi } from "vitest";
import { policiesOf } from "#dom/csp";
import { renewed } from "#dom/server-policies";
import { document as page } from "#renderer";
import { launch } from "@nativium/core/headless";
import { serverData } from "@nativium/core/integration";
import { holdTo } from "@nativium/core/internal/navigation";
import Counter from "./fixtures/Counter.ts";

const NONCE = "bWFkZSBhdCBidWlsZCB0aW1l";
const running: { app: ReturnType<typeof launch> | null } = { app: null };

function held(): Array<string> {
  return policiesOf(page).policies.map(
    ({ disposition, text }) => `${disposition} ${text}`,
  );
}

afterEach(async () => {
  holdTo([]);
  await running.app?.destroy();
});

it("holds a page to its server's policies beside the ones in the Vite config", () => {
  running.app = launch(Counter, {
    contentSecurityPolicy: "img-src 'none'",
    contentSecurityPolicyReportOnly: "font-src 'none'",
  });
  const own = ["enforce img-src 'none'", "report font-src 'none'"];
  holdTo([
    { text: "img-src 'none'", disposition: "enforce" },
    { text: "script-src 'none', style-src 'none'", disposition: "enforce" },
    { text: "connect-src 'none'", disposition: "report" },
  ]);
  expect(held()).toEqual([
    ...own,
    "enforce script-src 'none'",
    "enforce style-src 'none'",
    "report connect-src 'none'",
  ]);
  const meta = document.createElement("meta");
  meta.httpEquiv = "Content-Security-Policy";
  meta.content = "object-src 'none'";
  document.head.append(meta);
  holdTo([{ text: "media-src 'none'", disposition: "enforce" }]);
  expect(held()).toEqual([
    ...own,
    "enforce object-src 'none'",
    "enforce media-src 'none'",
  ]);
  meta.remove();
});

it("never holds a page to the text that stands for a nonce", () => {
  running.app = launch(Counter);
  const recorded =
    "script-src 'nonce-recorded-0'; style-src 'nonce-recorded-1'";
  holdTo([
    { text: recorded, disposition: "enforce", isMeta: true },
    { text: "script-src 'nonce-recorded-0'", disposition: "enforce" },
  ]);
  const [both = "", first = ""] = held();
  const nonces = [...both.matchAll(/'nonce-([\w+/]{24})'/gu)].map(
    ([, nonce]) => nonce,
  );
  expect(new Set(nonces).size).toBe(2);
  expect(first).toBe(`enforce script-src 'nonce-${nonces[0]}'`);
});

it("gives a recorded answer a new nonce, everywhere it has the old one", () => {
  running.app = launch(Counter);
  const answer = {
    status: 200,
    headers: [
      ["content-type", "text/x-component"],
      ["content-security-policy", `script-src 'nonce-${NONCE}'`],
    ] as Array<[string, string]>,
    body: `{"nonce":"${NONCE}","text":"made"}`,
  };
  const { headers, body } = renewed(answer);
  const nonce = /"nonce":"([^"]+)"/u.exec(body)?.[1] ?? "";
  expect(nonce).toHaveLength(24);
  expect(nonce).not.toBe(NONCE);
  expect(body).toBe(`{"nonce":"${nonce}","text":"made"}`);
  expect(headers).toContainEqual([
    "content-security-policy",
    `script-src 'nonce-${nonce}'`,
  ]);
});

it("renews a short nonce only in the policy, so no other text changes", () => {
  running.app = launch(Counter);
  const { headers, body } = renewed({
    status: 200,
    headers: [["content-security-policy", "script-src 'nonce-abc'"]],
    body: '"abc"',
  });
  expect(body).toBe('"abc"');
  expect(headers[0]?.[1]).toMatch(/^script-src 'nonce-[\w+/]{24}'$/u);
});

it("renews the nonce that a recorded page declares in a meta tag", () => {
  running.app = launch(Counter);
  const { body } = renewed({
    status: 200,
    headers: [["content-type", "text/html; charset=utf-8"]],
    body: `<head><meta http-equiv="content-security-policy" content="script-src &#39;nonce-${NONCE}&#39;"></head><script nonce="${NONCE}"></script>`,
  });
  expect(body).not.toContain(NONCE);
});

it.each([true, false])(
  "warns once in development about a policy that a page's data lacks (data has it: %s)",
  async (hasDataPolicy) => {
    const asked: Array<string> = [];
    const server = createServer((request, response) => {
      const { url = "", headers } = request;
      const isPage = headers["sec-fetch-dest"] === "document";
      asked.push(`${isPage ? "page" : "data"} ${url}`);
      response.setHeader("content-type", isPage ? "text/html" : "text/plain");
      if (isPage || hasDataPolicy)
        response.setHeader(
          "content-security-policy",
          `script-src 'nonce-${asked.length}'`,
        );
      response.end("<h1>Post</h1>");
    });
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", resolve);
    });
    const { port } = server.address() as AddressInfo;
    const network = fetch;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      running.app = launch(Counter, {
        url: `http://127.0.0.1:${port}/posts/1`,
      });
      vi.stubGlobal("__nativium_dev", {});
      serverData({
        match: ({ pathname }) => pathname.endsWith(".data"),
        page: () => "/posts/:id",
        pages: () => [],
        pageData: ({ pathname }) => `${pathname}.data`,
        refresh: () => {},
      });
      await fetch("/posts/1.data");
      await vi.waitFor(() => {
        expect(asked).toEqual(["data /posts/1.data", "page /posts/1"]);
      }, 5000);
      await new Promise((resolve) => setTimeout(resolve, 100));
      const warnings = warn.mock.calls.map(([message]) => String(message));
      expect(warnings).toEqual(
        hasDataPolicy
          ? []
          : [expect.stringContaining("Send the header with every answer")],
      );
    } finally {
      vi.unstubAllGlobals();
      Object.assign(globalThis, { fetch: network });
      warn.mockRestore();
      server.closeAllConnections();
      server.close();
    }
  },
);
