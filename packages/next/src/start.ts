import { serverData } from "@nativium/core/integration";
import {
  didOpenFirstPage,
  didShowServerPage,
  holdTo,
  leaveEmptyPage,
  loadAppPage,
  settleLink,
  showPage,
  takeLinkAnswer,
} from "@nativium/core/internal/navigation";

type Props = Record<string, unknown>;
type NextData = {
  page: string;
  props: Props & { pageProps?: Props };
  query: Record<string, string | Array<string>>;
  buildId: string;
  gsp?: boolean;
  appGip?: boolean;
  isPreview?: boolean;
  isFallback?: boolean;
  __vinext?: { hasMiddleware?: boolean; hasRewrites?: boolean };
  locale?: string;
  locales?: Array<string>;
  defaultLocale?: string;
};
type Pages = {
  createElement: (type: unknown, props: Props) => object;
  router: {
    events: {
      on: (
        type: "routeChangeStart",
        listener: (url: string, options: { shallow: boolean }) => void,
      ) => void;
    };
  };
  wrapWithRouterContext: (element: object) => object;
};
type Loader = () => Promise<{ default: unknown }>;
type Globals = {
  __NEXT_DATA__?: NextData;
  __NEXT_HYDRATED_CB?: () => void;
  __VINEXT_APP__?: unknown;
  __VINEXT_PAGE_LOADERS__?: Record<string, Loader>;
  __VINEXT_ROOT__?: { render: (element: object) => void };
  __VINEXT_LOCALE__?: string | undefined;
  __VINEXT_LOCALES__?: Array<string> | undefined;
  __VINEXT_DEFAULT_LOCALE__?: string | undefined;
};
type Route = { patternParts: Array<string>; pageId: string | null };
type Runtime = {
  bootstrap: {
    routeManifest: { segmentGraph: { routes: Map<string, Route> } } | null;
  };
  functions: { loadRouteManifest?: () => Promise<boolean> | null };
};
type Policies = Parameters<typeof holdTo>[0];
type Found =
  | {
      kind: "page";
      url: URL;
      document: Document;
      data: NextData;
      policies: Policies;
    }
  | { kind: "app"; url: URL; policies: Policies }
  | { kind: "other"; url: URL; page: Parameters<typeof showPage>[0] }
  | { kind: "outside"; url: URL }
  | { kind: "nothing" };

const NEXT_DATA = "__NEXT_DATA__";
const CONTAINER = "__next";
const FLIGHT = "text/x-component";
const FLIGHT_QUERY = "_rsc";
const NO_STORE = "no-store";
const KEPT_FOR_LAUNCH = "private, stale-while-revalidate=31536000";
const KEPT_HEADERS = [
  "content-security-policy",
  "content-security-policy-report-only",
  "content-type",
  "vary",
];
const GENERATED =
  'script[type="module"], link[rel="modulepreload"], link[data-vite-dev-id], link[href*="/_next/static/"]';
const SCRIPT_TYPES = new Set(["", "text/javascript", "application/javascript"]);
const DATA_REQUEST = "x-nextjs-data";
const DEPLOYMENT = "x-nextjs-deployment-id";
const globals = globalThis as Globals;

class OtherAnswer extends TypeError {
  readonly response: Response;

  constructor(response: Response) {
    super(
      `'${response.url}' answered ${response.status} with something other than a page of this app, which a release build shows only from a server on https`,
    );
    this.response = response;
  }
}

function isAppRouterPage({ headers }: Response, body: string): boolean {
  return (
    !body.includes(`id="${NEXT_DATA}"`) &&
    (headers.get("vary") ?? "")
      .split(",")
      .some((name) => name.trim().toLowerCase() === "rsc")
  );
}

function dataOf(page: Document): NextData | null {
  try {
    return JSON.parse(
      page.querySelector(`#${NEXT_DATA}`)?.textContent ?? "null",
    ) as NextData | null;
  } catch {
    return null;
  }
}

function parsed(markup: string): Document {
  return new DOMParser().parseFromString(markup, "text/html");
}

function isSameForEveryone(data: NextData | null): boolean {
  return (
    data?.gsp === true &&
    data.appGip !== true &&
    data.isPreview !== true &&
    data.isFallback !== true &&
    data.__vinext?.hasMiddleware !== true &&
    data.__vinext?.hasRewrites !== true
  );
}

