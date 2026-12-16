import { chromium } from "playwright-core";
import { phone, PHONE_ARGS, PHONE_META } from "#phone";
import type { Area, ChromiumSide } from "./shared.ts";
import { AREAS, cachedChromium, settle, storeChromium } from "./shared.ts";

const ORIGIN = "https://app.test/";

export type AreaProbe<P, R> = {
  plan: () => P;
  chromium: (plan: P) => R | Promise<R>;
  helpers?: Array<(...args: never) => unknown>;
  side: (plan: P, result: R) => ChromiumSide;
};

export type AnyProbe = (
  evaluate: (source: string) => Promise<unknown>,
) => Promise<ChromiumSide>;

export function areaProbe<P, R>(probe: AreaProbe<P, R>): AnyProbe {
  return async (evaluate) => {
    const plan = probe.plan();
    const helpers = (probe.helpers ?? []).map(String).join("\n");
    const result = (await evaluate(
      `(() => {\n${helpers}\nreturn (${probe.chromium.toString()})(${JSON.stringify(plan)});\n})()`,
    )) as R;
    return probe.side(plan, result);
  };
}

export async function chromiumSides(
  probes: Partial<Record<Area, AnyProbe>>,
): Promise<Partial<Record<Area, ChromiumSide>>> {
  const sides: Partial<Record<Area, ChromiumSide>> = {};
  const missing: Array<Area> = [];
  for (const area of AREAS) {
    if (probes[area] == null) continue;
    const cached = cachedChromium(area);
    if (cached == null) missing.push(area);
    else sides[area] = settle(area, cached);
  }
  if (missing.length > 0) {
    const browser = await chromium.launch({ args: PHONE_ARGS });
    try {
      for (const area of missing) {
        const page = await browser.newPage(phone());
        await page.route(`${ORIGIN}**`, async (route) =>
          route.fulfill({
            body: `<!doctype html><html><head>${PHONE_META}</head><body></body></html>`,
            contentType: "text/html; charset=utf-8",
          }),
        );
        await page.goto(ORIGIN);
        const probe = probes[area];
        if (probe == null) continue;
        const side = await probe(async (source) => page.evaluate(source));
        storeChromium(area, side);
        sides[area] = settle(area, side);
        await page.close();
      }
    } finally {
      await browser.close();
    }
  }
  return sides;
}
