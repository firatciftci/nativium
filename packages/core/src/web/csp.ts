import type { EventInit } from "./events.ts";
import type { Request as EngineRequest } from "./fetch.ts";
import { Event, missingArguments, trust } from "./events.ts";
import { idl } from "./idl.ts";
import { cspViolationBody, queueReport, reportingHooks } from "./reporting.ts";
import { digest } from "./subtle-backend.ts";
import { ASCII_WHITESPACE, trimmed } from "./trim.ts";

export type Disposition = "enforce" | "report";
export type DeclaredPolicy = {
  text: string;
  disposition: Disposition;
  isMeta?: boolean;
};

type Directive = { name: string; text: string; sources: Array<string> };

export type Policy = {
  text: string;
  disposition: Disposition;
  isMeta: boolean;
  directives: Map<string, Directive>;
};

export type Location = { file: string; line: number; column: number };

export type PolicyList = {
  policies: Array<Policy>;
  url: () => string;
  self: () => string;
  referrer: () => string;
  deliver: (event: Event, target: object | null) => void;
};

type Kind =
  | "connect"
  | "eval"
  | "font"
  | "form"
  | "frame"
  | "base"
  | "handler"
  | "image"
  | "inline"
  | "media"
  | "navigation"
  | "script"
  | "style"
  | "inline-style"
  | "style-attribute"
  | "worker"
  | "manifest"
  | "object";

type Violation = {
  list: PolicyList;
  policy: Policy;
  effective: string;
  directive: Directive | null;
  blocked: string;
  sample: string;
  target: object | null;
  location: Location | null;
};

const FETCH_DIRECTIVES = new Set([
  "child-src",
  "connect-src",
  "default-src",
  "font-src",
  "frame-src",
  "img-src",
  "manifest-src",
  "media-src",
  "object-src",
  "script-src",
  "script-src-elem",
  "script-src-attr",
  "style-src",
  "style-src-elem",
  "style-src-attr",
  "worker-src",
]);
const META_IGNORED = new Set(["frame-ancestors", "report-uri", "sandbox"]);
const FALLBACKS: Record<string, Array<string>> = {
  "script-src": ["script-src", "default-src"],
  "script-src-elem": ["script-src-elem", "script-src", "default-src"],
  "script-src-attr": ["script-src-attr", "script-src", "default-src"],
  "style-src": ["style-src", "default-src"],
  "style-src-elem": ["style-src-elem", "style-src", "default-src"],
  "style-src-attr": ["style-src-attr", "style-src", "default-src"],
  "worker-src": ["worker-src", "child-src", "script-src", "default-src"],
  "frame-src": ["frame-src", "child-src", "default-src"],
  "child-src": ["child-src", "default-src"],
  "base-uri": ["base-uri"],
  "form-action": ["form-action"],
};
const NOUNS: Partial<Record<Kind, string>> = {
  connect: "Connecting to '",
  font: "Loading the font '",
  image: "Loading the image '",
  manifest: "Loading the manifest '",
  media: "Loading media from  '",
  object: "Loading plugin data from '",
  script: "Loading the script '",
  style: "Loading the stylesheet '",
  worker: "Creating a worker from '",
};
const INLINE_NOUNS: Partial<Record<Kind, string>> = {
  handler: "Executing inline event handler",
  inline: "Executing inline script",
  "inline-style": "Applying inline style",
  navigation: "Running the JavaScript URL",
  "style-attribute": "Applying inline style",
};
const KEYWORD =
  /^'(?:self|none|unsafe-inline|unsafe-eval|wasm-unsafe-eval|unsafe-hashes|strict-dynamic|report-sample|unsafe-allow-redirects|inline-speculation-rules|trusted-types-eval|unsafe-webtransport-hashes)'$/iu;
const NONCE = /^'nonce-[\w+/-]+=*'$/iu;
const HASH = /^'(sha256|sha384|sha512)-([\w+/-]+=*)'$/iu;
const SCHEME = /^[a-z][\d+.a-z-]*:$/iu;
const HOST =
  /^(?:([a-z][\d+.a-z-]*):\/\/)?(\*|(?:\*\.)?[\da-z-]+(?:\.[\da-z-]+)*\.?)(?::(\d+|\*))?(\/[^\s,;]*)?$/iu;
const DEFAULT_PORTS: Record<string, string> = {
  "http:": "80",
  "https:": "443",
  "ws:": "80",
  "wss:": "443",
};
const NETWORK = new Set(["http:", "https:", "ws:", "wss:"]);
const RUNTIME_FRAME =
  /\/packages\/(?:core|svelte|sveltekit)\/|\/@nativium\/|\/node_modules\/|^node:|\/__nativium\//u;

