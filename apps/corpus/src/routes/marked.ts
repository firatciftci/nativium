import { marked } from "marked";
import type { Route } from "#probe";

const SOURCE = `# Title

Some *emphasis*, **strong**, and \`code\`.

- one
- two
  - nested

| a | b |
|---|:-:|
| 1 | 2 |

\`\`\`js
const x = 1;
\`\`\`

> quote with [a link](https://example.com "title")
`;

const route: Route = async (root, probe) => {
  const html = await marked.parse(SOURCE, { gfm: true });
  probe.observe("html", html);
  root.innerHTML = html;
  probe.equal("heading", root.querySelector("h1")?.textContent, "Title");
  probe.equal("list items", root.querySelectorAll("li").length, 3);
  probe.equal(
    "table cell align",
    root.querySelector("th:nth-child(2)")?.getAttribute("align"),
    "center",
  );
  probe.equal(
    "code class",
    root.querySelector("pre code")?.className,
    "language-js",
  );
  probe.equal(
    "link title",
    root.querySelector("blockquote a")?.getAttribute("title"),
    "title",
  );
  const tokens = marked.lexer("## Two\n\ntext");
  probe.equal(
    "lexer",
    tokens.map((token) => token.type),
    ["heading", "space", "paragraph"],
  );
  marked.use({ renderer: { strong: ({ text }) => `<mark>${text}</mark>` } });
  probe.equal("extension", marked.parseInline("**hi**"), "<mark>hi</mark>");
};

export default route;
