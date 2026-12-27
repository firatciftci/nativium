import type { SNElement } from "#renderer";
import type { Event } from "#web/events";
import { nativeHost } from "#connection";
import { document, onFlush } from "#renderer";
import {
  AbortController as EngineAbortController,
  invokeOn,
} from "#web/events";
import { dropAnswer, setUserAgentHeader, siteData } from "#web/fetch";
import { canStartAtOnce, isAppAnswer, prerenderTarget } from "#web/load";
import { part } from "#web/parts";
import Storage from "#web/storage.native";
import { sourceOf as initiatorOf } from "./csp.ts";

type Eagerness = "immediate" | "eager" | "moderate" | "conservative";
type Link = SNElement & { href: string; referrerPolicy: string };
type Rule = {
  urls: Array<string>;
  where: ((link: Link) => boolean) | null;
  eagerness: Eagerness;
  tag: string | null;
  policy: ReferrerPolicy;
  isPrerender: boolean;
};
type Stored = {
  time: number;
  status: number;
  statusText: string;
  headers: Array<[string, string]>;
  body: string;
};
type Started = { eagerness: Eagerness; abort: AbortController };
type Prerender = {
  eagerness: Eagerness;
  stopper: EngineAbortController;
  shown: string | null;
};
type Target = {
  url: (page: URL) => URL;
  fetch: typeof fetch;
  types: Array<string>;
};

const NAMESPACE = "nativium:speculation";
const LIFETIME = 600_000;
const EAGERNESS = new Set(["immediate", "eager", "moderate", "conservative"]);
const RULE_KEYS = new Set([
  "source",
  "urls",
  "where",
  "requires",
  "target_hint",
  "referrer_policy",
  "relative_to",
  "eagerness",
  "expects_no_vary_search",
  "tag",
]);
const POLICIES = new Set<unknown>([
  "",
  "no-referrer",
  "no-referrer-when-downgrade",
  "same-origin",
  "origin",
  "strict-origin",
  "origin-when-cross-origin",
  "strict-origin-when-cross-origin",
  "unsafe-url",
]);

function isPolicy(value: unknown): value is ReferrerPolicy {
  return typeof value === "string" && POLICIES.has(value);
}
const LIMITS: Record<Eagerness, number> = {
  immediate: 50,
  eager: 6,
  moderate: 6,
  conservative: 2,
};
const LINKS = "a[href], area[href]";

const ruleSets = new Map<SNElement, Array<Rule>>();
const started = new Map<string, Started>();
const prerendered = new Map<string, Prerender>();
const PRERENDER_IMMEDIATE = 10;
const PRERENDER_OTHERS = 2;
const state: {
  target: Target | null;
  pointerY: number | null;
  timers: Array<ReturnType<typeof setTimeout>>;
  candidates: string;
  isWatching: boolean;
} = {
  target: null,
  pointerY: null,
  timers: [],
  candidates: "",
  isWatching: false,
};

const inherited = new Map<string, Stored>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

function strings(value: unknown): Array<unknown> {
  return Array.isArray(value) ? value : [value];
}

function predicate(value: unknown, base: string): (link: Link) => boolean {
  if (!isRecord(value))
    throw new TypeError("A document rule predicate must be an object.");
  const keys = Object.keys(value).filter((key) => key !== "relative_to");
  const [key] = keys;
  if (key == null || keys.length !== 1)
    throw new TypeError(
      "A document rule predicate must have exactly one condition.",
    );
  const operand = value[key];
  if (key === "and" || key === "or") {
    if (!Array.isArray(operand))
      throw new TypeError(`"${key}" must be an array.`);
    const parts = operand.map((each) => predicate(each, base));
    return key === "and"
      ? (link) => parts.every((each) => each(link))
      : (link) => parts.some((each) => each(link));
  }
  if (key === "not") {
    const isMatch = predicate(operand, base);
    return (link) => !isMatch(link);
  }
  if (key === "href_matches") {
    const patterns = strings(operand).map((pattern) => {
      if (typeof pattern === "string")
        return new (part("urlpattern").URLPattern)(pattern, base);
      if (isRecord(pattern))
        return new (part("urlpattern").URLPattern)({
          baseURL: base,
          ...pattern,
        });
      throw new TypeError('"href_matches" takes strings or objects.');
    });
    return (link) => patterns.some((pattern) => pattern.test(link.href));
  }
  if (key === "selector_matches") {
    const selectors = strings(operand).map((selector) => {
      if (typeof selector !== "string")
        throw new TypeError('"selector_matches" takes strings.');
      document.querySelector(selector);
      return selector;
    });
    return (link) => selectors.some((selector) => link.matches(selector));
  }
  throw new TypeError(`"${key}" is not a document rule predicate.`);
}

