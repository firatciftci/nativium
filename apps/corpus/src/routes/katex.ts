import katex from "katex";
import type { Route } from "#probe";
import "katex/dist/katex.min.css";

const route: Route = async (root, probe) => {
  const formula = String.raw`c = \pm\sqrt{a^2 + b^2} \quad \frac{1}{2}`;
  const markup = katex.renderToString(formula, { throwOnError: false });
  probe.observe("markup", markup);
  katex.render(formula, root, { displayMode: true });
  probe.equal("display", root.querySelector(".katex-display") != null, true);
  probe.equal(
    "mathml",
    root.querySelector("math annotation")?.textContent,
    formula,
  );
  probe.ok("html tree", root.querySelectorAll(".katex-html .mord").length > 5);
  probe.equal("sqrt", root.querySelector(".sqrt") != null, true);
  await document.fonts.ready;
  await probe.waitFor("KaTeX_Main loaded", () =>
    document.fonts.check("16px KaTeX_Main"),
  );
  await document.fonts.ready;
  probe.observe(
    "loaded faces",
    [...document.fonts]
      .filter((face) => face.status !== "unloaded")
      .map(
        (face) => `${face.family} ${face.weight} ${face.style} ${face.status}`,
      )
      .toSorted((a, b) => a.localeCompare(b)),
  );
  const fraction = root.querySelector<HTMLElement>(".mfrac");
  probe.ok(
    "fraction has height",
    (fraction?.getBoundingClientRect().height ?? 0) > 10,
  );
  try {
    katex.renderToString(String.raw`\frac{1}`, { throwOnError: true });
    probe.ok("parse error thrown", false);
  } catch (error) {
    probe.equal("parse error", error instanceof katex.ParseError, true);
  }
};

export default route;
