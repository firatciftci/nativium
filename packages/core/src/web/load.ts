import type { Sandbox } from "#dom/sandbox";
import type { Recorded } from "#routes";
import { isDevelopment } from "#dev/state";
import { isOpaque, sandboxWithin } from "#dom/sandbox";
import type { DeclaredPolicy, Policy, PolicyList, URLCheck } from "./csp.ts";
import type { BodyInit as EngineBody } from "./fetch.ts";
import type { Fetcher, ServedPage } from "./page.ts";
import {
  exempt,
  framingRefusal,
  internalFetch,
  isAllowedURL,
  policyState,
  sandboxFlags,
  startingPolicies,
} from "./csp.ts";
import { saveAnswer } from "./download.ts";
import { AbortSignal } from "./events.ts";
import {
  browserFetch,
  checkRedirects,
  dropAnswer,
  preloadFetch,
  readableAnswer,
  receivedHeaders,
  redirectTargetOf,
  Request,
  setBrowserInitiated,
  setEmbed,
  setResourceKind,
  setUserAgentHeader,
} from "./fetch.ts";
import { logError } from "./messaging.ts";
import {
  essenceOf,
  follow,
  isLocalURL,
  loadPage,
  markupOf,
  servedPolicies,
} from "./page.ts";
import {
  isModuleType,
  scriptRefusal,
  sheetRefusal,
  unverifiable,
} from "./response-checks.ts";

export type Source = {
  url: string;
  origin: string;
  referrer: string;
  policies: Array<Policy> | null;
  self: string;
  sandbox: Sandbox;
  form?: Parent | null;
};

export type Parent = { list: PolicyList; policies: Array<Policy> };

export type LoadRequest = {
  kind: "frame" | "popup" | "page";
  url: URL;
  initiator: Source | null;
  parent: Parent | null;
  sandbox: Sandbox;
  markup: string;
  body: BodyInit | null;
};

export type EnginePage = {
  kind: "engine";
  url: URL;
  markup: string;
  policies: Array<Policy>;
  self: string;
  sandbox: Sandbox;
};

export type IsolatedPage = {
  kind: "isolated";
  url: URL;
  initiator: Source | null;
  policies: Array<string>;
  sandbox: Sandbox;
};

export type Verdict =
  | EnginePage
  | IsolatedPage
  | { kind: "outside"; url: URL; sandbox: Sandbox }
  | { kind: "refused"; url: URL; isShown: boolean };

const FRAMED_PROTOCOLS = new Set([
  "http:",
  "https:",
  "about:",
  "data:",
  "blob:",
  "javascript:",
]);
const INHERITING_PROTOCOLS = new Set(["blob:", "data:"]);
const NETWORK_PROTOCOLS = new Set(["http:", "https:"]);
const UNFETCHED_PROTOCOLS = new Set(["about:", "javascript:"]);

const SERVERLESS_ORIGIN = "https://localhost";
const KNOWN_PAGE_LIMIT = 10_000;
const NAVIGATION_ACCEPT =
  "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";
const NAVIGATION_HEADERS: Array<[string, string]> = [
  ["accept", NAVIGATION_ACCEPT],
  ["sec-fetch-dest", "document"],
  ["sec-fetch-mode", "navigate"],
  ["upgrade-insecure-requests", "1"],
];

const RESOURCE_KINDS: Record<string, string | undefined> = {
  style: "CSS stylesheet",
  module: "script",
};
const ACCEPT: Record<string, string | undefined> = {
  style: "text/css,*/*;q=0.1",
  css: "text/css,*/*;q=0.1",
  json: "application/json,*/*;q=0.5",
  prefetch: NAVIGATION_ACCEPT,
};
const KEPT_PRELOADS = new Set(["style", "script", "module", "fetch"]);
const APP_ANSWERS = new Set<ResponseType>(["basic", "default"]);

export type Page = "fixed" | "parametric" | "catch-all";
type Known = Page | null;

export const engine: {
  address: () => string;
  pageAt: (url: URL) => Known | Promise<Known>;
  changed: () => void;
  mark: string | null;
  isServerPage: boolean;
  isLinkUnanswered: boolean;
  home: string;
} = {
  address: () => "about:blank",
  pageAt: () => "parametric",
  changed: () => {},
  mark: null,
  isServerPage: false,
  isLinkUnanswered: false,
  home: "/",
};