export const policyState: {
  current: () => PolicyList | null;
  of: (global: object | null) => PolicyList | null;
  response: Array<DeclaredPolicy>;
  entryNonce: () => string;
} = {
  current: () => null,
  of: () => policyState.current(),
  response: [],
  entryNonce: () => "",
};

reportingHooks.owner = () => policyState.current();

const exemption = { depth: 0 };

export function exempt<T>(run: () => T): T {
  exemption.depth += 1;
  try {
    return run();
  } finally {
    exemption.depth -= 1;
  }
}

export async function internalFetch(
  input: string | URL | Request | EngineRequest,
  init?: RequestInit,
): Promise<Response> {
  return exempt(async () => fetch(input as string | URL | Request, init));
}

export function isConnectExempt(): boolean {
  return exemption.depth > 0;
}

function log(level: "error" | "info", message: string): void {
  const method: unknown = Reflect.get(console, level);
  if (typeof method === "function") Reflect.apply(method, console, [message]);
}

function isValidSource(name: string, source: string): boolean {
  if (name === "trusted-types" || name === "require-trusted-types-for")
    return true;
  return (
    source === "*" ||
    KEYWORD.test(source) ||
    NONCE.test(source) ||
    HASH.test(source) ||
    SCHEME.test(source) ||
    HOST.test(source)
  );
}

function parseDirective(
  token: string,
  directives: Map<string, Directive>,
  isMeta: boolean,
): void {
  const text = trimmed(token, ASCII_WHITESPACE);
  if (text === "") return;
  const [rawName = "", ...values] = text.split(/[\t\n\f\r ]+/u);
  const name = rawName.toLowerCase();
  if (directives.has(name)) {
    log(
      "error",
      `Ignoring duplicate Content-Security-Policy directive '${name}'.\n`,
    );
    return;
  }
  if (isMeta && META_IGNORED.has(name)) {
    log(
      "error",
      name === "report-uri"
        ? `The report-uri directive '${text}' is not supported in a <meta> element. The directive has been ignored.`
        : `The Content Security Policy directive '${name}' is ignored when delivered via a <meta> element.`,
    );
    return;
  }
  const sources: Array<string> = [];
  for (const value of values)
    if (!FETCH_DIRECTIVES.has(name) || isValidSource(name, value))
      sources.push(value);
    else
      log(
        "error",
        `The source list for the Content Security Policy directive '${name}' contains an invalid source: '${value}'. It will be ignored.`,
      );
  directives.set(name, { name, text, sources });
}

export function parsePolicies(
  text: string,
  disposition: Disposition,
  isMeta: boolean,
): Array<Policy> {
  const policies: Array<Policy> = [];
  const parts = isMeta ? [text] : text.split(",");
  for (const part of parts) {
    const directives = new Map<string, Directive>();
    for (const token of part.split(";"))
      parseDirective(token, directives, isMeta);
    if (directives.size === 0) continue;
    policies.push({ text: part.trim(), disposition, isMeta, directives });
  }
  return policies;
}

export function declaredPolicies(
  declared: Array<DeclaredPolicy>,
): Array<Policy> {
  const policies: Array<Policy> = [];
  for (const { text, disposition, isMeta } of declared)
    policies.push(...parsePolicies(text, disposition, isMeta === true));
  return policies;
}

export function serializedPolicies(
  list: PolicyList | null,
): Array<DeclaredPolicy> {
  return (list?.policies ?? []).map(({ text, disposition, isMeta }) => ({
    text,
    disposition,
    isMeta,
  }));
}

function parseURL(value: string, base?: string): URL | null {
  try {
    return new URL(value, base);
  } catch {
    return null;
  }
}

function portOf(url: URL): string {
  return url.port === "" ? (DEFAULT_PORTS[url.protocol] ?? "") : url.port;
}

function isSchemeMatch(expected: string, actual: string): boolean {
  if (expected === actual) return true;
  if (expected === "http:") return actual === "https:";
  if (expected === "ws:") return ["wss:", "http:", "https:"].includes(actual);
  return expected === "wss:" && actual === "https:";
}

function isHostMatch(pattern: string, host: string): boolean {
  if (pattern === "*") return true;
  const expected = pattern.toLowerCase().replace(/\.$/u, "");
  if (expected.startsWith("*."))
    return host.endsWith(expected.slice(1)) && host !== expected.slice(2);
  return host === expected;
}

function isPortMatch(port: string | undefined, url: URL): boolean {
  if (port === "*") return true;
  const actual = portOf(url);
  if (port == null) return url.port === "";
  if (port === actual) return true;
  return (
    port === "80" &&
    actual === "443" &&
    (url.protocol === "https:" || url.protocol === "wss:")
  );
}

