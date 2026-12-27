import type { FormPost } from "@nativium/core/internal/navigation";
import { serverData } from "@nativium/core/integration";
import {
  didShowServerPage,
  dropPrefetches,
  handleFormPosts,
  isAppAnswer,
} from "@nativium/core/internal/navigation";
import type { Attributes, Template } from "./template.ts";
import {
  DATA_TYPES,
  dataURL,
  isData,
  pageOf,
  servePrefetches,
} from "./data.ts";

type Payload = {
  base: string;
  assets?: string;
  version: string;
  appDir: string;
  shared: Array<string>;
  template: Template;
};
type Env = Record<string, string>;
type ActionResult =
  | { type: "success" | "failure"; status: number; data?: unknown }
  | { type: "redirect"; status: number; location: string }
  | { type: "error"; status?: number; error: unknown };
type Client = {
  goto: (url: string) => Promise<void>;
  invalidateAll: () => Promise<void>;
  applyAction: (result: ActionResult) => Promise<void>;
  apply_action_navigation: (
    location: string,
    result: ActionResult,
    shouldRefreshAll: boolean,
  ) => Promise<void>;
  handle_error: (
    error: unknown,
    event: { params: Record<string, string>; route: { id: null }; url: URL },
  ) => Promise<unknown>;
};
type State = { notify_version: (version: string | null) => void };
type Forms = { deserialize: (text: string) => unknown };
type App = {
  dictionary: Record<string, unknown>;
  hooks: {
    reroute: (event: {
      url: URL;
      fetch: typeof fetch;
    }) => string | void | Promise<string | void>;
  };
};
type Parser = {
  parse_routes: (
    app: App,
  ) => Array<{ id: string; exec: (path: string) => unknown }>;
};
export type Kit = {
  init: (payload: Payload) => void;
  start: (app: App, target: unknown) => Promise<void>;
  app: () => Promise<App>;
  parse: () => Promise<Parser>;
  client: () => Promise<Client>;
  state: () => Promise<State>;
  forms: () => Promise<Forms>;
};

const ROUTE_MISSING = "navigation_route_missing";
const RESULTS = new Set(["success", "failure", "redirect", "error"]);