async function checked(response: Response): Promise<Response> {
  if (response.type === "opaqueredirect") return response;
  const { status, statusText } = response;
  const body = await response.clone().text();
  const data = dataOf(parsed(body));
  const isApp = isAppRouterPage(response, body);
  if (data == null && !isApp) throw new OtherAnswer(response);
  const control = response.headers.get("cache-control") ?? "";
  const headers = new Headers();
  for (const name of KEPT_HEADERS) {
    const value = response.headers.get(name);
    if (value != null) headers.set(name, value);
  }
  headers.set(
    "cache-control",
    isSameForEveryone(data) && !/\bno-store\b/iu.test(control)
      ? KEPT_FOR_LAUNCH
      : NO_STORE,
  );
  return new Response(isApp ? "" : body, { status, statusText, headers });
}

function pageRequests(
  base: string,
  refresh: () => Promise<void>,
): { first: typeof fetch; next: typeof fetch } {
  const network = fetch;
  const next: typeof fetch = async (input, init) =>
    checked(await network(input, init));
  Object.assign(globalThis, { fetch: next });
  serverData({
    match: () => true,
    page: (url) => pagesRouterPageOf(url, base),
    refresh,
  });
  const first = fetch;
  Object.assign(globalThis, { fetch: network });
  return { first, next };
}

async function find(
  { first, next }: ReturnType<typeof pageRequests>,
  hasApp: boolean,
  isTrusted: boolean,
): Promise<Found> {
  const shown = { isApp: false, isRedirected: false };
  const request: typeof fetch = async (input, init) => {
    if (shown.isRedirected)
      try {
        return await next(input, init);
      } catch {}
    return first(input, init);
  };
  const page = await loadAppPage(
    new URL(location.href),
    async (url, init, answer) => {
      let response: Response;
      try {
        response = await (answer == null
          ? request(url, init)
          : checked(answer));
      } catch (error) {
        if (isTrusted && error instanceof OtherAnswer) return error.response;
        throw error;
      }
      if (response.type === "opaqueredirect") {
        shown.isRedirected = true;
        return response;
      }
      const { status, statusText, headers } = response;
      const body = await response.text();
      shown.isApp = hasApp && isAppRouterPage(response, body);
      return shown.isApp
        ? new Response("", { headers })
        : new Response(body, { status, statusText, headers });
    },
  );
  if (page.kind === "outside") return { kind: "outside", url: page.url };
  if (page.kind !== "engine") return { kind: "nothing" };
  const { url, policies } = page;
  if (shown.isApp) return { kind: "app", url, policies };
  const document = parsed(page.markup);
  const data = dataOf(document);
  return data == null
    ? { kind: "other", url, page }
    : { kind: "page", url, document, data, policies };
}

function refuseOtherOrigins(): void {
  const network = fetch;
  const own: typeof fetch = async (input, init) => {
    const response = await network(input, init);
    if (!new Headers(init?.headers).has(DATA_REQUEST)) return response;
    if (new URL(response.url).origin !== location.origin)
      throw new TypeError(
        `'${response.url}' answered a request for this app's page data`,
      );
    const { status, statusText } = response;
    const headers = new Headers(response.headers);
    headers.delete(DEPLOYMENT);
    return new Response(response.body, { status, statusText, headers });
  };
  Object.assign(globalThis, { fetch: own });
}

function moveTo({ href }: URL): void {
  if (href !== location.href) history.replaceState(null, "", href);
}

function copyAttributes(from: Element, to: Element): void {
  for (const { name, value } of from.attributes) to.setAttribute(name, value);
}

function adopt(page: Document): void {
  for (const element of page.querySelectorAll(GENERATED)) element.remove();
  page.querySelector(`#${CONTAINER}`)?.replaceChildren();
  copyAttributes(page.documentElement, document.documentElement);
  copyAttributes(page.body, document.body);
  document.head.append(
    ...[...page.head.childNodes].map((node) => document.adoptNode(node)),
  );
  document.body.replaceChildren(
    ...[...page.body.childNodes].map((node) => document.adoptNode(node)),
  );
  for (const script of document.querySelectorAll("script")) {
    if (!SCRIPT_TYPES.has(script.type)) continue;
    const fresh = document.createElement("script");
    copyAttributes(script, fresh);
    fresh.text = script.text;
    script.replaceWith(fresh);
  }
}