function sourceOf(value: Record<string, unknown>): unknown {
  if (value.source != null) return value.source;
  if (value.urls != null && value.where == null) return "list";
  return value.where != null && value.urls == null ? "document" : null;
}

function eagernessOf(
  value: Record<string, unknown>,
  source: unknown,
): Eagerness {
  const eagerness =
    value.eagerness ?? (source === "list" ? "immediate" : "conservative");
  if (typeof eagerness !== "string" || !EAGERNESS.has(eagerness))
    throw new TypeError("A rule has an invalid eagerness.");
  return eagerness as Eagerness;
}

function listURLs(value: Record<string, unknown>, base: string): Array<string> {
  if (value.where != null || !Array.isArray(value.urls))
    throw new TypeError('A list rule needs a "urls" array.');
  const urls: Array<string> = [];
  for (const url of value.urls) {
    if (typeof url !== "string")
      throw new TypeError('"urls" must hold strings.');
    const parsed = URL.parse(url, base);
    if (parsed != null) urls.push(parsed.href);
  }
  return urls;
}

function tagOf(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value !== "string" || !/^[\u{20}-\u{7E}]*$/u.test(value))
    throw new TypeError("A tag must be a string of printable ASCII.");
  return value;
}

function parseRule(value: unknown, base: string, setTag: string | null): Rule {
  if (!isRecord(value)) throw new TypeError("A rule must be an object.");
  for (const key of Object.keys(value))
    if (!RULE_KEYS.has(key)) throw new TypeError(`"${key}" is not a rule key.`);
  const source = sourceOf(value);
  const tag = tagOf(value.tag) ?? setTag;
  const eagerness = eagernessOf(value, source);
  const policy = value.referrer_policy ?? "";
  if (!isPolicy(policy))
    throw new TypeError("A rule has an invalid referrer policy.");
  if (source === "list")
    return {
      urls: listURLs(value, base),
      where: null,
      eagerness,
      tag,
      policy,
      isPrerender: false,
    };
  if (source === "document" && value.urls == null)
    return {
      urls: [],
      where: predicate(value.where ?? { and: [] }, base),
      eagerness,
      tag,
      policy,
      isPrerender: false,
    };
  throw new TypeError("A rule must be a list rule or a document rule.");
}

function rulesIn(
  list: unknown,
  key: string,
  base: string,
  setTag: string | null,
): Array<Rule> {
  if (list == null) return [];
  if (!Array.isArray(list)) {
    console.warn(`Speculation rules "${key}" must be an array.`);
    return [];
  }
  const rules: Array<Rule> = [];
  for (const value of list) {
    try {
      const rule = parseRule(value, base, setTag);
      if (key === "prefetch") rules.push(rule);
      else if (nativeHost()?.prerender != null)
        rules.push({ ...rule, isPrerender: true });
    } catch (error) {
      console.warn(`A speculation rule was ignored: ${String(error)}`);
    }
  }
  return rules;
}

function parseRules(text: string, base: string): Array<Rule> {
  let parsed: Record<string, unknown>;
  let setTag: string | null;
  try {
    const value: unknown = JSON.parse(text);
    if (!isRecord(value))
      throw new TypeError("Speculation rules must be a JSON object.");
    parsed = value;
    setTag = tagOf(value.tag);
  } catch (error) {
    console.warn(`Speculation rules were ignored: ${String(error)}`);
    return [];
  }
  return ["prefetch", "prerender"].flatMap((key) =>
    rulesIn(parsed[key], key, base, setTag),
  );
}

function isEligible(href: string): boolean {
  const url = URL.parse(href);
  if (url == null || (url.protocol !== "http:" && url.protocol !== "https:"))
    return false;
  const current = new URL(location.href);
  if (url.origin !== current.origin) return false;
  url.hash = "";
  current.hash = "";
  return url.href !== current.href;
}

export function prerenderedAt(href: string): string | null {
  return prerendered.get(href)?.shown ?? null;
}

function stopPrerender(page: Prerender): void {
  page.stopper.abort();
  if (page.shown != null) nativeHost()?.cancelPrerender?.(page.shown);
  page.shown = null;
}

function cancelPrerender(href: string): void {
  for (const [asked, page] of prerendered)
    if (asked === href || page.shown === href) {
      prerendered.delete(asked);
      stopPrerender(page);
    }
}