export function framedSchemes(): Array<string> {
  return Array.from(FRAMED_PROTOCOLS, (protocol) => protocol.slice(0, -1));
}

export function appOrigin(): string {
  return URL.parse(engine.address())?.origin ?? "null";
}

export function isSameOrigin(one: string, other: string): boolean {
  return one !== "null" && one === other;
}

type Address = Pick<URL, "origin" | "protocol">;

export function canStartWorker(script: Address, page: Address): boolean {
  if (script.protocol === "data:") return true;
  if (page.origin === "null" && script.origin === "null")
    return script.protocol === "file:" || script.protocol === "blob:";
  return isSameOrigin(script.origin, page.origin);
}

export function canRedirectWorkerScript(
  kind: "main" | "import" | "service",
  target: Address,
  worker: Address,
): boolean {
  if (kind === "service" || !NETWORK_PROTOCOLS.has(target.protocol))
    return false;
  return kind === "import" || isSameOrigin(target.origin, worker.origin);
}

type Guard = Pick<URLCheck, "isParserInserted" | "nonce"> & {
  policies: PolicyList | null;
  directive: string;
};

function guard(
  { policies, directive, ...check }: Guard,
  requested: string,
): (url: string) => boolean {
  const allowed = new Set<string>();
  return (url) => {
    if (allowed.has(url)) return true;
    const isRedirected = url !== requested;
    const given = { ...check, isRedirected, requested };
    if (!isAllowedURL(policies, directive, url, given)) return false;
    allowed.add(url);
    return true;
  };
}

export async function guardedFetch(
  request: Request,
  given: Guard,
  send = internalFetch,
): Promise<Response> {
  const isAllowed = guard(given, request.url);
  if (!isAllowed(request.url)) throw new TypeError("Failed to fetch");
  checkRedirects(request, isAllowed);
  const response = await send(request);
  if (response.url !== "" && !isAllowed(response.url)) {
    dropAnswer(response);
    throw new TypeError("Failed to fetch");
  }
  return response;
}

export type Importer = {
  nonce: string;
  isParserInserted: boolean;
  creator?: PolicyList | undefined;
};

export function canRunWorker(
  policies: PolicyList | null,
  url: string,
): boolean {
  return isAllowedURL(policies, "worker-src", url);
}

export function shownImage(url: string): string {
  const isShown =
    url === "" || isAllowedURL(policyState.current(), "img-src", url);
  return isShown ? url : "";
}

export function canFetchInBackground(url: string): boolean {
  return isAllowedURL(policyState.current(), "connect-src", url);
}

function moduleDirective(type: string, { creator }: Importer): string {
  if (type === "json") return "connect-src";
  if (type === "css") return "style-src-elem";
  return creator == null ? "script-src-elem" : "worker-src";
}

export function canLoadModule(
  policies: PolicyList | null,
  type: string,
  url: string,
  importer: Importer,
  requested = url,
): boolean {
  const list = importer.creator ?? policies;
  return isAllowedURL(list, moduleDirective(type, importer), url, {
    nonce: importer.nonce,
    isParserInserted: importer.isParserInserted,
    isRedirected: url !== requested,
    requested,
  });
}

export function placeOf(
  url: URL,
  sandbox: Sandbox,
): "engine" | "isolated" | "outside" {
  if (!FRAMED_PROTOCOLS.has(url.protocol)) return "outside";
  return !isOpaque(sandbox) &&
    (isLocalURL(url.href) || isSameOrigin(url.origin, appOrigin()))
    ? "engine"
    : "isolated";
}

function inheritedFrom({
  url,
  initiator,
  parent,
}: Pick<LoadRequest, "url" | "initiator" | "parent">): Pick<
  Source,
  "policies" | "self"
> | null {
  if (url.href.startsWith("about:srcdoc"))
    return parent == null
      ? null
      : { policies: parent.policies, self: parent.list.self() };
  return isLocalURL(url.href) || INHERITING_PROTOCOLS.has(url.protocol)
    ? initiator
    : null;
}