function isPathMatch(path: string | undefined, url: URL): boolean {
  if (path == null || path === "" || path === "/") return true;
  let expected: string;
  let actual: string;
  try {
    expected = decodeURIComponent(path);
    actual = decodeURIComponent(url.pathname);
  } catch {
    return false;
  }
  return expected.endsWith("/")
    ? actual.startsWith(expected)
    : actual === expected;
}

function isSelfMatch(url: URL, self: URL | null): boolean {
  if (
    self == null ||
    !NETWORK.has(self.protocol) ||
    url.hostname !== self.hostname
  )
    return false;
  const isSameScheme = url.protocol === self.protocol;
  const isUpgrade =
    (self.protocol === "http:" &&
      ["https:", "ws:", "wss:"].includes(url.protocol)) ||
    (self.protocol === "https:" && url.protocol === "wss:");
  if (!isSameScheme && !isUpgrade) return false;
  const port = portOf(url);
  const selfPort = portOf(self);
  return (
    port === selfPort ||
    (url.port === "" && self.port === "") ||
    (selfPort === "80" && port === "443")
  );
}

function isSourceMatch(
  source: string,
  url: URL,
  self: URL | null,
  isRedirected: boolean,
): boolean {
  const lower = source.toLowerCase();
  if (lower === "'self'") return isSelfMatch(url, self);
  if (lower === "*")
    return NETWORK.has(url.protocol) || url.protocol === self?.protocol;
  if (SCHEME.test(source)) return isSchemeMatch(lower, url.protocol);
  if (source.startsWith("'")) return false;
  const match = HOST.exec(source);
  if (match == null || !NETWORK.has(url.protocol)) return false;
  const [, scheme, host = "", port, path] = match;
  if (scheme != null) {
    if (!isSchemeMatch(`${scheme.toLowerCase()}:`, url.protocol)) return false;
  } else if (
    self != null &&
    !isSchemeMatch(self.protocol, url.protocol) &&
    !(NETWORK.has(self.protocol) && NETWORK.has(url.protocol))
  )
    return false;
  return (
    isHostMatch(host, url.hostname) &&
    isPortMatch(port, url) &&
    (isRedirected || isPathMatch(path, url))
  );
}

function hasKeyword(directive: Directive, keyword: string): boolean {
  for (const source of directive.sources)
    if (source.toLowerCase() === keyword) return true;
  return false;
}

function hasNonceOrHash(directive: Directive): boolean {
  for (const source of directive.sources)
    if (NONCE.test(source) || HASH.test(source)) return true;
  return false;
}

function isURLAllowed(
  directive: Directive,
  url: URL,
  self: URL | null,
  isRedirected = false,
): boolean {
  for (const source of directive.sources)
    if (isSourceMatch(source, url, self, isRedirected)) return true;
  return false;
}

function hasAllowedNonce(directive: Directive, nonce: string): boolean {
  if (nonce === "") return false;
  for (const source of directive.sources)
    if (NONCE.test(source) && source.slice(7, -1) === nonce) return true;
  return false;
}

export function scriptNonce({ policies }: PolicyList): string {
  for (const policy of policies) {
    const directive = effectiveDirective(policy, "script-src-elem");
    const source = directive?.sources.find((each) => NONCE.test(each));
    if (source != null) return source.slice(7, -1);
  }
  return "";
}

export function normalizedBase64(value: string): string {
  const plain = value.replaceAll("-", "+").replaceAll("_", "/");
  return plain.replace(/=+$/u, "");
}

export function digestOf(
  algorithm: string,
  source: string | ArrayBuffer,
): string {
  const bytes = digest(`SHA-${algorithm.slice(3)}`, source) ?? [];
  let binary = "";
  for (const byte of bytes) binary += String.fromCodePoint(byte);
  return btoa(binary);
}

function hasAllowedHash(directive: Directive, source: string): boolean {
  const digests = new Map<string, string>();
  for (const entry of directive.sources) {
    const match = HASH.exec(entry);
    if (match == null) continue;
    const algorithm = (match[1] ?? "").toLowerCase();
    const digest = digests.get(algorithm) ?? digestOf(algorithm, source);
    digests.set(algorithm, digest);
    if (normalizedBase64(digest) === normalizedBase64(match[2] ?? ""))
      return true;
  }
  return false;
}

export function sha256(source: string): string {
  return digestOf("sha256", source);
}