const ENTRY = /(?:([A-Z_$][\w$]*)|("(?:[^"\\]|\\.)*")):("(?:[^"\\]|\\.)*")/gi;

function assign(element: HTMLElement, attributes: Attributes): HTMLElement {
  for (const [name, value] of Object.entries(attributes))
    element.setAttribute(name, value);
  return element;
}

async function publicEnv({ base, appDir }: Payload): Promise<Env> {
  const env: Env = {};
  try {
    const response = await fetch(`${base}/${appDir}/env.js`);
    if (!isAppAnswer(response)) return env;
    const source = await response.text();
    for (const [, name, quoted = '""', value = '""'] of source.matchAll(ENTRY))
      env[name ?? (JSON.parse(quoted) as string)] = JSON.parse(value) as string;
  } catch {}
  return env;
}

function isActionResult(value: unknown): value is ActionResult {
  return (
    value != null &&
    typeof value === "object" &&
    "type" in value &&
    RESULTS.has(String(value.type))
  );
}

async function post(
  { enctype, send }: FormPost,
  forms: Forms,
  state: State,
): Promise<ActionResult | string | null> {
  const headers = new Headers({
    accept: "application/json",
    "x-sveltekit-action": "true",
  });
  if (enctype !== "multipart/form-data")
    headers.set(
      "content-type",
      enctype === "text/plain" ? enctype : "application/x-www-form-urlencoded",
    );
  const sent = await send(async (url, init) =>
    fetch(url, {
      ...init,
      ...(init.method === "POST" && { headers }),
      cache: "no-store",
    }),
  );
  if (sent == null) return null;
  const { url, response, isRedirected } = sent;
  if (response == null)
    return { type: "redirect", status: 303, location: url.href };
  state.notify_version(response.headers.get("x-sveltekit-version"));
  const text = await response.text();
  let parsed: unknown;
  try {
    parsed = forms.deserialize(text);
  } catch {}
  if (isActionResult(parsed)) {
    if (parsed.type === "error" || parsed.type === "failure")
      parsed.status = response.status;
    return parsed;
  }
  if (isRedirected)
    return { type: "redirect", status: 303, location: url.href };
  if (response.ok) return url.href;
  const isMessage =
    parsed != null &&
    typeof parsed === "object" &&
    "message" in parsed &&
    typeof parsed.message === "string";
  return {
    type: "error",
    status: response.status,
    error: isMessage ? parsed : { message: response.statusText },
  };
}

async function submit(form: FormPost, kit: Kit): Promise<void> {
  const [client, state, forms] = await Promise.all([
    kit.client(),
    kit.state(),
    kit.forms(),
  ]);
  let result: ActionResult | string | null;
  try {
    result = await post(form, forms, state);
  } catch (error) {
    result = {
      type: "error",
      error: await client.handle_error(error, {
        params: {},
        route: { id: null },
        url: new URL(location.href),
      }),
    };
  }
  if (result == null) return;
  if (typeof result === "string") {
    location.assign(result);
    return;
  }
  if (result.type === "redirect") {
    await client.applyAction(result);
    return;
  }
  if (result.type === "success") form.form.reset();
  await client.apply_action_navigation(
    form.action.href,
    result,
    result.type === "success",
  );
}

async function routeAt(
  url: URL,
  kit: Kit,
  { base, shared }: Payload,
): Promise<string | null> {
  if (url.pathname !== base && !url.pathname.startsWith(`${base}/`))
    return null;
  const app = await kit.app();
  const { parse_routes: parse } = await kit.parse();
  const pathname =
    (await app.hooks.reroute({ url: new URL(url), fetch })) ?? url.pathname;
  const path = pathname
    .slice(base.length)
    .split("%25")
    .map((part) => decodeURI(part))
    .join("%25");
  const id = parse(app).find((route) => route.exec(path || "/") != null)?.id;
  if (id == null) return null;
  return shared.includes(id) ? `${id}/[...server]` : id;
}

const universalLoad = { isAsking: false };

function askInLoad<Result>(ask: () => Result): Result {
  universalLoad.isAsking = true;
  try {
    return ask();
  } finally {
    universalLoad.isAsking = false;
  }
}

function isPlain(headers: Headers): boolean {
  for (const name of headers.keys()) if (name !== "accept") return false;
  return true;
}

export async function startKit(kit: Kit, payload: Payload): Promise<void> {
  servePrefetches();
  Object.assign(globalThis, { __nativium_kit_load: askInLoad });
  const ready = Promise.withResolvers<void>();
  const folder = `${payload.base}/${payload.appDir}`;
  const isEnv = ({ pathname }: URL): boolean => pathname === `${folder}/env.js`;
  serverData({
    match: (url, headers) =>
      isData(url) ||
      isEnv(url) ||
      url.pathname.startsWith(`${folder}/remote/`) ||
      (universalLoad.isAsking && isPlain(headers)),
    isForEveryone: isEnv,
    types: DATA_TYPES,
    pages: async () => {
      const { dictionary } = await kit.app();
      return Object.keys(dictionary).map((id) => pageOf(id, payload.base));
    },
    pageData: (page) => dataURL(page).pathname,
    version: payload.version,
    refresh: async () => {
      await ready.promise;
      const client = await kit.client();
      await client.invalidateAll();
    },
  });
  let preparing: Promise<void> | null = null;
  const prepare = async (): Promise<void> => {
    const env = { ...payload, env: await publicEnv(payload) };
    Object.assign(globalThis, { __nativium_kit: env });
    kit.init(env);
  };
  const pageAt = async (url: URL): Promise<string | null> => {
    preparing ??= prepare();
    await preparing;
    return routeAt(url, kit, payload);
  };
  if (await didShowServerPage("__sveltekit_", pageAt)) return;
  preparing ??= prepare();
  await preparing;
  const { template } = payload;
  assign(document.documentElement, template.html);
  assign(document.body, template.body);
  const target = assign(
    document.createElement(template.target?.tag ?? "div"),
    template.target?.attributes ?? { style: "display: contents" },
  );
  document.body.append(target);
  handleFormPosts((form) =>
    form.action.origin === location.origin ? { done: submit(form, kit) } : null,
  );
  await kit.start(await kit.app(), target);
  dropPrefetches();
  ready.resolve();
  const { goto } = await kit.client();
  Object.assign(globalThis, {
    __nativium_router: {
      goto: async (url: string): Promise<boolean> => {
        try {
          await goto(url);
          return true;
        } catch (error) {
          if (error instanceof Error && error.message.includes(ROUTE_MISSING))
            return false;
          throw error;
        }
      },
    },
  });
}