export function isolated(
  request: Pick<LoadRequest, "url" | "initiator" | "parent" | "sandbox">,
): IsolatedPage {
  const { url, initiator, parent } = request;
  const containing = parent?.policies ?? [];
  const inherited = inheritedFrom(request)?.policies ?? containing;
  let { sandbox } = request;
  for (const flags of sandboxFlags(inherited))
    sandbox = sandboxWithin(sandbox, flags);
  return {
    kind: "isolated",
    url,
    initiator,
    policies: startingPolicies(containing, inherited),
    sandbox,
  };
}

function placed(
  request: LoadRequest,
  { url, markup, policies }: Pick<ServedPage, "url" | "markup" | "policies">,
): Verdict {
  const inherited = inheritedFrom({ ...request, url });
  const applied = [...(inherited?.policies ?? []), ...policies];
  let { sandbox } = request;
  for (const flags of sandboxFlags(applied))
    sandbox = sandboxWithin(sandbox, flags);
  if (!isOpaque(sandbox))
    return {
      kind: "engine",
      url,
      markup,
      policies: applied,
      self: inherited?.self ?? url.href,
      sandbox,
    };
  if (request.kind === "frame") return isolated({ ...request, url, sandbox });
  console.warn(
    `'${url.href}' isn't shown, because its Content-Security-Policy sandboxes it without 'allow-same-origin', and Nativium can't isolate a page outside a frame yet.`,
  );
  return { kind: "refused", url, isShown: true };
}

function refused(url: URL, isShown: boolean, reason: string): Verdict {
  logError(reason);
  return { kind: "refused", url, isShown };
}

function isFramable(
  { kind, parent }: LoadRequest,
  url: URL,
  isRedirected: boolean,
): boolean {
  return (
    kind !== "frame" ||
    UNFETCHED_PROTOCOLS.has(url.protocol) ||
    (parent != null &&
      isAllowedURL(parent.list, "frame-src", url.href, {
        isRedirected,
        policies: parent.policies,
      }))
  );
}

function lostBody(url: URL): Verdict {
  console.warn(
    `A form wasn't sent to '${url.href}', because the app can't show another origin's answer to a form's data. Send the form to the app's own server, which can pass the data on and redirect with a 303, or send the data with fetch().`,
  );
  return { kind: "refused", url, isShown: false };
}

export function canSendForm(
  form: Parent | null,
  action: URL,
  url = action,
): boolean {
  return (
    form == null ||
    isAllowedURL(form.list, "form-action", url.href, {
      isRedirected: url !== action,
      policies: form.policies,
      requested: action.href,
    })
  );
}

function unshown(request: LoadRequest, url: URL): Verdict {
  if (request.kind === "frame") return isolated({ ...request, url });
  return NETWORK_PROTOCOLS.has(url.protocol)
    ? { kind: "outside", url, sandbox: request.sandbox }
    : refused(
        url,
        false,
        `Not allowed to open a ${url.protocol} URL in a new window.`,
      );
}

export function admit(
  request: LoadRequest,
  url = request.url,
  isRedirected = false,
): Verdict | null {
  const { kind, initiator, parent, sandbox, markup, body } = request;
  if (url.protocol === "file:")
    return refused(
      url,
      false,
      `Not allowed to load local resource: ${url.href}`,
    );
  if (initiator == null || (kind === "frame" && parent == null))
    return refused(
      url,
      true,
      "Refused to load a page, because it isn't known who asked for it.",
    );
  if (isRedirected && !canSendForm(initiator.form ?? null, request.url, url))
    return { kind: "refused", url, isShown: false };
  if (!isFramable(request, url, isRedirected))
    return { kind: "refused", url, isShown: true };
  const place = placeOf(url, sandbox);
  if (place !== "engine" && body != null) return lostBody(url);
  if (place === "outside") return { kind: place, url, sandbox };
  const inherited = inheritedFrom({ ...request, url });
  if (inherited != null && inherited.policies == null)
    return refused(
      url,
      true,
      `Refused to load a page from a ${url.protocol} URL, because the policies of the page that asked for it aren't known.`,
    );
  if (place === "isolated") return unshown(request, url);
  return isLocalURL(url.href)
    ? placed(request, { url, markup, policies: [] })
    : null;
}

