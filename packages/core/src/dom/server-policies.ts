import type { PagePolicies, Recorded } from "#routes";
import type { DeclaredPolicy, Policy } from "#web/csp";
import { nativeHost } from "#connection";
import { bundledRoutes } from "#routes";
import { declaredPolicies } from "#web/csp";
import { storedRecords } from "#web/engine-records";
import { askForPolicies } from "#web/load";
import { toBase64 } from "#web/notification-objects";
import { essenceOf, servedPolicies } from "#web/page";
import { isDeclared, servePolicies } from "./csp.ts";

type Served = Array<DeclaredPolicy>;
type Kept = { id: string; pages: Record<string, Served> };
type NonceAt = (index: number, nonce: string) => string | null;

const KEY = "nativium:policies";
const LIMIT = 50;
const BATCH = 8;
const NONCE_LENGTH = 18;
const REPLACEABLE_LENGTH = 16;
const NONCE = /'nonce-([\w+/-]+={0,2})'/giu;
const PLACEHOLDER = /^recorded-(\d+)$/u;
const fresh: Array<string> = [];
const running: {
  policies: Served | null;
  isStarted: boolean;
  isAnswered: boolean;
} = { policies: null, isStarted: false, isAnswered: false };
const stored: { value: Kept | null } = { value: null };

function named(page: string): string {
  return page.length > 1 && page.endsWith("/") ? page.slice(0, -1) : page;
}

function randomNonce(): string {
  const bytes = nativeHost()?.randomBytes?.(NONCE_LENGTH);
  return toBase64(
    bytes == null
      ? crypto.getRandomValues(new Uint8Array(NONCE_LENGTH))
      : new Uint8Array(bytes),
  );
}

function freshNonce(index: number): string {
  fresh[index] ??= randomNonce();
  return fresh[index];
}

function noncesOf(policies: Served): Array<string> {
  return [
    ...new Set(
      policies.flatMap(({ text }) =>
        [...text.matchAll(NONCE)].map(([, nonce = ""]) => nonce),
      ),
    ),
  ];
}

function withNonces(policies: Served, nonceAt: NonceAt): Served {
  const nonces = noncesOf(policies);
  return policies.map((policy) => ({
    ...policy,
    text: policy.text.replaceAll(NONCE, (source, nonce: string) => {
      const next = nonceAt(nonces.indexOf(nonce), nonce);
      return next == null ? source : `'nonce-${next}'`;
    }),
  }));
}

function placeOf(nonce: string): number {
  return Number(PLACEHOLDER.exec(nonce)?.[1] ?? -1);
}

function withoutNonces(policies: Served): Served {
  return withNonces(policies, (index) => `recorded-${index}`);
}

function isSame(one: Served, other: Served): boolean {
  return (
    JSON.stringify(withoutNonces(one)) === JSON.stringify(withoutNonces(other))
  );
}

export function renewed(recorded: Recorded): Recorded {
  const headers = new Headers(recorded.headers);
  const isPage = essenceOf(headers.get("content-type") ?? "") === "text/html";
  const nonces = noncesOf(servedPolicies(headers, isPage ? recorded.body : ""));
  if (nonces.length === 0) return recorded;
  const renew = (text: string): string => {
    let out = text;
    for (const [index, nonce] of nonces.entries()) {
      const next = freshNonce(index);
      out = out.replaceAll(
        nonce.length < REPLACEABLE_LENGTH ? `'nonce-${nonce}'` : nonce,
        () => (nonce.length < REPLACEABLE_LENGTH ? `'nonce-${next}'` : next),
      );
    }
    return out;
  };
  return {
    ...recorded,
    headers: recorded.headers.map(([name, value]) => [name, renew(value)]),
    body: renew(recorded.body),
  };
}

function kept(): Kept {
  if (stored.value != null) return stored.value;
  const id = bundledRoutes()?.id ?? "";
  stored.value = { id, pages: {} };
  try {
    const found = JSON.parse(storedRecords()[KEY] ?? "null") as Kept | null;
    if (found?.id === id) stored.value = found;
  } catch {}
  return stored.value;
}

function recordedPolicies(page: string): Served | null {
  return (
    bundledRoutes()?.policies?.pages.find(({ names }) =>
      names.includes(named(page)),
    )?.policies ?? null
  );
}

function knownPolicies(page: string): Served {
  return kept().pages[named(page)] ?? recordedPolicies(page) ?? [];
}

function keep(page: string, served: Served): void {
  if (isSame(knownPolicies(page), served)) return;
  const { id, pages } = kept();
  const name = named(page);
  const others = Object.entries(pages).filter(([other]) => other !== name);
  stored.value = {
    id,
    pages: Object.fromEntries([
      ...others.slice(1 - LIMIT),
      [name, withoutNonces(served)],
    ]),
  };
  nativeHost()?.cache?.set(KEY, JSON.stringify(stored.value));
}

export function holdTo(policies: Served): void {
  running.policies = withNonces(policies, (_, nonce) => {
    const place = placeOf(nonce);
    return place === -1 ? null : freshNonce(place);
  });
  servePolicies(declaredPolicies(running.policies));
}

