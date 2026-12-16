import { chromium } from "playwright-core";
import { afterAll, describe, expect, inject, it } from "vitest";
import { URL, URLSearchParams } from "#web/url/url";
import { urlCases } from "./fixtures/url-cases.ts";
import { urlProbes } from "./fixtures/url-probes.ts";

const { context: PHONE, args: PHONE_ARGS } = inject("phone");

const server = await chromium.launchServer({ args: PHONE_ARGS });
const browser = await chromium.connect(server.wsEndpoint());
const page = await browser.newPage(PHONE);

afterAll(async () => {
  await server.close();
});

function parseAll(
  Url: new (input: string, base?: string) => { href: string },
  cases: Array<[string, string?]>,
): Array<string> {
  return cases.map(([input, base]) => {
    try {
      return new Url(input, base).href;
    } catch {
      return "FAIL";
    }
  });
}

describe("the URL classes match Chromium", () => {
  it("parses", async () => {
    const expected: unknown = await page.evaluate(
      `(${parseAll.toString()})(URL, ${JSON.stringify(urlCases)})`,
    );
    expect(parseAll(URL, urlCases)).toEqual(expected);
  });

  for (const [name, probe] of Object.entries(urlProbes)) {
    it(name, async () => {
      const expected: unknown = await page.evaluate(
        `({ ${probe.toString()} })[${JSON.stringify(name)}]({ URL, URLSearchParams })`,
      );
      expect(probe({ URL, URLSearchParams })).toEqual(expected);
    });
  }
});
