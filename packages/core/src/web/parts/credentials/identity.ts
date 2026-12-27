import { profile } from "#profile";
import { document, documentURL } from "#renderer";
import Credentials from "#web/credentials.native";
import { DOMException, userActivation } from "#web/events";
import {
  browserFetch,
  isTrustworthy,
  Request,
  setBrowserInitiated,
  setUserAgentHeader,
} from "#web/fetch";
import Native from "#web/identity.native";
import { idl, slotted } from "#web/idl";
import { KeyBuilder } from "#web/keys";
import { part } from "#web/parts";
import { hostDataStore } from "#web/storage";
import type { Dictionary } from "./credential.ts";
import { Credential, illegal, INTERNAL, Reader } from "./credential.ts";

const TOKEN_ERROR = "Error retrieving a token.";
const DISCONNECT_ERROR = "Error disconnecting account.";
const BUSY =
  "Only one navigator.credentials.get request may be outstanding at one time.";
const CONDITIONAL =
  "Conditional mediation is not supported for this credential type";
const QUIET_PERIOD = 10 * 60 * 1000;
const GOOGLE = "https://accounts.google.com";
const FIELDS = ["name", "email", "picture"] as const;
const STRINGS = {
  signin: "Sign in to {rp} with {idp}",
  signup: "Sign up to {rp} with {idp}",
  use: "Use {rp} with {idp}",
  continue: "Continue to {rp} with {idp}",
  continueAs: "Continue as {name}",
  disclosure: "{idp} will share your {fields} with this site to continue.",
  name: "name",
  email: "email address",
  picture: "profile picture",
  signedOut: "Because you're signed out of {idp}, sign in to continue.",
  signInButton: "Continue",
};

type Status = "logged-in" | "logged-out";
type Saved = {
  status: Record<string, Status>;
  shared: Array<string>;
  reauthn: Record<string, number>;
};
type Provider = {
  configURL: URL;
  clientId: string;
  nonce: string | null;
  params: unknown;
  fields: Array<string> | null;
  loginHint: string | null;
  domainHint: string | null;
};
type Account = {
  id: string;
  name: string;
  givenName: string;
  email: string;
  picture: string;
  isReturning: boolean;
  hasPermission: boolean;
};
type Config = {
  idp: string;
  accounts: URL;
  assertion: URL;
  login: URL;
  disconnect: URL | null;
  metadata: URL | null;
  branding: Dictionary;
};
type Loaded = {
  provider: Provider;
  config: Config;
  accounts: Array<Account>;
  wasLoggedIn: boolean;
};

function fail(message = TOKEN_ERROR): DOMException {
  return new DOMException(message, "NetworkError");
}

const KEY = new KeyBuilder().byte(0x60).string("fedcm").build();

function appOrigin(): string {
  try {
    return new URL(documentURL(document)).origin;
  } catch {
    return "null";
  }
}

async function saved(): Promise<Saved> {
  const empty: Saved = { status: {}, shared: [], reauthn: {} };
  const data = hostDataStore(appOrigin());
  const entries =
    data == null ? [] : await data.read(KEY, Uint8Array.of(...KEY, 0));
  const [entry] = entries;
  if (entry == null) return empty;
  return {
    ...empty,
    ...(JSON.parse(new TextDecoder().decode(entry[1])) as Partial<Saved>),
  };
}

async function save(change: (value: Saved) => void): Promise<void> {
  const value = await saved();
  change(value);
  await hostDataStore(appOrigin())?.write([
    {
      type: "put",
      key: KEY,
      value: new TextEncoder().encode(JSON.stringify(value)),
    },
  ]);
}

function siteOf(url: URL): string {
  return (
    part("domains").getDomain(url.hostname, { allowPrivateDomains: true }) ??
    url.hostname
  );
}