function effectiveDirective(policy: Policy, name: string): Directive | null {
  const candidates = FALLBACKS[name] ?? [name, "default-src"];
  for (const candidate of candidates) {
    const directive = policy.directives.get(candidate);
    if (directive != null) return directive;
  }
  return null;
}

function isFrameable(frameOptions: string): boolean {
  const options = new Set(
    frameOptions
      .split(",")
      .map((option) => trimmed(option, ASCII_WHITESPACE).toLowerCase()),
  );
  if (options.size > 1)
    return ["deny", "allowall", "sameorigin"].every(
      (option) => !options.has(option),
    );
  return !options.has("deny");
}

export function framingRefusal(
  policies: Array<Policy>,
  frameOptions: string | null,
  page: URL,
  isRedirected: boolean,
  origin: string,
): string | null {
  const ancestor = parseURL(origin);
  const directives: Array<Directive> = [];
  for (const { disposition, directives: declared } of policies) {
    const directive = declared.get("frame-ancestors");
    if (directive != null && disposition === "enforce")
      directives.push(directive);
  }
  for (const directive of directives)
    if (
      ancestor == null ||
      !isURLAllowed(directive, ancestor, page, isRedirected)
    )
      return `Framing '${page.href}' violates the following Content Security Policy directive: "${directive.text}". The request has been blocked.`;
  return frameOptions == null ||
    directives.length > 0 ||
    isFrameable(frameOptions)
    ? null
    : `Refused to display '${page.href}' in a frame because it set 'X-Frame-Options' to '${frameOptions}'.`;
}

export function sandboxFlags(policies: Array<Policy>): Array<string> {
  const flags: Array<string> = [];
  for (const { disposition, directives } of policies) {
    const directive = directives.get("sandbox");
    if (directive != null && disposition === "enforce")
      flags.push(directive.sources.join(" "));
  }
  return flags;
}

export function startingPolicies(
  containing: Array<Policy>,
  inherited: Array<Policy>,
): Array<string> {
  const [own, given] = [containing, inherited].map((policies) =>
    policies.filter(({ disposition }) => disposition === "enforce"),
  ) as [Array<Policy>, Array<Policy>];
  const hasText = (policies: Array<Policy>, { text }: Policy): boolean =>
    policies.some((policy) => policy.text === text);
  const out: Array<string> = [];
  for (const policy of own) {
    const framing = effectiveDirective(policy, "frame-src");
    if (hasText(given, policy)) out.push(policy.text);
    else if (framing != null)
      out.push(["frame-src", ...framing.sources].join(" "));
  }
  for (const policy of given)
    if (!hasText(own, policy))
      out.push(
        effectiveDirective(policy, "frame-src") == null
          ? policy.text
          : `frame-src * data: blob:; ${policy.text}`,
      );
  return out;
}

export function loadPolicy(list: PolicyList, names: Array<string>): string {
  const lines = [list.self()];
  for (const policy of list.policies)
    for (const name of names) {
      const directive = effectiveDirective(policy, name);
      if (directive != null)
        lines.push(
          [
            policy.disposition === "enforce" ? "E" : "R",
            name,
            ...directive.sources,
          ].join(" "),
        );
    }
  return lines.join("\n");
}

function currentStack(): string {
  const limit: unknown = Reflect.get(Error, "stackTraceLimit");
  Reflect.set(Error, "stackTraceLimit", 200);
  try {
    const { stack } = new Error("location") as { stack?: unknown };
    return typeof stack === "string" ? stack : "";
  } catch {
    return "";
  } finally {
    Reflect.set(Error, "stackTraceLimit", limit);
  }
}

export function sourceLocation(): Location | null {
  for (const line of currentStack().split("\n").slice(1)) {
    const match = /([^\s(),]+):(\d+):(\d+)\)?$/u.exec(line.trim());
    if (match == null) continue;
    const [, file = "", lineNumber = "0", column = "0"] = match;
    if (RUNTIME_FRAME.test(file)) continue;
    return {
      file: file.startsWith("<") ? "" : file,
      line: Number(lineNumber),
      column: Number(column),
    };
  }
  return null;
}

function strippedURL(url: URL, list: PolicyList, isOriginOnly = false): string {
  if (!NETWORK.has(url.protocol))
    return isOriginOnly && url.protocol !== "blob:"
      ? ""
      : url.protocol.slice(0, -1);
  const self = parseURL(list.self());
  if (isOriginOnly && self?.origin !== url.origin) return url.origin;
  const copy = new URL(url.href);
  copy.hash = "";
  copy.username = "";
  copy.password = "";
  return copy.href;
}

function samplePrefix(directive: Directive | null, source: string): string {
  return directive != null && hasKeyword(directive, "'report-sample'")
    ? source.slice(0, 40)
    : "";
}