function judged(request: LoadRequest, page: ServedPage): Verdict {
  const { url, policies, frameOptions, isRedirected } = page;
  const isFrame = request.kind === "frame";
  if (!isFramable(request, url, isRedirected))
    return { kind: "refused", url, isShown: true };
  const refusal = isFrame
    ? framingRefusal(policies, frameOptions, url, isRedirected, appOrigin())
    : null;
  if (refusal != null) return refused(url, true, refusal);
  return placed(request, page);
}

export async function load(
  request: LoadRequest,
  admitted = admit(request),
  fetcher?: Fetcher,
): Promise<Verdict> {
  if (admitted != null) return admitted;
  const { url } = request;
  try {
    const page = await loadPage(
      url,
      request.body,
      (next, body) => admit({ ...request, body }, next, true),
      fetcher,
    );
    return page.kind === "stopped" ? page.at : judged(request, page);
  } catch (error) {
    const isShown = !(error instanceof Error && error.cause === "javascript:");
    return refused(
      url,
      isShown,
      `'${url.href}' didn't load: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

export type Answer = Recorded & {
  url: string;
  isShown: boolean;
  isCarried: boolean;
  policies: Array<DeclaredPolicy> | null;
};

export type Landing =
  | { kind: "start"; url: URL; answer: Answer | null; isAnswered: boolean }
  | { kind: "leave"; url: URL }
  | { kind: "stay"; isFailed: boolean };

const DONE: Landing = { kind: "stay", isFailed: false };
const FAILED: Landing = { kind: "stay", isFailed: true };

export const elsewhere: Source = {
  url: "",
  origin: "null",
  referrer: "",
  policies: null,
  self: "",
  sandbox: null,
};

export const answers: {
  isRead: boolean;
  isFormRead: boolean;
  carried: Answer | null;
} = { isRead: false, isFormRead: false, carried: null };

function takeAnswer(url: URL): Response | null {
  const { carried } = answers;
  answers.carried = null;
  if (carried?.url !== url.href) return null;
  const { status, headers, body } = carried;
  return new Response(body, { status, headers });
}

export function kindOf(pattern: string | null): Known {
  if (pattern == null) return null;
  if (!/[$*:[]/u.test(pattern)) return "fixed";
  return /\*|\+$|\[\.{3}|\/\$(?:\/|$)/u.test(pattern)
    ? "catch-all"
    : "parametric";
}

async function settled(known: Promise<Known>): Promise<Known> {
  try {
    return await known;
  } catch {
    return null;
  }
}

function pageOf(url: URL): Known | Promise<Known> {
  if (!NETWORK_PROTOCOLS.has(url.protocol) || appOrigin() === SERVERLESS_ORIGIN)
    return "fixed";
  try {
    const known = engine.pageAt(url);
    return known == null || typeof known === "string" ? known : settled(known);
  } catch {
    return null;
  }
}

function canBeServers(known: Known): boolean {
  return known == null || known === "catch-all";
}

export function canStartAtOnce(url: URL): boolean {
  return pageOf(url) === "fixed";
}

function navigationFetch(
  { origin, referrer }: Source,
  signal: AbortSignal,
  purpose: string | null = null,
): Fetcher {
  return async (url, { method = "GET", body = null, redirect = "manual" }) => {
    const send = browserFetch.current as
      | ((request: Request) => Promise<Response>)
      | null;
    if (send == null) throw new TypeError("the app has no network");
    const request = new Request(url, {
      method,
      ...(body != null && { body: body as EngineBody }),
      redirect,
      credentials: "include",
      referrer,
      signal,
    });
    setBrowserInitiated(request);
    for (const [name, value] of NAVIGATION_HEADERS)
      setUserAgentHeader(request, name, value);
    if (purpose != null) setUserAgentHeader(request, "sec-purpose", purpose);
    const isOwn = isSameOrigin(origin, appOrigin());
    const site = isOwn ? "same-origin" : "cross-site";
    setUserAgentHeader(
      request,
      "sec-fetch-site",
      purpose == null ? site : "none",
    );
    if (!isOwn && method === "POST")
      setUserAgentHeader(request, "origin", origin);
    if (method === "GET") return exempt(async () => send(request));
    engine.changed();
    try {
      return await exempt(async () => send(request));
    } finally {
      engine.changed();
    }
  };
}

async function read(
  response: Response,
): Promise<{
  headers: Headers;
  bytes: ArrayBuffer;
  text: string;
  markup: string | null;
}> {
  const headers = new Headers(receivedHeaders(response) ?? response.headers);
  const bytes = await response.arrayBuffer();
  const isAttached = /^\s*attachment\b/iu.test(
    headers.get("content-disposition") ?? "",
  );
  if (isAttached && response.ok)
    return { headers, bytes, text: "", markup: null };
  const text = new TextDecoder().decode(bytes);
  const markup = markupOf(
    headers.get("content-type") ?? "",
    text,
    headers.get("x-content-type-options")?.toLowerCase() !== "nosniff",
  );
  return { headers, bytes, text, markup };
}

export function canShowAnswers(): boolean {
  return engine.mark != null && (isDevelopment() || isSecureContext);
}

function isServersOwn(
  url: URL,
  { ok, headers }: Response,
  markup: string,
  { isCertain, isPost }: { isCertain: boolean; isPost: boolean },
): boolean {
  const { mark } = engine;
  if (mark == null || !canShowAnswers()) return false;
  if (markup.includes(mark)) {
    if (isPost && answers.isFormRead) return false;
    console.warn(
      `The app's server answered '${url.href}' with the app's web build ('${mark}' is in the page), so the app starts at that address instead.`,
    );
    return false;
  }
  const isPage = essenceOf(headers.get("content-type") ?? "") === "text/html";
  if (isPost || (isPage && (ok || isCertain))) return true;
  console.warn(
    `The app's server answered '${url.href}' with something other than a page, so the app starts at that address instead.`,
  );
  return false;
}

async function landed(
  { url, response }: { url: URL; response: Response },
  known: Known,
  isPost: boolean,
): Promise<Landing> {
  const { status } = response;
  if (status === 204 || status === 205) return DONE;
  if (known != null && status >= 500)
    return { kind: "start", url, answer: null, isAnswered: true };
  const { headers, bytes, text, markup } = await read(response);
  if (markup == null && response.ok) {
    saveAnswer(bytes, response, url);
    return DONE;
  }
  if (markup == null)
    return { kind: "start", url, answer: null, isAnswered: true };
  const isShown =
    !answers.isRead &&
    (isPost || canBeServers(await pageOf(url))) &&
    isServersOwn(url, response, markup, {
      isCertain: !engine.isServerPage,
      isPost,
    });
  return {
    kind: "start",
    url,
    answer: {
      url: url.href,
      status,
      headers: [...headers],
      body: text,
      isShown,
      isCarried: answers.isRead || isShown || (isPost && answers.isFormRead),
      policies:
        isShown || answers.isRead ? null : servedPolicies(headers, markup),
    },
    isAnswered: true,
  };
}

export async function ask({
  url,
  initiator,
  body,
  signal,
}: {
  url: URL;
  initiator: Source | null;
  body: BodyInit | null;
  signal: AbortSignal;
}): Promise<Landing> {
  const origin = appOrigin();
  if (body != null && url.origin !== origin) {
    lostBody(url);
    return FAILED;
  }
  const source = initiator ?? elsewhere;
  const known = body == null ? await pageOf(url) : null;
  const start = { kind: "start" as const, answer: null };
  if (known === "fixed") return { ...start, url, isAnswered: false };
  const sent = { isPost: body != null, isAnswered: false };
  const limited =
    known == null
      ? signal
      : AbortSignal.any([signal, AbortSignal.timeout(KNOWN_PAGE_LIMIT)]);
  const stopAt = async (
    next: URL,
    kept: BodyInit | null,
  ): Promise<Landing | null> => {
    sent.isAnswered = true;
    sent.isPost = kept != null;
    if (!canSendForm(source.form ?? null, url, next)) return FAILED;
    if (next.origin === origin)
      return kept == null && (await pageOf(next)) === "fixed"
        ? { ...start, url: next, isAnswered: true }
        : null;
    if (kept == null) return { kind: "leave", url: next };
    lostBody(next);
    return FAILED;
  };
  try {
    const answer = await follow(
      url,
      body,
      stopAt,
      navigationFetch(source, limited),
    );
    return answer.kind === "stopped"
      ? answer.at
      : await landed(answer, known, sent.isPost);
  } catch (error) {
    signal.throwIfAborted();
    if (known != null) return { ...start, url, isAnswered: sent.isAnswered };
    logError(
      `'${url.href}' didn't load: ${error instanceof Error ? error.message : String(error)}`,
    );
    return FAILED;
  }
}

export async function askAtLaunch(url: URL): Promise<Landing | null> {
  const known = await pageOf(url);
  if (!canBeServers(known)) return null;
  if (!navigator.onLine) return known == null ? FAILED : null;
  try {
    const landing = await ask({
      url,
      initiator: elsewhere,
      body: null,
      signal: AbortSignal.timeout(KNOWN_PAGE_LIMIT),
    });
    if (landing.kind !== "start") return landing;
    if (!landing.isAnswered) return FAILED;
    const isLost =
      landing.answer == null && (await pageOf(landing.url)) == null;
    return isLost ? DONE : landing;
  } catch {
    return FAILED;
  }
}

export async function prerenderTarget(
  url: URL,
  initiator: Source,
  signal: AbortSignal,
): Promise<URL | null> {
  if ((await pageOf(url)) == null) return null;
  const origin = appOrigin();
  try {
    const answer = await follow<{ url: URL | null }>(
      url,
      null,
      async (next) => {
        const known = next.origin === origin ? await pageOf(next) : null;
        if (known == null) return { url: null };
        return known === "fixed" ? { url: next } : null;
      },
      navigationFetch(initiator, signal, "prefetch;prerender"),
    );
    if (answer.kind === "stopped") return answer.at.url;
    if (!answer.response.ok) return null;
    const { markup } = await read(answer.response);
    return markup == null ? null : answer.url;
  } catch {
    return null;
  }
}

export type Subresource = {
  kind: "script" | "style";
  url: string;
  integrity: string;
  isCors: boolean;
};

export type Preload = {
  kind: "style" | "script" | "font" | "fetch" | "track" | "module" | "prefetch";
  url: string;
  integrity: string;
  crossorigin: string | null;
  type?: string;
};

function isElsewhere({ url, isCors }: Omit<Subresource, "kind">): boolean {
  return !isCors && !isLocalURL(url) && new URL(url).origin !== appOrigin();
}

function subresourceRequest(
  wanted: Omit<Subresource, "kind">,
  kind: string,
  type = kind,
): Request {
  const { url, integrity, isCors } = wanted;
  const request = new Request(url, {
    ...(!isCors && { mode: "no-cors" }),
    ...(!isElsewhere(wanted) && { integrity }),
  });
  setResourceKind(request, RESOURCE_KINDS[kind] ?? kind);
  setUserAgentHeader(request, "accept", ACCEPT[type] ?? "*/*");
  if (!isCors) setEmbed(request);
  return request;
}

export async function isPreloaded({
  kind,
  url,
  integrity,
  crossorigin,
  type = "",
}: Preload): Promise<boolean> {
  const isModule = kind === "module";
  const request = subresourceRequest(
    { url, integrity, isCors: isModule || crossorigin != null },
    kind,
    isModule ? type : kind,
  );
  try {
    const send = KEPT_PRELOADS.has(kind) ? preloadFetch.current : null;
    const response =
      send == null
        ? readableAnswer(await internalFetch(request))
        : await exempt(async () => send(request));
    if (send == null) await response.arrayBuffer();
    if (isModule && !isModuleType(response.headers, type)) return false;
    return response.ok || kind === "fetch" || kind === "track";
  } catch {
    return false;
  }
}

export async function loadSubresource({
  kind,
  ...wanted
}: Subresource): Promise<{ source: string; base: string; isOpaque: boolean }> {
  const { url, integrity } = wanted;
  const answer = await internalFetch(subresourceRequest(wanted, kind));
  const isOpaque = answer.type === "opaque";
  const response = readableAnswer(answer);
  if (!response.ok) {
    dropAnswer(response);
    throw new Error(`${url} answered ${response.status}`);
  }
  if (isElsewhere(wanted) && integrity.trim() !== "") {
    dropAnswer(response);
    logError(unverifiable(url));
    throw new Error(`${url} can't be checked`);
  }
  const headers = new Headers(receivedHeaders(response) ?? response.headers);
  const refusal =
    kind === "script"
      ? scriptRefusal(headers, url)
      : sheetRefusal(headers, url);
  const base = response.url === "" ? url : response.url;
  if (refusal == null) return { source: await response.text(), base, isOpaque };
  dropAnswer(response);
  if (!refusal.isError) {
    console.warn(refusal.reason);
    return { source: "", base, isOpaque };
  }
  logError(refusal.reason);
  throw new Error(`${url} has the wrong type`);
}

export async function askForPolicies(
  url: URL,
): Promise<{ page: string; policies: Array<DeclaredPolicy> } | null> {
  const origin = appOrigin();
  const send = navigationFetch(
    { ...elsewhere, origin },
    AbortSignal.timeout(KNOWN_PAGE_LIMIT),
  );
  try {
    const answer = await follow(
      url,
      null,
      (next) => (next.origin === origin ? null : next),
      send,
    );
    if (answer.kind === "stopped" || !answer.response.ok) return null;
    const { headers, markup } = await read(answer.response);
    if (markup == null) return null;
    return {
      page: answer.url.pathname,
      policies: servedPolicies(headers, markup),
    };
  } catch {
    return null;
  }
}

type AppFetcher = (
  url: string,
  init: RequestInit,
  answer: Response | null,
) => Promise<Response>;

async function loadAt(url: URL, fetcher: AppFetcher): Promise<Verdict> {
  const address = engine.address();
  const carried = { answer: takeAnswer(url) };
  return load(
    {
      kind: "page",
      url,
      initiator: {
        url: address,
        origin: appOrigin(),
        referrer: "",
        policies: [],
        self: address,
        sandbox: null,
      },
      parent: null,
      sandbox: null,
      markup: "",
      body: null,
    },
    undefined,
    async (to, init) => {
      const { answer } = carried;
      carried.answer = null;
      return fetcher(to, init, answer);
    },
  );
}

export function takeFormAnswer(): Response | null {
  return takeAnswer(new URL(location.href));
}

export async function loadAppPage(
  url: URL,
  fetcher: AppFetcher,
): Promise<Verdict> {
  answers.isRead = true;
  return loadAt(url, fetcher);
}

export async function loadServerPage(
  url: URL,
): Promise<{ page: Verdict; isShown: boolean }> {
  const found = { isShown: false };
  const send = navigationFetch(
    { ...elsewhere, origin: appOrigin() },
    AbortSignal.timeout(KNOWN_PAGE_LIMIT),
  );
  const page = await loadAt(url, async (to, init, answer) => {
    found.isShown = answer != null;
    if (answer != null) return answer;
    const response = await send(to, init);
    if (redirectTargetOf(response) != null) return response;
    const { markup } = await read(response.clone());
    found.isShown =
      markup != null &&
      isServersOwn(new URL(to), response, markup, {
        isCertain: to === url.href,
        isPost: false,
      });
    return response;
  });
  return { page, isShown: found.isShown };
}

export async function post(
  action: URL,
  body: BodyInit,
  form: Parent | null,
  fetcher?: Fetcher,
): Promise<{
  url: URL;
  response: Response | null;
  isRedirected: boolean;
} | null> {
  if (!isSameOrigin(action.origin, appOrigin())) {
    lostBody(action);
    return null;
  }
  const answer = await follow<"refused" | { url: URL }>(
    action,
    body,
    (url, kept) => {
      if (!canSendForm(form, action, url)) return "refused";
      if (url.origin === action.origin) return null;
      if (kept == null) return { url };
      lostBody(url);
      return "refused";
    },
    fetcher,
  );
  if (answer.kind === "answer") return answer;
  return answer.at === "refused"
    ? null
    : { ...answer.at, response: null, isRedirected: true };
}

export function isAppAnswer(
  { ok, type, headers }: Pick<Response, "ok" | "type" | "headers">,
  types: Array<string> = [],
): boolean {
  return (
    ok &&
    APP_ANSWERS.has(type) &&
    (types.length === 0 ||
      types.includes(essenceOf(headers.get("content-type") ?? "")))
  );
}