async function request(
  url: URL,
  init: { credentials: RequestCredentials; origin?: string },
): Promise<Dictionary> {
  const fetch = browserFetch.current;
  if (fetch == null) throw fail();
  const outgoing = new Request(url.href, {
    credentials: init.credentials,
    referrerPolicy: "no-referrer",
  });
  setBrowserInitiated(outgoing);
  setUserAgentHeader(outgoing, "accept", "application/json");
  setUserAgentHeader(outgoing, "sec-fetch-dest", "webidentity");
  if (init.origin != null) setUserAgentHeader(outgoing, "origin", init.origin);
  const response = await fetch(outgoing);
  if (!response.ok) throw fail();
  const body: unknown = await response.json();
  if (body == null || typeof body !== "object") throw fail();
  return body as Dictionary;
}

const QUERY_ESCAPES = new Set(' "#%&+;<=>[\\]^`{|}');

function escaped(value: string): string {
  let out = "";
  const bytes = new TextEncoder().encode(value);
  for (const byte of bytes) {
    const char = String.fromCodePoint(byte);
    if (byte === 0x20) out += "+";
    else if (byte < 0x20 || byte > 0x7e || QUERY_ESCAPES.has(char))
      out += `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
    else out += char;
  }
  return out;
}

async function post(
  url: URL,
  fields: Array<[string, string]>,
): Promise<Dictionary> {
  const body = fields
    .map(([name, value]) => `${name}=${escaped(value)}`)
    .join("&");
  const fetch = browserFetch.current;
  if (fetch == null) throw fail();
  const outgoing = new Request(url.href, {
    method: "POST",
    mode: "cors",
    credentials: "include",
    referrerPolicy: "no-referrer",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  setUserAgentHeader(outgoing, "accept", "application/json");
  setUserAgentHeader(outgoing, "sec-fetch-dest", "webidentity");
  const response = await fetch(outgoing);
  if (!response.ok) throw fail();
  const parsed: unknown = await response.json();
  return parsed != null && typeof parsed === "object"
    ? (parsed as Dictionary)
    : {};
}

function endpoint(config: Dictionary, name: string, base: URL): URL | null {
  const value = config[name];
  if (typeof value !== "string" || value === "") return null;
  const url = URL.parse(value, base);
  return url?.origin === base.origin ? url : null;
}

async function configOf(configURL: URL, rp: URL): Promise<Config> {
  const isSameSite = siteOf(configURL) === siteOf(rp);
  const wellKnown = new URL(
    `${configURL.protocol}//${siteOf(configURL)}${configURL.port === "" ? "" : `:${configURL.port}`}/.well-known/web-identity`,
  );
  const [known, config] = await Promise.all([
    isSameSite ? null : request(wellKnown, { credentials: "omit" }),
    request(configURL, { credentials: "omit" }),
  ]);
  const accounts = endpoint(config, "accounts_endpoint", configURL);
  const assertion = endpoint(config, "id_assertion_endpoint", configURL);
  const login = endpoint(config, "login_url", configURL);
  if (accounts == null || assertion == null || login == null) throw fail();
  if (known != null) {
    const urls = Array.isArray(known.provider_urls)
      ? known.provider_urls.map(String)
      : [];
    const isMatches =
      typeof known.accounts_endpoint === "string" &&
      typeof known.login_url === "string"
        ? URL.parse(known.accounts_endpoint, wellKnown)?.href ===
            accounts.href &&
          URL.parse(known.login_url, wellKnown)?.href === login.href
        : urls.includes(configURL.href);
    if (!isMatches) throw fail();
  }
  const branding = config.branding;
  return {
    idp: siteOf(configURL),
    accounts,
    assertion,
    login,
    disconnect: endpoint(config, "disconnect_endpoint", configURL),
    metadata: endpoint(config, "client_metadata_endpoint", configURL),
    branding:
      branding != null && typeof branding === "object"
        ? (branding as Dictionary)
        : {},
  };
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function hints(value: unknown): Array<string> {
  return Array.isArray(value) ? value.map(String) : [];
}

async function orElse<T, F>(work: Promise<T>, fallback: F): Promise<T | F> {
  try {
    return await work;
  } catch {
    return fallback;
  }
}

function isHinted(entry: Dictionary, provider: Provider): boolean {
  const { loginHint, domainHint } = provider;
  if (loginHint != null && !hints(entry.login_hints).includes(loginHint))
    return false;
  if (domainHint == null) return true;
  const domains = hints(entry.domain_hints);
  return domainHint === "any"
    ? domains.length > 0
    : domains.includes(domainHint);
}

function accountOf(
  raw: unknown,
  provider: Provider,
  shared: Set<string>,
  rp: string,
): Account | null {
  if (raw == null || typeof raw !== "object") return null;
  const entry = raw as Dictionary;
  const id = textOf(entry.id);
  const name = textOf(entry.name);
  if (id === "" || name === "" || !isHinted(entry, provider)) return null;
  const approved = entry.approved_clients;
  const hasPermission = shared.has(`${rp}|${provider.configURL.origin}|${id}`);
  return {
    id,
    name,
    givenName: textOf(entry.given_name),
    email: textOf(entry.email),
    picture: textOf(entry.picture),
    isReturning: Array.isArray(approved)
      ? approved.map(String).includes(provider.clientId)
      : hasPermission,
    hasPermission,
  };
}

async function accountsOf(
  provider: Provider,
  config: Config,
  rp: string,
): Promise<Array<Account>> {
  const body = await request(config.accounts, { credentials: "include" });
  const stored = await saved();
  const shared = new Set(stored.shared);
  const list: Array<unknown> = Array.isArray(body.accounts)
    ? body.accounts
    : [];
  return list
    .map((raw) => accountOf(raw, provider, shared, rp))
    .filter((account) => account != null);
}

async function load(
  provider: Provider,
  rp: URL,
  mode: string,
): Promise<Loaded | null> {
  const idp = provider.configURL.origin;
  const stored = await saved();
  const status = stored.status[idp];
  if (status === "logged-out" && mode !== "active") return null;
  const config = await configOf(provider.configURL, rp);
  if (status === "logged-out")
    return { provider, config, accounts: [], wasLoggedIn: false };
  const accounts = await orElse(accountsOf(provider, config, rp.origin), []);
  if (
    config.metadata != null &&
    accounts.some((account) => !account.isReturning)
  )
    await orElse(
      request(
        new URL(
          `?client_id=${encodeURIComponent(provider.clientId)}`,
          config.metadata,
        ),
        { credentials: "omit", origin: rp.origin },
      ),
      null,
    );
  if (accounts.length === 0)
    await save((value) => {
      value.status[idp] = "logged-out";
    });
  return { provider, config, accounts, wasLoggedIn: status === "logged-in" };
}

function filled(template: string, values: Record<string, string>): string {
  return template.replaceAll(
    /\{(\w+)\}/g,
    (_, key: string) => values[key] ?? "",
  );
}

function listed(items: Array<string>): string {
  if (items.length < 3) return items.join(" and ");
  return `${items.slice(0, -1).join(", ")}, and ${items.at(-1) ?? ""}`;
}

function fieldsOf(provider: Provider): Array<string> {
  return provider.fields == null
    ? [...FIELDS]
    : FIELDS.filter((field) => provider.fields?.includes(field));
}

function buttonOf(accounts: Array<Account>): string {
  const [only] = accounts;
  if (only == null || accounts.length !== 1) return "";
  return filled(STRINGS.continueAs, {
    name: only.givenName === "" ? only.name : only.givenName,
  });
}

function sheetOf(loaded: Loaded, rp: URL, context: string): string {
  const values = { rp: siteOf(rp), idp: loaded.config.idp };
  const titles: Record<string, string> = STRINGS;
  const { accounts } = loaded;
  const shown = fieldsOf(loaded.provider);
  const isEmpty = accounts.length === 0;
  const isDisclosed =
    shown.length > 0 && accounts.some((account) => !account.isReturning);
  return JSON.stringify({
    title: filled(titles[context] ?? STRINGS.signin, values),
    accounts: accounts.map((account) => ({
      name: account.name,
      email: account.email,
      picture: account.picture,
    })),
    button: buttonOf(accounts),
    disclosure: isDisclosed
      ? filled(STRINGS.disclosure, {
          ...values,
          fields: listed(shown.map((field) => STRINGS[field as "name"])),
        })
      : "",
    message: isEmpty ? filled(STRINGS.signedOut, values) : "",
    login: isEmpty ? STRINGS.signInButton : "",
    background: textOf(loaded.config.branding.background_color),
    color: textOf(loaded.config.branding.color),
  });
}

type Reported = { status: string; around: Array<string> };

export function loginStatusOf(
  statuses: Array<Reported>,
  provider: URL,
): Status | null {
  const isSameSite = (origin: string): boolean => {
    const url = URL.parse(origin);
    return (
      url?.protocol === provider.protocol && siteOf(url) === siteOf(provider)
    );
  };
  for (const { status, around } of statuses.toReversed())
    if (
      (status === "logged-in" || status === "logged-out") &&
      around.every((origin) => isSameSite(origin))
    )
      return status;
  return null;
}

async function signIn(
  url: URL,
): Promise<{ status: Status | null; token: string }> {
  const answer = JSON.parse(await Native.signIn(url.href)) as {
    statuses?: Array<Reported>;
    token?: string;
  };
  return {
    status: loginStatusOf(answer.statuses ?? [], url),
    token: textOf(answer.token),
  };
}

function assertionBody(
  provider: Provider,
  account: Account,
  mode: string,
  isAutoSelected: boolean,
): Array<[string, string]> {
  const shown = account.isReturning ? [] : fieldsOf(provider);
  const body: Array<[string, string]> = [["client_id", provider.clientId]];
  if (provider.nonce != null) body.push(["nonce", provider.nonce]);
  body.push(
    ["account_id", account.id],
    ["disclosure_text_shown", String(shown.length > 0)],
    ["is_auto_selected", String(isAutoSelected)],
    ["mode", mode],
    ["fields", fieldsOf(provider).join(",")],
  );
  if (shown.length > 0) body.push(["disclosure_shown_for", shown.join(",")]);
  if (provider.params !== undefined)
    body.push(["params", JSON.stringify(provider.params)]);
  return body;
}

function errorOf(answer: Dictionary, base: URL): IdentityCredentialError {
  const error =
    answer.error != null && typeof answer.error === "object"
      ? (answer.error as Dictionary)
      : {};
  const url = textOf(error.url);
  return new IdentityCredentialError(TOKEN_ERROR, {
    error: textOf(error.code),
    url: url === "" ? "" : (URL.parse(url, base)?.href ?? ""),
  });
}

async function tokenOf(answer: Dictionary, base: URL): Promise<string> {
  const token = textOf(answer.token);
  if (token !== "" || typeof answer.continue_on !== "string") return token;
  const next = URL.parse(answer.continue_on, base);
  if (next?.origin !== base.origin) throw fail();
  const resolved = await signIn(next);
  if (resolved.token === "") throw fail();
  return resolved.token;
}

async function assert(
  loaded: Loaded,
  account: Account,
  mode: string,
  isAutoSelected: boolean,
  rp: URL,
): Promise<IdentityCredential> {
  const { provider, config } = loaded;
  const answer = await post(
    config.assertion,
    assertionBody(provider, account, mode, isAutoSelected),
  );
  const token = await tokenOf(answer, config.assertion);
  if (token === "") throw errorOf(answer, config.assertion);
  await save((value) => {
    const key = `${rp.origin}|${provider.configURL.origin}|${account.id}`;
    if (!value.shared.includes(key)) value.shared.push(key);
    if (isAutoSelected) value.reauthn[rp.origin] = Date.now();
  });
  return new IdentityCredential(INTERNAL, {
    token,
    isAutoSelected,
    configURL: provider.configURL.href,
  });
}

function providerOf(value: Dictionary, index: number): Provider {
  if (value.clientId === undefined)
    throw new TypeError(
      "Failed to execute 'get' on 'CredentialsContainer': Missing the provider's clientId.",
    );
  const configURL = URL.parse(String(value.configURL), documentURL(document));
  if (configURL == null)
    throw new DOMException(
      `Provider ${index + 1} information is incomplete.`,
      "InvalidStateError",
    );
  return {
    configURL,
    clientId: String(value.clientId),
    nonce: value.nonce === undefined ? null : String(value.nonce),
    params: value.params,
    fields: Array.isArray(value.fields) ? value.fields.map(String) : null,
    loginHint: value.loginHint === undefined ? null : String(value.loginHint),
    domainHint:
      value.domainHint === undefined ? null : String(value.domainHint),
  };
}

function providersOf(
  reader: Reader,
  options: Dictionary,
  path: Array<string>,
): Array<Provider> {
  const owner = "IdentityCredentialRequestOptions";
  const at = [...path, owner, "providers"];
  const list = reader.list(
    reader.required(options, owner, "providers", path),
    at,
  );
  const raw = list.map((item) => {
    const entry = reader.dictionary(item, at) ?? {};
    reader.required(entry, "IdentityProviderConfig", "configURL", at);
    return entry;
  });
  if (raw.length === 0)
    throw new TypeError(
      "Failed to execute 'get' on 'CredentialsContainer': Need at least one identity provider.",
    );
  return raw.map((entry, index) => providerOf(entry, index));
}

const outstanding = { current: false };

function admit(mediation: string): void {
  if (mediation === "conditional")
    throw new DOMException(CONDITIONAL, "NotSupportedError");
  if (outstanding.current) throw new DOMException(BUSY, "NotAllowedError");
}

export async function requestIdentity(
  reader: Reader,
  value: unknown,
  mediation: string,
  signal: AbortSignal | null,
): Promise<IdentityCredential> {
  const path = ["CredentialRequestOptions", "identity"];
  const options = reader.dictionary(value, path) ?? {};
  const providers = providersOf(reader, options, path);
  admit(mediation);
  const request: Pending = {
    providers,
    mode: options.mode === undefined ? "passive" : String(options.mode),
    context: options.context === undefined ? "signin" : String(options.context),
    mediation,
    isActivated: userActivation.isActive,
  };
  outstanding.current = true;
  const aborted = new Promise<never>((_, reject) => {
    signal?.addEventListener(
      "abort",
      () => {
        if (Native.supported) Native.cancel();
        reject(signal.reason);
      },
      { once: true },
    );
  });
  try {
    return await Promise.race([aborted, run(request)]);
  } finally {
    outstanding.current = false;
  }
}

type Pending = {
  providers: Array<Provider>;
  mode: string;
  context: string;
  mediation: string;
  isActivated: boolean;
};

async function fromGoogle(
  provider: Provider,
  mediation: string,
): Promise<IdentityCredential> {
  const token = await orElse(
    Credentials.googleIdToken(
      provider.clientId,
      provider.nonce ?? "",
      mediation !== "required",
      mediation === "silent",
    ),
    null,
  );
  if (token == null) throw fail();
  return new IdentityCredential(INTERNAL, {
    token,
    isAutoSelected: false,
    configURL: provider.configURL.href,
  });
}

function isGoogle(providers: Array<Provider>): boolean {
  const [only] = providers;
  return (
    providers.length === 1 &&
    only?.configURL.origin === GOOGLE &&
    profile() === "android" &&
    Credentials.supported
  );
}

async function autoSelected(
  loaded: Array<Loaded>,
  { mode, mediation }: Pending,
  rp: URL,
): Promise<IdentityCredential | null> {
  const returning = loaded.flatMap((entry) =>
    entry.accounts
      .filter((account) => account.isReturning && account.hasPermission)
      .map((account) => ({ entry, account })),
  );
  const [single] = returning;
  if (
    mediation === "required" ||
    mode !== "passive" ||
    single == null ||
    returning.length !== 1
  )
    return null;
  const stored = await saved();
  const last = stored.reauthn[rp.origin] ?? -Infinity;
  if (Date.now() - last < QUIET_PERIOD) return null;
  return assert(single.entry, single.account, mode, true, rp);
}

async function chosen(
  first: Loaded,
  { mode, context }: Pending,
  rp: URL,
): Promise<IdentityCredential> {
  let current = first;
  for (let round = 0; round < 3; round += 1) {
    const isLogin = mode === "active" && current.accounts.length === 0;
    const choice = isLogin
      ? -2
      : await Native.choose(sheetOf(current, rp, context));
    const account = current.accounts[choice];
    if (account != null) return assert(current, account, mode, false, rp);
    if (choice !== -2) throw fail();
    const { status } = await signIn(current.config.login);
    const idp = current.provider.configURL.origin;
    if (status != null)
      await save((value) => {
        value.status[idp] = status;
      });
    const next = await orElse(load(current.provider, rp, "active"), null);
    if (next == null || next.accounts.length === 0) throw fail();
    current = next;
  }
  throw fail();
}

function hasShared(
  providers: Array<Provider>,
  shared: Array<string>,
  rp: URL,
): boolean {
  return providers.some((provider) =>
    shared.some((key) =>
      key.startsWith(`${rp.origin}|${provider.configURL.origin}|`),
    ),
  );
}

async function run(request: Pending): Promise<IdentityCredential> {
  const { providers, mode, mediation } = request;
  if (mode === "active" && (!request.isActivated || providers.length > 1))
    throw fail();
  if (providers.some((provider) => !isTrustworthy(provider.configURL)))
    throw fail();
  if (isGoogle(providers) && providers[0] != null)
    return fromGoogle(providers[0], mediation);
  const rp = new URL(documentURL(document));
  const stored = await saved();
  if (mediation === "silent" && !hasShared(providers, stored.shared, rp))
    throw fail();
  const results = await Promise.all(
    providers.map(async (provider) => orElse(load(provider, rp, mode), null)),
  );
  const loaded = results.filter((entry) => entry != null);
  const automatic = await autoSelected(loaded, request, rp);
  if (automatic != null) return automatic;
  if (mediation === "silent" || !Native.supported) throw fail();
  const first = loaded.find((entry) => entry.accounts.length > 0) ?? loaded[0];
  if (first == null) throw fail();
  if (mode === "passive" && !first.wasLoggedIn && first.accounts.length === 0)
    throw fail();
  return chosen(first, request, rp);
}

const identities = slotted<{
  token: string;
  isAutoSelected: boolean;
  configURL: string;
}>();

export class IdentityCredential extends Credential {
  static async disconnect(...args: Array<unknown>): Promise<void> {
    const reader = new Reader(
      "Failed to execute 'disconnect' on 'IdentityCredential': ",
    );
    const path = ["IdentityCredentialDisconnectOptions"];
    const options = reader.dictionary(args[0], path) ?? {};
    const owner = "IdentityCredentialDisconnectOptions";
    reader.required(options, owner, "accountHint", []);
    reader.required(options, "IdentityProviderConfig", "configURL", []);
    reader.required(options, "IdentityProviderConfig", "clientId", []);
    const configURL = URL.parse(
      String(options.configURL),
      documentURL(document),
    );
    if (configURL == null || !isTrustworthy(configURL))
      throw fail(DISCONNECT_ERROR);
    const rp = new URL(documentURL(document));
    const config = await orElse(configOf(configURL, rp), null);
    if (config?.disconnect == null) throw fail(DISCONNECT_ERROR);
    const answer = await orElse(
      post(config.disconnect, [
        ["client_id", String(options.clientId)],
        ["account_hint", String(options.accountHint)],
      ]),
      null,
    );
    const id = textOf(answer?.account_id);
    if (id === "") throw fail(DISCONNECT_ERROR);
    await save((value) => {
      const prefix = `${rp.origin}|${configURL.origin}|`;
      value.shared = value.shared.filter(
        (key) =>
          !key.startsWith(prefix) || (id !== "*" && key !== `${prefix}${id}`),
      );
    });
  }

  constructor(...args: Array<unknown>) {
    const [token, fields] = args;
    if (token !== INTERNAL) throw illegal(new.target.name);
    super(INTERNAL, "", "identity");
    identities.slots.set(
      this,
      fields as { token: string; isAutoSelected: boolean; configURL: string },
    );
  }

  get token(): string {
    return identities.slot(this).token;
  }

  get isAutoSelected(): boolean {
    return identities.slot(this).isAutoSelected;
  }

  get configURL(): string {
    return identities.slot(this).configURL;
  }
}

idl(IdentityCredential);

const errors = slotted<{ error: string; url: string }>();

export class IdentityCredentialError extends DOMException {
  constructor(message?: unknown, options?: unknown) {
    super(
      message === undefined ? "" : String(message),
      "IdentityCredentialError",
    );
    const init =
      options != null && typeof options === "object"
        ? (options as Dictionary)
        : {};
    errors.slots.set(this, {
      error: init.error === undefined ? "" : String(init.error),
      url: init.url === undefined ? "" : String(init.url),
    });
  }

  get error(): string {
    return errors.slot(this).error;
  }

  get url(): string {
    return errors.slot(this).url;
  }
}

Object.defineProperty(IdentityCredentialError.prototype, "code", {
  get(this: IdentityCredentialError): string {
    return errors.slot(this).error;
  },
  enumerable: true,
  configurable: true,
});

idl(IdentityCredentialError);

export class IdentityProvider {
  static close(): void {}

  static async getUserInfo(...args: Array<unknown>): Promise<Array<unknown>> {
    if (args.length === 0)
      throw new TypeError(
        "Failed to execute 'getUserInfo' on 'IdentityProvider': 1 argument required, but only 0 present.",
      );
    throw new DOMException(
      "UserInfo request must be initiated from a frame that is the same origin with the provider.",
      "InvalidStateError",
    );
  }

  static async resolve(...args: Array<unknown>): Promise<void> {
    void args;
    throw new DOMException(
      "Not allowed to provide a token.",
      "NotAllowedError",
    );
  }

  constructor(...args: Array<unknown>) {
    void args;
    throw illegal("IdentityProvider");
  }
}

idl(IdentityProvider);

export class NavigatorLogin {
  constructor(...args: Array<unknown>) {
    if (args[0] !== INTERNAL) throw illegal("NavigatorLogin");
  }

  async setStatus(...args: Array<unknown>): Promise<void> {
    const status = String(args[0]);
    if (args.length === 0)
      throw new TypeError(
        "Failed to execute 'setStatus' on 'NavigatorLogin': 1 argument required, but only 0 present.",
      );
    if (status !== "logged-in" && status !== "logged-out")
      throw new TypeError(
        `Failed to execute 'setStatus' on 'NavigatorLogin': The provided value '${status}' is not a valid enum value of type LoginStatus.`,
      );
    await save((value) => {
      value.status[appOrigin()] = status;
    });
  }
}

idl(NavigatorLogin);

export const navigatorLogin = new NavigatorLogin(INTERNAL);
