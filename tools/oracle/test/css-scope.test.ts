import { render } from "@nativium/svelte/headless";
import { afterAll, describe, expect, it } from "vitest";
import { isolatedFixture, ORACLE_TIMEOUT, startOracle } from "./harness.ts";

const FIXTURE = "CssScope";

const oracle = await startOracle();
const { page } = oracle;

afterAll(async () => {
  await oracle.close();
});

type Scoped = {
  colors: Record<string, string>;
  rules: Array<Array<string | null>>;
};

const CSS = `
@scope (.a) { p { color: rgb(1,0,0) } .a { color: rgb(2,0,0) } }
@scope (.r) { :scope { color: rgb(3,0,0) } }
.r { color: rgb(30,0,0) }
@scope (.l) to (.stop) { span { color: rgb(5,0,0) } }
@scope (.near) { q { color: rgb(6,0,0) } }
@scope (.far) { q { color: rgb(7,0,0) } }
@scope (.o2) { em { color: rgb(8,0,0) } }
@scope (.o1) { em.x { color: rgb(9,0,0) } }
@scope (.n1) { @scope (.n2) { b { color: rgb(10,0,0) } } }
@scope (.t) to (:scope > .u) { i { color: rgb(11,0,0) } }
@scope (.s) { :scope { color: rgb(12,0,0) } }
.s.s { color: rgb(13,0,0) }
@scope (.sp) { s { color: rgb(14,0,0) } }
.sp s { color: rgb(15,0,0) }
@scope (.amp) { & > u { color: rgb(16,0,0) } }
@scope (.cmp) { > u { color: rgb(17,0,0) } }
@scope (.w) { & { color: rgb(18,0,0) } }
.w { color: rgb(19,0,0) }
@scope (.m1, .m2) { v { color: rgb(20,0,0) } }
@scope (.ex) { :scope ~ y { color: rgb(21,0,0) } }
@scope (.ns) { .in { color: rgb(22,0,0); & .deep { color: rgb(23,0,0) } } }
@scope (.bad) to (bogus!!) { w { color: rgb(24,0,0) } }
@scope (.ri) { r.imp { color: rgb(25,0,0) !important } }
r.imp { color: rgb(26,0,0) !important }
@scope (.md) { @media (min-width: 1px) { kbd { color: rgb(27,0,0) } } }
`;

const MARKUP = `
<p id="out">out</p><div class="a" id="a"><p id="in">in</p></div>
<div class="r" id="r">r</div>
<div class="l"><span id="l1">l1</span><div class="stop" id="stop"><span id="l2">l2</span></div></div>
<div class="far"><div class="near"><q id="q">q</q></div></div>
<div class="o1"><div class="o2"><em class="x" id="em">em</em></div></div>
<div class="n2"><div class="n1"><b id="b1">b1</b></div></div><div class="n1"><div class="n2"><b id="b2">b2</b></div></div>
<div class="t"><div class="u"><i id="i1">i1</i></div><div><div class="u"><i id="i2">i2</i></div></div></div>
<div class="s" id="s">s</div>
<div class="sp"><s id="sp">s</s></div>
<div class="amp"><u id="amp1">u</u><div><u id="amp2">u</u></div></div>
<div class="cmp"><u id="cmp1">u</u><div><u id="cmp2">u</u></div></div>
<div class="w" id="w">w</div>
<div class="m1"><div class="m2"><v id="v">v</v></div></div>
<div class="ex"></div><y id="y">y</y>
<div class="ns"><div class="in" id="nsin"><p class="deep" id="deep">d</p></div></div>
<div class="bad"><w id="bad">w</w></div>
<div class="ri"><r class="imp" id="ri">r</r></div>
<div class="md"><kbd id="md">k</kbd></div>
<div id="owner"><style>@scope { em { color: rgb(28,0,0) } :scope { color: rgb(29,0,0) } }</style><em id="h1">h</em></div><em id="h2">h2</em>
`;

function start(css: string, markup: string): Scoped {
  const style = document.createElement("style");
  style.textContent = css;
  document.head.append(style);
  document.querySelector("#scope-host")!.innerHTML = markup;
  const colors: Record<string, string> = {};
  for (const element of document.querySelectorAll("#scope-host [id]"))
    colors[element.id] = getComputedStyle(element).color;
  const rules = [...style.sheet!.cssRules].slice(0, 4).map((rule) => {
    const scope = rule as CSSRule & {
      start?: string | null;
      end?: string | null;
    };
    return [scope.start ?? null, scope.end ?? null];
  });
  return { colors, rules };
}

async function chromium(): Promise<Scoped> {
  await oracle.open(FIXTURE);
  return page.evaluate(
    `(${start.toString()})(${JSON.stringify(CSS)}, ${JSON.stringify(MARKUP)})`,
  );
}

async function headless(): Promise<Scoped> {
  const component = await isolatedFixture(FIXTURE);
  const app = render(component, { viewport: oracle.viewport });
  app.settle();
  const result = start(CSS, MARKUP);
  await app.destroy();
  return result;
}

describe("@scope", () => {
  it(
    "scopes rules to the same elements, with the same proximity, as Chromium",
    async () => {
      const expected = await chromium();
      expect(expected.rules).toEqual([
        [".a", null],
        [".r", null],
        [null, null],
        [".l", ".stop"],
      ]);
      expect(expected.colors).toMatchObject({
        in: "rgb(1, 0, 0)",
        a: "rgb(0, 0, 0)",
        q: "rgb(6, 0, 0)",
        em: "rgb(9, 0, 0)",
        b1: "rgb(0, 0, 0)",
        b2: "rgb(10, 0, 0)",
        h1: "rgb(28, 0, 0)",
        h2: "rgb(0, 0, 0)",
      });
      expect(await headless()).toEqual(expected);
    },
    ORACLE_TIMEOUT,
  );
});