function fallbackNote(effective: string, directive: Directive): string {
  if (directive.name === effective) return "";
  return ` Note that '${effective}' was not explicitly set, so '${directive.name}' is used as a fallback.`;
}

function consoleMessage(
  kind: Kind,
  violation: Violation,
  extra: string,
): string {
  const { directive, effective, policy } = violation;
  const text = directive?.text ?? "";
  const isReport = policy.disposition === "report";
  const outcome = isReport
    ? " The policy is report-only, so the violation has been logged but no further action has been taken."
    : " The action has been blocked.";
  const inlineNoun = INLINE_NOUNS[kind];
  if (inlineNoun != null) {
    const hashes =
      kind === "inline" || kind === "inline-style"
        ? `'sha256-${extra}'`
        : "'sha256-...'";
    const note =
      kind === "inline" || kind === "inline-style"
        ? ""
        : " Note that hashes do not apply to event handlers, style attributes and javascript: navigations unless the 'unsafe-hashes' keyword is present.";
    return `${inlineNoun} violates the following Content Security Policy directive '${text}'. Either the 'unsafe-inline' keyword, a hash (${hashes}), or a nonce ('nonce-...') is required to enable inline execution.${note}${outcome}`;
  }
  if (kind === "eval")
    return `Evaluating a string as JavaScript violates the following Content Security Policy directive because 'unsafe-eval' is not an allowed source of script: "${text}".\n${outcome}`;
  const note = directive == null ? "" : fallbackNote(effective, directive);
  if (kind === "frame")
    return isReport
      ? `Framing '${extra}' violates the following report-only Content Security Policy directive: "${text}". The violation has been logged, but no further action has been taken.${note}\n`
      : `Framing '${extra}' violates the following Content Security Policy directive: "${text}". The request has been blocked.${note}\n`;
  if (kind === "form")
    return `Sending form data to '${extra}' violates the following Content Security Policy directive: "${text}". The request has been blocked.\n`;
  if (kind === "base")
    return `Setting the document's base URI to '${extra}' violates the following Content Security Policy directive: "${text}".${outcome}`;
  return `${NOUNS[kind] ?? "Loading '"}${extra}' violates the following Content Security Policy directive: "${text}".${note}${outcome}`;
}

function report(violation: Violation, message: string): void {
  const { list, policy } = violation;
  log(policy.disposition === "report" ? "info" : "error", message);
  const location = violation.location ?? { file: "", line: 0, column: 0 };
  const init = {
    documentURI: list.url(),
    referrer: list.referrer(),
    blockedURI: violation.blocked,
    violatedDirective: violation.effective,
    effectiveDirective: violation.effective,
    originalPolicy: policy.text,
    sourceFile: /^https?:/u.test(location.file)
      ? (location.file.split("#", 1)[0] ?? "")
      : location.file.replace(/:.*$/su, ""),
    sample: violation.sample,
    disposition: policy.disposition,
    statusCode: list.url().startsWith("http") ? 200 : 0,
    lineNumber: location.line,
    columnNumber: location.column,
  };
  const event = new SecurityPolicyViolationEvent("securitypolicyviolation", {
    ...init,
    bubbles: true,
    composed: true,
  });
  trust(event);
  const { target } = violation;
  setTimeout(() => {
    list.deliver(event, target);
  }, 0);
  sendReports(violation, init);
  const hasSource = init.sourceFile !== "";
  queueReport(
    list,
    "csp-violation",
    init.documentURI,
    cspViolationBody({
      sourceFile: hasSource ? init.sourceFile : null,
      lineNumber: hasSource ? init.lineNumber : null,
      columnNumber: hasSource ? init.columnNumber : null,
      documentURL: init.documentURI,
      referrer: init.referrer,
      blockedURL: init.blockedURI,
      effectiveDirective: init.effectiveDirective,
      originalPolicy: init.originalPolicy,
      sample: init.sample,
      disposition: init.disposition,
      statusCode: init.statusCode,
    }),
  );
}

const sentReports = new WeakMap<PolicyList, Set<string>>();

