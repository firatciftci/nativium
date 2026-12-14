import { codeToHtml, createHighlighter } from "shiki";
import type { Route } from "#probe";

const route: Route = async (root, probe) => {
  const html = await codeToHtml("const answer = 42;", {
    lang: "javascript",
    theme: "github-light",
  });
  probe.observe("html", html);
  root.innerHTML = html;
  probe.equal(
    "pre",
    root.querySelector("pre")?.className,
    "shiki github-light",
  );
  const keyword = [...root.querySelectorAll("span span")].find(
    (span) => span.textContent === "const",
  );
  probe.equal("keyword color", keyword?.getAttribute("style"), "color:#D73A49");
  const highlighter = await createHighlighter({
    themes: ["nord"],
    langs: ["rust"],
  });
  const tokens = highlighter.codeToTokensBase("fn main() {}", {
    lang: "rust",
    theme: "nord",
  });
  probe.observe(
    "rust tokens",
    tokens[0]?.map((token) => [token.content, token.color]),
  );
  probe.ok("rust tokens", (tokens[0]?.length ?? 0) > 3);
  highlighter.dispose();
};

export default route;