function failed(page: string): Document {
  const shown = parsed(`<div id="${CONTAINER}"></div>`);
  const data = shown.createElement("script");
  data.id = NEXT_DATA;
  data.type = "application/json";
  data.textContent = JSON.stringify({
    page,
    props: { pageProps: { statusCode: 500 } },
    query: {},
    buildId: "",
    isFallback: false,
  } satisfies NextData);
  shown.body.append(data);
  return shown;
}

async function render(
  { createElement, router, wrapWithRouterContext }: Pages,
  { url, data }: { url: URL; data: NextData },
  isCurrent: () => boolean,
): Promise<void> {
  const page = await globals.__VINEXT_PAGE_LOADERS__?.[data.page]?.();
  const root = globals.__VINEXT_ROOT__;
  if (page == null || root == null || !isCurrent()) return;
  moveTo(url);
  globals.__NEXT_DATA__ = data;
  globals.__VINEXT_LOCALE__ = data.locale;
  globals.__VINEXT_LOCALES__ = data.locales;
  globals.__VINEXT_DEFAULT_LOCALE__ = data.defaultLocale;
  const app = globals.__VINEXT_APP__;
  root.render(
    wrapWithRouterContext(
      app == null
        ? createElement(page.default, data.props.pageProps ?? {})
        : createElement(app, {
            ...data.props,
            Component: page.default,
            router,
          }),
    ),
  );
  dispatchEvent(new CustomEvent("vinext:navigate"));
}

export async function start({
  base,
  pages,
  app,
  failure,
  isTrusted,
}: {
  base: string;
  pages: () => Promise<Pages>;
  app: (() => Promise<unknown>) | null;
  failure: string;
  isTrusted: boolean;
}): Promise<void> {
  const hydrated = new Promise<void>((resolve) => {
    globals.__NEXT_HYDRATED_CB = resolve;
  });
  const launch: { data: NextData | null } = { data: null };
  const requests = pageRequests(base, async () => {
    await hydrated;
    const { href } = location;
    const isCurrent = (): boolean =>
      launch.data != null &&
      globals.__NEXT_DATA__ === launch.data &&
      location.href === href;
    if (!isCurrent()) return;
    const found = await find(requests, app != null, isTrusted);
    if (!isCurrent()) return;
    if (found.kind === "outside") location.assign(found.url);
    else if (found.kind === "page" && found.data.isFallback !== true)
      await render(await pages(), found, isCurrent);
  });
  await settleLink();
  const found = await find(requests, app != null, isTrusted);
  if (found.kind === "outside") {
    leaveEmptyPage(found.url);
    return;
  }
  if (found.kind !== "nothing") moveTo(found.url);
  if (found.kind === "app" || found.kind === "page") holdTo(found.policies);
  if (found.kind === "app") {
    await app?.();
    return;
  }
  if (found.kind === "other") {
    showPage(found.page, () => null);
    return;
  }
  refuseOtherOrigins();
  adopt(found.kind === "page" ? found.document : failed(failure));
  const { router } = await pages();
  launch.data = globals.__NEXT_DATA__ ?? null;
  router.events.on("routeChangeStart", (_, { shallow }) => {
    if (!shallow) launch.data = null;
  });
}

function addressOf({ redirected, url }: Response): URL {
  const address = new URL(redirected ? url : location.href);
  address.searchParams.delete(FLIGHT_QUERY);
  if (address.hash === "") address.hash = location.hash;
  return address;
}

async function showOther(response: Response): Promise<void> {
  const page = await loadAppPage(addressOf(response), async () => response);
  if (page.kind === "outside") leaveEmptyPage(page.url);
  if (page.kind !== "engine") return;
  moveTo(page.url);
  showPage(page, () => null);
}

async function didLeave(request: typeof fetch): Promise<boolean> {
  const page = await loadAppPage(new URL(location.href), request);
  if (page.kind !== "outside") return false;
  leaveEmptyPage(page.url);
  return true;
}

