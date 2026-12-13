export type Attributes = Record<string, string>;
export type Template = {
  html: Attributes;
  body: Attributes;
  target: { tag: string; attributes: Attributes } | null;
};

const TAG = /<(\/?)([a-z][\w-]*)((?:[\s/][^>]*)?)>/gi;
const ATTRIBUTE =
  /([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const VOID = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);

function attributesOf(source: string): Attributes {
  const found: Attributes = {};
  for (const [, name = "", double, single, bare] of source.matchAll(
    ATTRIBUTE,
  )) {
    const value = double ?? single ?? bare ?? "";
    if (!value.includes("%sveltekit.")) found[name.toLowerCase()] = value;
  }
  return found;
}

export function templateOf(source: string): Template {
  const placeholder = source.indexOf("%sveltekit.body%");
  const template: Template = { html: {}, body: {}, target: null };
  const open: Array<{ tag: string; attributes: Attributes }> = [];
  for (const match of source.matchAll(TAG)) {
    const [, closing, name = "", rest = ""] = match;
    const tag = name.toLowerCase();
    if (closing !== "") {
      const index = open.findLastIndex((item) => item.tag === tag);
      if (index !== -1 && match.index < placeholder) open.splice(index);
      continue;
    }
    const attributes = attributesOf(rest.replace(/\/$/, ""));
    if (tag === "html" || tag === "body") template[tag] = attributes;
    if (match.index < placeholder && !VOID.has(tag) && !rest.endsWith("/"))
      open.push({ tag, attributes });
  }
  const target = open.at(-1);
  if (target != null && target.tag !== "body" && target.tag !== "html")
    template.target = target;
  return template;
}
