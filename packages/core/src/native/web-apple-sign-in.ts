import type {
  AppleSignInOptions,
  AppleSignInResponse,
} from "./apple-sign-in.ts";

export type {
  AppleSignInOptions,
  AppleSignInResponse,
} from "./apple-sign-in.ts";

type AppleID = {
  auth: {
    init: (config: Record<string, unknown>) => void;
    signIn: () => Promise<AppleSignInResponse>;
  };
};

const SCRIPT =
  "https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/en_US/appleid.auth.js";
const CANCELS = new Set(["popup_closed_by_user", "user_cancelled_authorize"]);

export class AppleSignIn {
  #loading: Promise<AppleID> | null = null;

  async #load(): Promise<AppleID> {
    const present: unknown = Reflect.get(globalThis, "AppleID");
    if (present != null) return present as AppleID;
    this.#loading ??= new Promise<AppleID>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = SCRIPT;
      script.addEventListener("load", () => {
        const found: unknown = Reflect.get(globalThis, "AppleID");
        if (found == null) reject(new DOMException("", "NetworkError"));
        else resolve(found as AppleID);
      });
      script.addEventListener("error", () => {
        this.#loading = null;
        reject(
          new DOMException(
            "Sign in with Apple JS didn't load.",
            "NetworkError",
          ),
        );
      });
      document.head.append(script);
    });
    return this.#loading;
  }

  get supported(): boolean {
    return typeof document !== "undefined";
  }

  async signIn(options: AppleSignInOptions = {}): Promise<AppleSignInResponse> {
    const { clientId, redirectURI, signal } = options;
    if (clientId == null || redirectURI == null)
      throw new TypeError(
        "Sign in with Apple needs clientId and redirectURI outside iOS.",
      );
    signal?.throwIfAborted();
    const apple = await this.#load();
    signal?.throwIfAborted();
    apple.auth.init({
      clientId,
      redirectURI,
      scope: options.scope ?? "",
      state: options.state ?? "",
      nonce: options.nonce ?? "",
      usePopup: true,
    });
    try {
      return await apple.auth.signIn();
    } catch (error) {
      const code = String(
        (error as { error?: unknown } | null)?.error ?? "unknown",
      );
      throw new DOMException(
        code,
        CANCELS.has(code) ? "AbortError" : "NotAllowedError",
      );
    }
  }
}

export const appleSignIn: AppleSignIn = new AppleSignIn();
