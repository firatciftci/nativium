import { render } from "@nativium/svelte/headless";
import { afterAll, describe, expect, it } from "vitest";
import { isolatedFixture, ORACLE_TIMEOUT, startOracle } from "./harness.ts";

const FIXTURE = "CssImport";

const oracle = await startOracle();
const { page } = oracle;

afterAll(async () => {
  await oracle.close();
});

type Imported = {
  immediate: string;
  events: Array<string>;
  colors: Array<string>;
  rules: Array<Array<unknown>>;
};

type Recorder = { settled: () => Imported | null };

function start(): Recorder {
  const style = document.createElement("style");
  const events: Array<string> = [];
  style.addEventListener("load", () => {
    events.push("load");
  });
  style.addEventListener("error", () => {
    events.push("error");
  });
  const nested = `@import url("data:text/css,${encodeURIComponent(".g{color:rgb(7,7,7)}")}"); .h{color:rgb(8,8,8)}`;
  style.textContent = [
    [".a{color:rgb(1,2,3)} .b{color:rgb(9,9,9)}", ""],
    [".c{color:rgb(1,2,3)}", " (max-width: 1px)"],
    [".d{color:rgb(1,2,3)}", " supports(display: grid)"],
    [".e{color:rgb(1,2,3)}", " supports(foo: bar)"],
    [".f{color:rgb(1,2,3)}", " layer(base)"],
    [nested, ""],
    ["", ".b{color:rgb(0,128,0)}"],
    ["", ".f{color:rgb(0,0,128)}"],
    [".a{color:rgb(255,0,0)}", ""],
  ]
    .map(([imported = "", rest = ""]) =>
      imported === ""
        ? rest
        : `@import url("data:text/css,${encodeURIComponent(imported)}")${rest};`,
    )
    .join("\n");
  document.head.append(style);
  const colorOf = (name: string): string =>
    getComputedStyle(document.querySelector(`.${name}`)!).color;
  const immediate = colorOf("a");
  return {
    settled: () => {
      if (events.length === 0) return null;
      return {
        immediate,
        events,
        colors: [..."abcdefgh"].map((name) => colorOf(name)),
        rules: [...style.sheet!.cssRules].map((rule) => {
          if (!(rule instanceof CSSImportRule))
            return [rule.constructor.name, rule.cssText];
          return [
            rule.constructor.name,
            rule.cssText,
            rule.href,
            rule.layerName,
            rule.supportsText,
            rule.media.mediaText,
            rule.styleSheet?.href,
            rule.styleSheet?.ownerRule === rule,
            [...(rule.styleSheet?.cssRules ?? [])].map(
              (inner) => inner.cssText,
            ),
          ];
        }),
      };
    },
  };
}

async function chromium(): Promise<Imported | null> {
  await oracle.open(FIXTURE);
  return page.evaluate(`(async () => {
    const recorder = (${start.toString()})();
    for (let frame = 0; frame < 60; frame++) {
      const done = recorder.settled();
      if (done != null) return done;
      await new Promise((resolve) => setTimeout(resolve, 16));
    }
    return null;
  })()`);
}

async function headless(): Promise<Imported | null> {
  const component = await isolatedFixture(FIXTURE);
  const app = render(component, { viewport: oracle.viewport });
  app.settle();
  const recorder = start();
  let done: Imported | null = null;
  for (let frame = 0; done == null && frame < 60; frame++) {
    app.settle();
    await new Promise((resolve) => setTimeout(resolve, 16));
    done = recorder.settled();
  }
  await app.destroy();
  return done;
}

describe("@import", () => {
  it(
    "imports sheets with their conditions and layers as Chromium does",
    async () => {
      const expected = await chromium();
      expect(expected?.colors).toEqual([
        "rgb(1, 2, 3)",
        "rgb(0, 128, 0)",
        "rgb(0, 0, 0)",
        "rgb(1, 2, 3)",
        "rgb(0, 0, 0)",
        "rgb(0, 0, 128)",
        "rgb(7, 7, 7)",
        "rgb(8, 8, 8)",
      ]);
      expect(await headless()).toEqual(expected);
    },
    ORACLE_TIMEOUT,
  );
});
