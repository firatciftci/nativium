import { nativeHost } from "#connection";
import { AUTH_REPORTER, DEV_AUTH_SCHEME } from "#dev/protocol";
import { document } from "#renderer";
import Native from "#web/auth.native";

function appOrigin(): string {
  try {
    return new URL(document.URL).origin;
  } catch {
    return "null";
  }
}

export function redirectOf(url: URL): URL | null {
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const { searchParams } = url;
  const raw = searchParams.get("redirect_uri");
  if (raw == null || !searchParams.has("client_id")) return null;
  const redirect = URL.parse(raw);
  const origin = appOrigin();
  return url.origin === origin || redirect?.origin !== origin ? null : redirect;
}

function arrived(caught: string): URL | null {
  const url = URL.parse(caught);
  if (url == null) return null;
  if (url.protocol !== `${DEV_AUTH_SCHEME}:`) return url;
  const path = url.searchParams.get("url");
  if (path == null) return null;
  const original = URL.parse(path, appOrigin());
  if (original == null) return null;
  original.hash = url.hash;
  return original;
}

export function canAuthenticate(): boolean {
  return Native.supported;
}

export async function authenticate(
  url: URL,
  redirect: URL,
): Promise<URL | null> {
  const path = `${redirect.origin}${redirect.pathname}`;
  const report = Reflect.get(globalThis, AUTH_REPORTER) as
    | ((callback: string) => void)
    | undefined;
  report?.(path);
  let caught = "";
  try {
    caught = await Native.start(
      url.href,
      report == null ? path : `${DEV_AUTH_SCHEME}:`,
    );
  } catch (error) {
    console.warn(`The sign-in session for ${url.origin} failed.`, error);
  }
  return caught === "" ? null : arrived(caught);
}

export function cancelAuthentication(): void {
  if (Native.supported) Native.cancel();
}

export function leaveApp(url: URL, arrive: (url: URL) => void): void {
  const redirect = redirectOf(url);
  if (redirect == null || !Native.supported) {
    nativeHost()?.openURL?.(url.href);
    return;
  }
  void authenticate(url, redirect).then((result) => {
    if (result != null) arrive(result);
  });
}