function sendReports(
  violation: Violation,
  init: Record<string, unknown>,
): void {
  const directive = violation.policy.directives.get("report-uri");
  if (directive == null || violation.policy.isMeta) return;
  const body = JSON.stringify({
    "csp-report": {
      "document-uri": init.documentURI,
      referrer: init.referrer,
      "violated-directive": init.violatedDirective,
      "effective-directive": init.effectiveDirective,
      "original-policy": init.originalPolicy,
      disposition: init.disposition,
      "blocked-uri": init.blockedURI,
      "line-number": init.lineNumber,
      "column-number": init.columnNumber,
      ...(init.sourceFile !== "" && { "source-file": init.sourceFile }),
      "status-code": init.statusCode,
      "script-sample": init.sample,
    },
  });
  const sent = sentReports.get(violation.list) ?? new Set<string>();
  sentReports.set(violation.list, sent);
  if (sent.has(body)) return;
  sent.add(body);
  for (const target of directive.sources) {
    const url = parseURL(target, violation.list.url());
    if (url == null) continue;
    void internalFetch(url.href, {
      method: "POST",
      body,
      headers: { "content-type": "application/csp-report" },
      keepalive: true,
      credentials: "same-origin",
    }).catch(() => null);
  }
}

function isEachAllowed(
  list: PolicyList,
  name: string,
  isAllowed: (directive: Directive, policy: Policy) => boolean,
  violate: (policy: Policy, directive: Directive) => void,
): boolean {
  let isBlocked = false;
  for (const policy of list.policies) {
    const directive = effectiveDirective(policy, name);
    if (directive == null || isAllowed(directive, policy)) continue;
    violate(policy, directive);
    if (policy.disposition === "enforce") isBlocked = true;
  }
  return !isBlocked;
}

export type URLCheck = {
  nonce?: string;
  isParserInserted?: boolean;
  target?: object | null;
  location?: Location | null;
  disposition?: Disposition;
  isRedirected?: boolean;
  policies?: Array<Policy>;
  requested?: string;
};

const URL_KINDS: Record<string, Kind> = {
  "connect-src": "connect",
  "font-src": "font",
  "form-action": "form",
  "frame-src": "frame",
  "base-uri": "base",
  "img-src": "image",
  "manifest-src": "manifest",
  "media-src": "media",
  "object-src": "object",
  "script-src-elem": "script",
  "style-src-elem": "style",
  "worker-src": "worker",
};

const NONCE_DIRECTIVES = new Set(["script-src-elem", "style-src-elem"]);
const DYNAMIC_DIRECTIVES = new Set(["script-src-elem", "worker-src"]);
export const PREFETCH = "default-src";

function fetchDirectives({ directives }: Policy): Array<Directive> {
  return [...directives.values()].filter(({ name }) => name.endsWith("-src"));
}

export function isAllowedURL(
  list: PolicyList | null,
  name: string,
  href: string,
  check: URLCheck = {},
): boolean {
  if (list == null) return true;
  const policies = check.policies ?? list.policies;
  if (policies.length === 0) return true;
  const url = parseURL(href);
  if (url == null) return true;
  const self = parseURL(list.self());
  const kind = URL_KINDS[name] ?? "connect";
  return isEachAllowed(
    {
      ...list,
      policies: policies.filter(
        (policy) =>
          check.disposition == null || policy.disposition === check.disposition,
      ),
    },
    name,
    (directive, policy) => {
      if (
        NONCE_DIRECTIVES.has(name) &&
        hasAllowedNonce(directive, check.nonce ?? "")
      )
        return true;
      if (
        DYNAMIC_DIRECTIVES.has(name) &&
        hasKeyword(directive, "'strict-dynamic'")
      )
        return check.isParserInserted !== true;
      const directives =
        name === PREFETCH ? fetchDirectives(policy) : [directive];
      return directives.some((each) =>
        isURLAllowed(each, url, self, check.isRedirected),
      );
    },
    (policy, directive) => {
      const requested = parseURL(check.requested ?? "") ?? url;
      const blocked = strippedURL(requested, list, kind === "frame");
      const violation: Violation = {
        list,
        policy,
        effective: name,
        directive,
        blocked,
        sample: "",
        target: check.target ?? null,
        location:
          check.location === undefined ? sourceLocation() : check.location,
      };
      const isHidden =
        kind === "frame" && (blocked === "" || blocked === url.origin);
      report(
        violation,
        consoleMessage(
          kind,
          violation,
          isHidden ? (parseURL(blocked)?.href ?? "") : requested.href,
        ),
      );
    },
  );
}

export type InlineCheck = {
  element?: object | null;
  nonce?: string;
  isNavigation?: boolean;
  isSpeculationRules?: boolean;
  isParserInserted?: boolean;
};