function startPrerender(page: Prerender, { href }: URL): void {
  page.shown = href;
  nativeHost()?.prerender?.(href);
}

function prerender(href: string, eagerness: Eagerness): void {
  if (prerendered.has(href) || !isEligible(href)) return;
  const isImmediate = eagerness === "immediate";
  const same = [...prerendered].filter(
    ([, page]) => (page.eagerness === "immediate") === isImmediate,
  );
  const limit = isImmediate ? PRERENDER_IMMEDIATE : PRERENDER_OTHERS;
  if (same.length >= limit) {
    if (isImmediate || same[0] == null) return;
    cancelPrerender(same[0][0]);
  }
  const page: Prerender = {
    eagerness,
    stopper: new EngineAbortController(),
    shown: null,
  };
  prerendered.set(href, page);
  const url = new URL(href);
  if (canStartAtOnce(url)) {
    startPrerender(page, url);
    return;
  }
  void (async () => {
    const { signal } = page.stopper;
    const target = await prerenderTarget(url, initiatorOf(document), signal);
    if (target != null && !signal.aborted) startPrerender(page, target);
  })();
}

function cancel(href: string): void {
  started.get(href)?.abort.abort();
  started.delete(href);
  if (Storage.supported && state.target != null)
    Storage.setSession(NAMESPACE, state.target.url(new URL(href)).href, null);
}

export function dropPrerendered(target: string | null = null): void {
  for (const [href, page] of prerendered) {
    if (target != null && target !== href && target !== page.shown) continue;
    stopPrerender(page);
    if (page.eagerness !== "immediate") prerendered.delete(href);
  }
}

export function dropPrefetched(): void {
  for (const [href, { abort, eagerness }] of started) {
    abort.abort();
    if (eagerness !== "immediate") started.delete(href);
  }
  if (Storage.supported) Storage.clearSession(NAMESPACE);
}

siteData.clear = (types) => {
  const hasType = (type: string): boolean =>
    [type, "cache", "*"].some((each) => types.includes(`"${each}"`));
  if (hasType("prerenderCache")) dropPrerendered();
  if (hasType("prefetchCache")) dropPrefetched();
  if (
    ['"*"', '"cache"', '"cookies"', '"storage"'].some((type) =>
      types.includes(type),
    )
  )
    console.warn(
      "Clear-Site-Data drops only prerendered and prefetched pages in the app. Its cookies, storage, and cache stay.",
    );
};

function prefetch(
  href: string,
  { eagerness, tag, policy, isPrerender }: Rule,
  link: Link | null = null,
): void {
  if (isPrerender) {
    prerender(href, eagerness);
    return;
  }
  const { target } = state;
  if (target == null || started.has(href) || !isEligible(href)) return;
  const same = [...started].filter(
    ([, entry]) => entry.eagerness === eagerness,
  );
  if (same.length >= LIMITS[eagerness] && same[0] != null) cancel(same[0][0]);
  const abort = new AbortController();
  started.set(href, { eagerness, abort });
  const key = target.url(new URL(href)).href;
  const linkPolicy = isPolicy(link?.referrerPolicy) ? link.referrerPolicy : "";
  void (async () => {
    const request = new Request(key, {
      referrerPolicy: policy || linkPolicy,
      signal: abort.signal,
    });
    setUserAgentHeader(request, "sec-purpose", "prefetch");
    setUserAgentHeader(
      request,
      "sec-speculation-tags",
      tag == null ? "null" : JSON.stringify(tag),
    );
    const response = await target.fetch(request);
    if (!isAppAnswer(response, target.types)) {
      dropAnswer(response);
      return;
    }
    const body = await response.text();
    if (abort.signal.aborted || !Storage.supported) return;
    const stored: Stored = {
      time: Date.now(),
      status: response.status,
      statusText: response.statusText,
      headers: [...response.headers],
      body,
    };
    Storage.setSession(NAMESPACE, key, JSON.stringify(stored));
  })().catch(() => {});
}

function links(): Array<Link> {
  return [...document.querySelectorAll(LINKS)] as Array<Link>;
}

function rulesFor(link: Link, eagerness: Eagerness): Array<Rule> {
  return [...ruleSets.values()]
    .flat()
    .filter(
      (rule) =>
        rule.eagerness === eagerness &&
        (rule.where == null ? rule.urls.includes(link.href) : rule.where(link)),
    );
}

function ruleFor(link: Link, eagerness: Eagerness): Rule | null {
  return rulesFor(link, eagerness)[0] ?? null;
}