export function startPolicies(address: string, carried: Served | null): void {
  if (running.isStarted) return;
  running.isStarted = true;
  const first = bundledRoutes()?.policies?.first ?? "/";
  const page = address === "/" ? first : address;
  if (carried != null) keep(page, carried);
  const policies = carried ?? knownPolicies(page);
  if (policies.length > 0) holdTo(policies);
}

function ofHeaders(policies: Served): Served {
  return policies.filter(({ isMeta }) => isMeta !== true);
}

function isInData(known: Served): boolean {
  const data = bundledRoutes()?.policies?.data ?? null;
  return data != null && isSame(ofHeaders(known), data.policies);
}

export function isOnlyInPage(page: string): boolean {
  const known = recordedPolicies(page) ?? [];
  const isSent =
    bundledRoutes()?.policies?.data?.isSameAsPage === true && isInData(known);
  return known.length > (isSent ? ofHeaders(known).length : 0);
}

function fromData(page: string, headers: Headers): Served | null {
  const bundle = bundledRoutes();
  const data = bundle?.policies?.data ?? null;
  if (bundle == null || data?.isSameAsPage === false) return null;
  const served = servedPolicies(headers);
  const known = recordedPolicies(page);
  if (known == null) return data == null && served.length === 0 ? null : served;
  const metas = knownPolicies(page).filter(({ isMeta }) => isMeta === true);
  return isInData(known) ? [...served, ...metas] : null;
}

export function answerPolicies(page: string, headers: Headers): void {
  if (running.isAnswered) return;
  running.isAnswered = true;
  const served = fromData(page, headers);
  if (served == null) return;
  const nonces = noncesOf(ofHeaders(served));
  if (running.policies != null)
    holdTo(withNonces(running.policies, (index) => nonces[index] ?? null));
  else if ((kept().pages[named(page)] ?? served).length > 0)
    holdTo(withNonces(served, (_, nonce) => nonces[placeOf(nonce)] ?? null));
}

export function keepPolicies(page: string, headers: Headers): void {
  const served = fromData(page, headers);
  if (served != null) keep(page, served);
}

function dataPolicies(
  found: Map<string, Served>,
  pages: Array<string>,
  dataOf: (page: string) => Headers | null,
): PagePolicies["data"] {
  for (const page of pages) {
    const own = found.get(page);
    const headers = own == null ? null : dataOf(page);
    if (own == null || headers == null) continue;
    const policies = withoutNonces(servedPolicies(headers));
    return { policies, isSameAsPage: isSame(policies, ofHeaders(own)) };
  }
  return null;
}

export async function recordPolicies(
  pages: Array<string>,
  {
    page: first,
    hasData,
    dataOf,
  }: {
    page: string;
    hasData: boolean;
    dataOf: (page: string) => Headers | null;
  },
): Promise<{ policies: PagePolicies; unknown: Array<string> }> {
  const found = new Map<string, Served>();
  const addresses = new Map(
    [...pages, first].map((page) => [named(page), page]),
  );
  const names = [...new Set([named(first), ...addresses.keys()])];
  const waiting = [...addresses.values()];
  while (waiting.length > 0) {
    const answers = await Promise.all(
      waiting
        .splice(0, BATCH)
        .map(async (page) => askForPolicies(new URL(page, location.href))),
    );
    for (const answer of answers)
      if (answer != null)
        found.set(named(answer.page), withoutNonces(answer.policies));
  }
  const data = dataPolicies(found, names, dataOf);
  const isUsed = [...found.values(), data?.policies ?? []].some(
    ({ length }) => length > 0,
  );
  const groups = new Map<string, Array<string>>();
  if (isUsed || (hasData && data == null))
    for (const [page, policies] of found) {
      const text = JSON.stringify(policies);
      groups.set(text, [...(groups.get(text) ?? []), page]);
    }
  return {
    policies: {
      first: named(first),
      pages: [...groups].map(([text, names]) => ({
        names,
        policies: JSON.parse(text) as Served,
      })),
      data,
    },
    unknown: isUsed ? names.filter((page) => !found.has(page)) : [],
  };
}

export async function checkPolicies({
  url,
  hasParameters,
  hasData,
  headers,
}: {
  url: URL;
  hasParameters: boolean;
  hasData: boolean;
  headers: Headers;
}): Promise<void> {
  const page = url.pathname;
  const answer = await askForPolicies(url);
  if (answer == null || named(answer.page) !== named(page)) return;
  const [sent, given] = [answer.policies, servedPolicies(headers)].map(
    (policies) => declaredPolicies(withoutNonces(policies)),
  ) as [Array<Policy>, Array<Policy>];
  const isMissing = sent.some(
    (policy) =>
      !isDeclared(policy) && given.every(({ text }) => text !== policy.text),
  );
  if (!hasParameters || !isMissing) {
    keep(page, answer.policies);
    return;
  }
  const fix = hasData
    ? "Send the header with every answer, or set it in the Vite config, which always applies."
    : "Set the header in the Vite config, which always applies.";
  console.warn(
    `The server sends a Content-Security-Policy with the HTML of '${page}', but not with its data. A release build asks only for the data of a page with parameters, so the page runs without that policy. ${fix}`,
  );
}