function isInlineAllowed(
  directive: Directive,
  name: string,
  source: string,
  check: InlineCheck,
): boolean {
  const isAttribute = name.endsWith("-attr") || check.isNavigation === true;
  const isScript = name.startsWith("script");
  if (
    hasKeyword(directive, "'unsafe-inline'") &&
    !hasNonceOrHash(directive) &&
    !(isScript && hasKeyword(directive, "'strict-dynamic'"))
  )
    return true;
  if (
    check.isSpeculationRules === true &&
    hasKeyword(directive, "'inline-speculation-rules'")
  )
    return true;
  if (
    isScript &&
    check.isParserInserted === false &&
    hasKeyword(directive, "'strict-dynamic'")
  )
    return true;
  if (!isAttribute && hasAllowedNonce(directive, check.nonce ?? ""))
    return true;
  if (isAttribute && !hasKeyword(directive, "'unsafe-hashes'")) return false;
  return hasAllowedHash(directive, source);
}

export function isAllowedInline(
  list: PolicyList | null,
  name:
    | "script-src-elem"
    | "script-src-attr"
    | "style-src-elem"
    | "style-src-attr",
  source: string,
  check: InlineCheck = {},
): boolean {
  if (list == null || list.policies.length === 0) return true;
  const location = sourceLocation();
  const kind: Kind =
    check.isNavigation === true
      ? "navigation"
      : {
          "script-src-elem": "inline" as const,
          "script-src-attr": "handler" as const,
          "style-src-elem": "inline-style" as const,
          "style-src-attr": "style-attribute" as const,
        }[name];
  const effective = check.isNavigation === true ? "script-src-elem" : name;
  return isEachAllowed(
    list,
    name,
    (directive) => isInlineAllowed(directive, name, source, check),
    (policy, directive) => {
      const violation: Violation = {
        list,
        policy,
        effective,
        directive,
        blocked: "inline",
        sample: samplePrefix(directive, source),
        target: check.element ?? null,
        location,
      };
      report(
        violation,
        consoleMessage(
          kind,
          violation,
          kind === "inline" || kind === "inline-style" ? sha256(source) : "",
        ),
      );
    },
  );
}

export function isAllowedEval(
  list: PolicyList | null,
  source: string,
): boolean {
  return evalRefusal(list, source) == null;
}

export function evalRefusal(
  list: PolicyList | null,
  source: string,
): string | null {
  if (list == null || list.policies.length === 0) return null;
  const location = sourceLocation();
  let refusal: string | null = null;
  const isAllowed = isEachAllowed(
    list,
    "script-src",
    (directive) => hasKeyword(directive, "'unsafe-eval'"),
    (policy, directive) => {
      const violation: Violation = {
        list,
        policy,
        effective: "script-src",
        directive,
        blocked: "eval",
        sample: samplePrefix(directive, source),
        target: null,
        location,
      };
      if (policy.disposition === "enforce")
        refusal ??= `Evaluating a string as JavaScript violates the following Content Security Policy directive because 'unsafe-eval' is not an allowed source of script: ${directive.text}".\n`;
      report(violation, consoleMessage("eval", violation, ""));
    },
  );
  return isAllowed ? null : refusal;
}

export function trustedTypeRequirements(
  list: PolicyList | null,
): Array<Policy> {
  const found: Array<Policy> = [];
  const policies = list?.policies ?? [];
  for (const policy of policies) {
    const directive = policy.directives.get("require-trusted-types-for");
    if (directive != null && hasKeyword(directive, "'script'"))
      found.push(policy);
  }
  return found;
}

const ANONYMOUS = "(function anonymous";

export function isSinkAllowed(
  list: PolicyList,
  policies: Array<Policy>,
  sink: string,
  value: string,
  type: string,
): boolean {
  const location = sourceLocation();
  let isBlocked = false;
  for (const policy of policies) {
    const violation: Violation = {
      list,
      policy,
      effective: "require-trusted-types-for",
      directive: policy.directives.get("require-trusted-types-for") ?? null,
      blocked: "trusted-types-sink",
      sample: `${sink}|${(sink === "Function" && value.startsWith(ANONYMOUS) ? value.slice(ANONYMOUS.length) : value).slice(0, 40)}`,
      target: null,
      location,
    };
    const outcome =
      policy.disposition === "report"
        ? " The policy is report-only, so the violation has been logged but no further action has been taken."
        : " The action has been blocked.";
    report(violation, `This document requires '${type}' assignment.${outcome}`);
    if (policy.disposition === "enforce") isBlocked = true;
  }
  return !isBlocked;
}

