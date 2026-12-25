import type { Sandbox } from "#dom/sandbox";
import { isOpaque, sandboxWithin } from "#dom/sandbox";
import type { Policy, PolicyList } from "./csp.ts";
import type { ServedPage } from "./page.ts";
import {
  framingRefusal,
  isAllowedURL,
  sandboxFlags,
  startingPolicies,
} from "./csp.ts";
import { logError } from "./messaging.ts";
import { isLocalURL, loadPage } from "./page.ts";

export type Source = {
  url: string;
  origin: string;
  referrer: string;
  policies: Array<Policy> | null;
  self: string;
  sandbox: Sandbox;
};

export type Parent = { list: PolicyList; policies: Array<Policy> };

export type LoadRequest = {
  kind: "frame" | "popup";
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

export const engine: { address: () => string } = {
  address: () => "about:blank",
};

export function framedSchemes(): Array<string> {
  return Array.from(FRAMED_PROTOCOLS, (protocol) => protocol.slice(0, -1));
}

export function appOrigin(): string {
  return URL.parse(engine.address())?.origin ?? "null";
}

function isSameOrigin(one: string, other: string): boolean {
  return one !== "null" && one === other;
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
    `'${url.href}' isn't shown, because its Content-Security-Policy sandboxes it without 'allow-same-origin', and Nativium can't isolate a page in a new window yet.`,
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
  if (!isFramable(request, url, isRedirected))
    return { kind: "refused", url, isShown: true };
  const place = placeOf(url, sandbox);
  if (place !== "engine" && body != null) {
    console.warn(
      `A form wasn't sent to '${url.href}', because its data can't be carried to a page outside the app.`,
    );
    return { kind: "refused", url, isShown: false };
  }
  if (place === "outside") return { kind: place, url, sandbox };
  const inherited = inheritedFrom({ ...request, url });
  if (inherited != null && inherited.policies == null)
    return refused(
      url,
      true,
      `Refused to load a page from a ${url.protocol} URL, because the policies of the page that asked for it aren't known.`,
    );
  if (place === "isolated" && kind === "frame")
    return isolated({ ...request, url });
  if (place === "isolated")
    return NETWORK_PROTOCOLS.has(url.protocol)
      ? { kind: "outside", url, sandbox }
      : refused(
          url,
          false,
          `Not allowed to open a ${url.protocol} URL in a new window.`,
        );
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
): Promise<Verdict> {
  if (admitted != null) return admitted;
  const { url } = request;
  try {
    const page = await loadPage(url, request.body, (next, body) =>
      admit({ ...request, body }, next, true),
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