export function showServedPages(isTrusted: boolean, base: string): void {
  const network = fetch;
  let isStarting = true;
  const shown: typeof fetch = async (input, init) => {
    if (!isStarting || new Headers(init?.headers).get("rsc") !== "1")
      return network(input, init);
    isStarting = false;
    const { href } = location;
    const isShown = await didShowServerPage(
      "vinext.navigationRuntime",
      async (url) => pageOf(url, base),
    );
    if (isShown) return new Promise<never>(() => {});
    const answer = takeLinkAnswer();
    if (answer != null) {
      void showOther(answer);
      return new Promise<never>(() => {});
    }
    if (didOpenFirstPage() || location.href !== href) {
      location.reload();
      return new Promise<never>(() => {});
    }
    let response: Response;
    try {
      response = await network(input, init);
    } catch (error) {
      if (await didLeave(network)) return new Promise<never>(() => {});
      throw error;
    }
    const isOwn = addressOf(response).origin === location.origin;
    const type = response.headers.get("content-type") ?? "";
    if (isOwn && type.startsWith(FLIGHT)) {
      moveTo(addressOf(response));
      return response.ok
        ? response
        : new Response(response.body, { headers: response.headers });
    }
    if (isOwn && !isTrusted) return response;
    void showOther(response);
    return new Promise<never>(() => {});
  };
  Object.assign(globalThis, { fetch: shown });
}

function isMatch(pattern: Array<string>, segments: Array<string>): boolean {
  for (const [index, part] of pattern.entries()) {
    const isParameter = part.startsWith(":");
    if (isParameter && part.endsWith("*")) return true;
    if (index >= segments.length) return false;
    if (isParameter && part.endsWith("+")) return true;
    if (!isParameter && part !== segments[index]) return false;
  }
  return pattern.length === segments.length;
}

function segmentsOf({ pathname }: URL, base: string): Array<string> | null {
  return pathname === base || pathname.startsWith(`${base}/`)
    ? pathname.slice(base.length).split("/").filter(Boolean)
    : null;
}

function rankOf(part: string): string {
  if (!part.startsWith(":")) return "0";
  return /[*+]$/u.test(part) ? "2" : "1";
}

function patternFor(
  segments: Array<string>,
  routes: Iterable<Route>,
): string | null {
  let best: { rank: string; pattern: string | null } | null = null;
  for (const { patternParts, pageId } of routes) {
    if (!isMatch(patternParts, segments)) continue;
    const rank = patternParts.map((part) => rankOf(part)).join("");
    if (best == null || rank < best.rank)
      best = {
        rank,
        pattern: pageId == null ? null : `/${patternParts.join("/")}`,
      };
  }
  return best?.pattern ?? null;
}

function routeOfFile(pageId: string): Route {
  return {
    pageId,
    patternParts: pageId
      .split("/")
      .filter(Boolean)
      .map((part) =>
        part
          .replace(/^\[\[\.{3}(.+)\]\]$/u, ":$1*")
          .replace(/^\[\.{3}(.+)\]$/u, ":$1+")
          .replace(/^\[(.+)\]$/u, ":$1"),
      ),
  };
}

function pagesRouterPageOf(url: URL, base: string): string | null {
  const segments = segmentsOf(url, base);
  if (segments == null) return null;
  const [first = ""] = segments;
  if (globals.__VINEXT_LOCALES__?.includes(first) === true) segments.shift();
  return patternFor(
    segments,
    Object.keys(globals.__VINEXT_PAGE_LOADERS__ ?? {}).map((pageId) =>
      routeOfFile(pageId),
    ),
  );
}

async function appRoutes(): Promise<Array<Route>> {
  const runtime = Reflect.get(
    globalThis,
    Symbol.for("vinext.navigationRuntime"),
  ) as Runtime | undefined;
  await runtime?.functions.loadRouteManifest?.();
  return [
    ...(runtime?.bootstrap.routeManifest?.segmentGraph.routes.values() ?? []),
  ];
}

export async function pageOf(url: URL, base: string): Promise<string | null> {
  const segments = segmentsOf(url, base);
  return segments == null ? null : patternFor(segments, await appRoutes());
}

export async function pagesOf(base: string): Promise<Array<string>> {
  const routes = await appRoutes();
  return routes
    .filter(({ pageId }) => pageId != null)
    .map(({ patternParts }) => `${base}/${patternParts.join("/")}`);
}
