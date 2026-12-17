import { profile } from "#profile";
import Native from "#web/apple-sign-in.native";
import Auth from "#web/auth.native";
import { useFamily } from "./linked.ts";

export type AppleSignInOptions = {
  clientId?: string;
  redirectURI?: string;
  scope?: string;
  state?: string;
  nonce?: string;
  signal?: AbortSignal;
};

export type AppleSignInResponse = {
  authorization: { code: string; id_token: string; state?: string };
  user?: { email?: string; name?: { firstName?: string; lastName?: string } };
};

const AUTHORIZE = "https://appleid.apple.com/auth/authorize";
const CANCELED = "The user canceled Sign in with Apple.";

function canceled(): DOMException {
  return new DOMException(CANCELED, "AbortError");
}

function failed(message: string): DOMException {
  return new DOMException(message, "NotAllowedError");
}

async function abortable<T>(
  signal: AbortSignal | undefined,
  cancel: () => void,
  start: () => Promise<T>,
): Promise<T> {
  signal?.throwIfAborted();
  const stopped = Promise.withResolvers<never>();
  const onAbort = (): void => {
    cancel();
    stopped.reject(signal?.reason);
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    return await Promise.race([start(), stopped.promise]);
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
}

function userOf(
  email: string,
  firstName: string,
  lastName: string,
): AppleSignInResponse["user"] {
  const hasName = firstName !== "" || lastName !== "";
  if (email === "" && !hasName) return undefined;
  return {
    ...(email !== "" && { email }),
    ...(hasName && { name: { firstName, lastName } }),
  };
}

function relayedUser(text: string | null): AppleSignInResponse["user"] {
  if (text == null) return undefined;
  try {
    const user = JSON.parse(text) as {
      email?: unknown;
      name?: { firstName?: unknown; lastName?: unknown };
    };
    return userOf(
      typeof user.email === "string" ? user.email : "",
      typeof user.name?.firstName === "string" ? user.name.firstName : "",
      typeof user.name?.lastName === "string" ? user.name.lastName : "",
    );
  } catch {
    return undefined;
  }
}

function scopesOf(scope = ""): Array<string> {
  return scope.split(/\s+/).filter((item) => item !== "");
}

async function viaSystem(
  options: AppleSignInOptions,
): Promise<AppleSignInResponse> {
  const record = await abortable(
    options.signal,
    () => Native.cancel(),
    async () =>
      Native.signInWithApple({
        scopes: scopesOf(options.scope),
        state: options.state ?? "",
        nonce: options.nonce ?? "",
      }),
  );
  const user = userOf(record.email, record.givenName, record.familyName);
  return {
    authorization: {
      code: record.code,
      id_token: record.idToken,
      ...(options.state != null && { state: record.state }),
    },
    ...(user != null && { user }),
  };
}

async function viaWeb(
  options: AppleSignInOptions,
): Promise<AppleSignInResponse> {
  const { clientId, redirectURI } = options;
  if (clientId == null || redirectURI == null)
    throw new TypeError(
      "Sign in with Apple needs clientId and redirectURI outside iOS.",
    );
  const state = options.state ?? crypto.randomUUID();
  const scope = scopesOf(options.scope).join(" ");
  const url = new URL(AUTHORIZE);
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectURI,
    response_type: "code id_token",
    response_mode: "form_post",
    state,
    ...(scope !== "" && { scope }),
    ...(options.nonce != null && { nonce: options.nonce }),
  }).toString();
  const caught = await abortable(
    options.signal,
    () => Auth.cancel(),
    async () => Auth.start(url.href, `${Auth.scheme()}:`),
  );
  if (caught === "") throw canceled();
  const params = new URL(caught).searchParams;
  if (params.get("state") !== state)
    throw failed("The Sign in with Apple response has the wrong state.");
  const error = params.get("error");
  if (error === "user_cancelled_authorize") throw canceled();
  if (error != null) throw failed(error);
  const code = params.get("code");
  const idToken = params.get("id_token");
  if (code == null || idToken == null)
    throw failed("The Sign in with Apple response has no code or id_token.");
  const user = relayedUser(params.get("user"));
  return {
    authorization: {
      code,
      id_token: idToken,
      ...(options.state != null && { state }),
    },
    ...(user != null && { user }),
  };
}

export class AppleSignIn {
  get supported(): boolean {
    return profile() === "ios" ? Native.supported : Auth.supported;
  }

  async signIn(options: AppleSignInOptions = {}): Promise<AppleSignInResponse> {
    useFamily("apple-sign-in");
    if (profile() === "ios") return viaSystem(options);
    if (Auth.supported) return viaWeb(options);
    throw new DOMException(
      "Sign in with Apple isn't available here.",
      "NotSupportedError",
    );
  }
}

export const appleSignIn: AppleSignIn = new AppleSignIn();