export function isAllowedPolicyName(
  list: PolicyList | null,
  name: string,
  existing: Set<string>,
): boolean {
  if (list == null) return true;
  const location = sourceLocation();
  let isBlocked = false;
  for (const policy of list.policies) {
    const directive = policy.directives.get("trusted-types");
    if (directive == null) continue;
    const names = directive.sources;
    const lower = new Set(names.map((entry) => entry.toLowerCase()));
    const isNamed =
      !lower.has("'none'") && (names.includes("*") || names.includes(name));
    const isDuplicate = existing.has(name) && !lower.has("'allow-duplicates'");
    if (isNamed && !isDuplicate) continue;
    const violation: Violation = {
      list,
      policy,
      effective: "trusted-types",
      directive,
      blocked: "trusted-types-policy",
      sample: name,
      target: null,
      location,
    };
    const outcome =
      policy.disposition === "report"
        ? " The policy is report-only, so the violation has been logged but no further action has been taken."
        : " The action has been blocked.";
    report(
      violation,
      `Creating a TrustedTypePolicy named '${name}' violates the following Content Security policy directive: "${directive.text}".${outcome}`,
    );
    if (policy.disposition === "enforce") isBlocked = true;
  }
  return !isBlocked;
}

export function hasTrustedTypesEval(list: PolicyList | null): boolean {
  const policies = list?.policies ?? [];
  for (const policy of policies) {
    const directive = effectiveDirective(policy, "script-src");
    if (
      directive != null &&
      policy.disposition === "enforce" &&
      !hasKeyword(directive, "'unsafe-eval'") &&
      !hasKeyword(directive, "'trusted-types-eval'")
    )
      return false;
  }
  return true;
}

type ViolationSlot = {
  documentURI: string;
  referrer: string;
  blockedURI: string;
  violatedDirective: string;
  effectiveDirective: string;
  originalPolicy: string;
  disposition: Disposition;
  sourceFile: string;
  statusCode: number;
  lineNumber: number;
  columnNumber: number;
  sample: string;
};

const violations = new WeakMap<object, ViolationSlot>();

function slotOf(self: object): ViolationSlot {
  const slot = violations.get(self);
  if (slot == null) throw new TypeError("Illegal invocation");
  return slot;
}

type ViolationInit = EventInit & {
  [K in keyof ViolationSlot]?: unknown;
};

function stringMember(value: unknown): string {
  return value === undefined ? "" : String(value);
}

function unsigned(value: unknown, modulo: number): number {
  const number = Math.trunc(Number(value));
  if (!Number.isFinite(number)) return 0;
  return ((number % modulo) + modulo) % modulo;
}

export class SecurityPolicyViolationEvent extends Event {
  constructor(type: string, init: ViolationInit | null = {}) {
    if (arguments.length === 0)
      throw missingArguments("SecurityPolicyViolationEvent", 1, 0);
    const options = init ?? {};
    const disposition =
      options.disposition === undefined
        ? "enforce"
        : String(options.disposition);
    if (disposition !== "enforce" && disposition !== "report")
      throw new TypeError(
        `Failed to construct 'SecurityPolicyViolationEvent': Failed to read the 'disposition' property from 'SecurityPolicyViolationEventInit': The provided value '${disposition}' is not a valid enum value of type SecurityPolicyViolationEventDisposition.`,
      );
    super(type, {
      ...options,
      bubbles: options.bubbles ?? true,
      composed: options.composed ?? true,
    });
    violations.set(this, {
      documentURI: stringMember(options.documentURI),
      referrer: stringMember(options.referrer),
      blockedURI: stringMember(options.blockedURI),
      violatedDirective: stringMember(options.violatedDirective),
      effectiveDirective: stringMember(options.effectiveDirective),
      originalPolicy: stringMember(options.originalPolicy),
      disposition,
      sourceFile: stringMember(options.sourceFile),
      statusCode: unsigned(options.statusCode ?? 0, 65_536),
      lineNumber: unsigned(options.lineNumber ?? 0, 4_294_967_296),
      columnNumber: unsigned(options.columnNumber ?? 0, 4_294_967_296),
      sample: stringMember(options.sample),
    });
  }

  get documentURI(): string {
    return slotOf(this).documentURI;
  }

  get referrer(): string {
    return slotOf(this).referrer;
  }

  get blockedURI(): string {
    return slotOf(this).blockedURI;
  }

  get violatedDirective(): string {
    return slotOf(this).violatedDirective;
  }

  get effectiveDirective(): string {
    return slotOf(this).effectiveDirective;
  }

  get originalPolicy(): string {
    return slotOf(this).originalPolicy;
  }

  get disposition(): Disposition {
    return slotOf(this).disposition;
  }

  get sourceFile(): string {
    return slotOf(this).sourceFile;
  }

  get statusCode(): number {
    return slotOf(this).statusCode;
  }

  get lineNumber(): number {
    return slotOf(this).lineNumber;
  }

  get columnNumber(): number {
    return slotOf(this).columnNumber;
  }

  get sample(): string {
    return slotOf(this).sample;
  }
}
idl(SecurityPolicyViolationEvent);