function didStart(link: Link, eagerness: Eagerness): boolean {
  const rules = rulesFor(link, eagerness);
  for (const rule of rules) prefetch(link.href, rule, link);
  return rules.length > 0;
}

function isInViewport(link: Link): boolean {
  const box = link.getBoundingClientRect();
  return (
    box.width > 0 &&
    box.height > 0 &&
    box.bottom > 0 &&
    box.top < innerHeight &&
    box.right > 0 &&
    box.left < innerWidth
  );
}

function later(delay: number, run: () => void): void {
  state.timers.push(
    setTimeout(() => {
      if (ruleSets.size > 0) run();
    }, delay),
  );
}

function moderateTarget(pointerY: number): Link | null {
  const visible = links().filter(
    (link) => ruleFor(link, "moderate") != null && isInViewport(link),
  );
  const area = (link: Link): number => {
    const box = link.getBoundingClientRect();
    return box.width * box.height;
  };
  const largest = Math.max(0, ...visible.map((link) => area(link)));
  let nearest: Link | null = null;
  let distance = Infinity;
  for (const link of visible) {
    const box = link.getBoundingClientRect();
    const gap = Math.abs(box.top + box.height / 2 - pointerY);
    if (!(area(link) * 2 >= largest && gap < distance)) {
      continue;
    }

    nearest = link;
    distance = gap;
  }
  return nearest;
}

function watchViewport(): void {
  for (const timer of state.timers) clearTimeout(timer);
  state.timers = [];
  later(50, () => {
    for (const link of links()) if (isInViewport(link)) didStart(link, "eager");
  });
  later(500, () => {
    if (state.pointerY == null) return;
    const link = moderateTarget(state.pointerY);
    if (link != null) didStart(link, "moderate");
  });
}

function pressed(event: Event): void {
  const y: unknown = Reflect.get(event, "clientY");
  if (typeof y === "number" && event.type === "pointerdown") state.pointerY = y;
  const target = event.target as SNElement | null;
  const link = (
    target == null ? null : invokeOn(target, "closest", LINKS)
  ) as Link | null;
  if (link == null) return;
  for (const eagerness of ["eager", "moderate", "conservative"] as const)
    if (didStart(link, eagerness)) return;
}

function startImmediate(rule: Rule, page: Array<Link>): void {
  if (rule.eagerness !== "immediate") return;
  for (const url of rule.urls) prefetch(url, rule);
  const { where } = rule;
  if (where != null)
    for (const link of page) if (where(link)) prefetch(link.href, rule, link);
}

function candidatesOf(page: Array<Link>): Set<string> {
  const candidates = new Set<string>();
  for (const rules of ruleSets.values())
    for (const rule of rules) {
      for (const url of rule.urls) candidates.add(url);
      startImmediate(rule, page);
    }
  for (const link of page)
    for (const eagerness of EAGERNESS)
      if (ruleFor(link, eagerness as Eagerness) != null)
        candidates.add(link.href);
  return candidates;
}

function update(): void {
  for (const script of ruleSets.keys())
    if (!script.isConnected) ruleSets.delete(script);
  const candidates = candidatesOf(links());
  for (const href of started.keys()) if (!candidates.has(href)) cancel(href);
  for (const href of prerendered.keys())
    if (!candidates.has(href)) cancelPrerender(href);
  const key = [...candidates].join(" ");
  if (key === state.candidates) return;
  state.candidates = key;
  watchViewport();
}

export function addSpeculationRules(script: SNElement, text: string): void {
  ruleSets.set(script, parseRules(text, document.baseURI));
  if (!state.isWatching) {
    state.isWatching = true;
    document.addEventListener("pointerdown", pressed, { capture: true });
    document.addEventListener("touchstart", pressed, { capture: true });
    document.addEventListener("scrollend", watchViewport, { capture: true });
    onFlush(() => {
      if (ruleSets.size > 0) update();
    });
  }
  update();
}

export function setPrefetchTarget(target: Target): void {
  state.target = target;
  if (!Storage.supported) return;
  const stored = Object.entries(Storage.session(NAMESPACE));
  for (const [key, value] of stored)
    inherited.set(key, JSON.parse(value) as Stored);
  Storage.clearSession(NAMESPACE);
}

export function takePrefetch(key: string): Response | null {
  const stored = inherited.get(key);
  inherited.delete(key);
  if (stored == null || Date.now() - stored.time > LIFETIME) return null;
  return new Response(stored.body, {
    status: stored.status,
    statusText: stored.statusText,
    headers: stored.headers,
  });
}

export function dropPrefetches(): void {
  inherited.clear();
}
