import { parse } from "parse5";
import type { DeclaredPolicy, Disposition, Policy } from "./csp.ts";
import { internalFetch, parsePolicies } from "./csp.ts";
import { receivedHeaders, redirectTargetOf } from "./fetch.ts";

export function isLocalURL(url: string): boolean {
  return /^about:(?:blank|srcdoc)(?:[?#]|$)/.test(url);
}

export type ServedPage = {
  kind: "page";
  url: URL;
  isRedirected: boolean;
  markup: string;
  policies: Array<Policy>;
  frameOptions: string | null;
};

const MAX_REDIRECTS = 20;
const UNSAFE_PROTOCOLS = new Set([
  "about:",
  "blob:",
  "data:",
  "file:",
  "filesystem:",
  "javascript:",
]);
const HTML_START =
  /^[\t\n\f\r ]*<(?:!--|(?:!doctype html|html|head|script|iframe|h1|div|font|table|[abp]|style|title|body|br)[ >])/iu;
const XML_START = /^[\t\n\f\r ]*<\?xml/u;
const TEXT_CONTROLS = new Set("\t\n\f\r\u{1B}");
const SNIFFED_LENGTH = 1024;
const HEADER_VALUES = /(?:[^",]|"(?:[^"\\]|\\(?:.|$))*(?:"|$))+/gsu;
const MIME_TYPE =
  /^[\t\n\r ]*([\w!#$%&'*+.^`|~-]+\/[\w!#$%&'*+.^`|~-]+)[\t\n\r ]*(?:;|$)/u;
const MARKUP_TYPES = new Set([
  "text/html",
  "application/xhtml+xml",
  "image/svg+xml",
]);
const TEXT_TYPE =
  /^(?:text\/.+|application\/(?:x-)?(?:java|ecma)script|.+[+/]json)$/u;
const DOWNLOADED_TEXT =
  /^text\/(?:xml|xsl|rtf|(?:x-)?csv|(?:x-)?v?calendar|(?:x-)?vcard|comma-separated-values|tab-separated-values|tsv)$/u;

export function essenceOf(header: string): string {
  let essence = "";
  for (const [value] of header.matchAll(HEADER_VALUES)) {
    const found = MIME_TYPE.exec(value)?.[1]?.toLowerCase();
    if (found != null && found !== "*/*") essence = found;
  }
  return essence;
}

function isBinary(text: string): boolean {
  for (const character of text)
    if (character < " " && !TEXT_CONTROLS.has(character)) return true;
  return false;
}

function sniffedType(text: string): string {
  if (HTML_START.test(text)) return "text/html";
  if (XML_START.test(text)) return "text/xml";
  return isBinary(text.slice(0, SNIFFED_LENGTH))
    ? "application/octet-stream"
    : "text/plain";
}

export function markupOf(
  header: string,
  text: string,
  canSniff = true,
): string | null {
  const essence = essenceOf(header);
  const type =
    essence === "" ? (canSniff ? sniffedType(text) : "text/plain") : essence;
  if (MARKUP_TYPES.has(type)) return text;
  if (!TEXT_TYPE.test(type) || DOWNLOADED_TEXT.test(type)) return null;
  const escaped = text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
  return `<!doctype html><meta name="color-scheme" content="light dark"><body><pre style="word-wrap: break-word; white-space: pre-wrap;">\n${escaped}</pre></body>`;
}

const POLICY_HEADERS: Array<[string, Disposition]> = [
  ["content-security-policy", "enforce"],
  ["content-security-policy-report-only", "report"],
];

function policiesOf(headers: Headers): Array<Policy> {
  return POLICY_HEADERS.flatMap(([name, disposition]) =>
    parsePolicies(headers.get(name) ?? "", disposition, false),
  );
}

export function servedPolicies(
  headers: Headers,
  markup = "",
): Array<DeclaredPolicy> {
  const served: Array<DeclaredPolicy> = [];
  for (const [name, disposition] of POLICY_HEADERS) {
    const text = headers.get(name);
    if (text != null) served.push({ text, disposition });
  }
  if (!/content-security-policy/iu.test(markup)) return served;
  const root = parse(markup).childNodes.find((node) => "tagName" in node);
  const head = root?.childNodes.find((node) => node.nodeName === "head");
  const nodes = head != null && "childNodes" in head ? head.childNodes : [];
  for (const node of nodes) {
    if (!("attrs" in node) || node.nodeName !== "meta") continue;
    const values = new Map(node.attrs.map(({ name, value }) => [name, value]));
    const equiv = values.get("http-equiv")?.toLowerCase();
    const text = values.get("content");
    if (equiv === "content-security-policy" && text != null)
      served.push({ text, disposition: "enforce", isMeta: true });
  }
  return served;
}

async function shownMarkup(url: URL, response: Response): Promise<string> {
  const type = response.headers.get("content-type") ?? "";
  const markup = markupOf(
    type,
    await response.text(),
    response.headers.get("x-content-type-options")?.toLowerCase() !== "nosniff",
  );
  if (markup == null)
    console.warn(
      `'${url.href}' isn't shown, because a frame can't show a page of type '${type}'.`,
    );
  return markup ?? "";
}

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

type Answer = {
  kind: "answer";
  url: URL;
  isRedirected: boolean;
  response: Response;
};
type Stopped<Stop> = { kind: "stopped"; at: Stop };

export async function follow<Stop>(
  start: URL,
  form: BodyInit | null,
  stopAt: (
    next: URL,
    body: BodyInit | null,
  ) => Stop | null | Promise<Stop | null>,
  request: Fetcher = internalFetch,
): Promise<Answer | Stopped<Stop>> {
  let url = start;
  let body = form;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const response = await request(url.href, {
      method: body == null ? "GET" : "POST",
      body,
      redirect: "manual",
    });
    const target = redirectTargetOf(response);
    if (target == null)
      return { kind: "answer", url, isRedirected: hop > 0, response };
    const next = new URL(target.location, url);
    if (next.hash === "") next.hash = url.hash;
    if (UNSAFE_PROTOCOLS.has(next.protocol))
      throw new TypeError(`'${url.href}' redirects to an unsafe URL.`, {
        cause: next.protocol,
      });
    if (target.status !== 307 && target.status !== 308) body = null;
    const at = await stopAt(next, body);
    if (at != null) return { kind: "stopped", at };
    url = next;
  }
  throw new TypeError(`'${start.href}' redirects too many times.`);
}

export async function loadPage<Stop>(
  ...given: Parameters<typeof follow<Stop>>
): Promise<ServedPage | Stopped<Stop>> {
  const answer = await follow(...given);
  if (answer.kind === "stopped") return answer;
  const { url, isRedirected, response } = answer;
  const headers = new Headers(receivedHeaders(response) ?? response.headers);
  return {
    kind: "page",
    url,
    isRedirected,
    markup: await shownMarkup(url, response),
    policies: policiesOf(headers),
    frameOptions: headers.get("x-frame-options"),
  };
}
