import type {
  AppleSignInRecord,
  AppleSignInRequest,
} from "./web/apple-sign-in.native.ts";

export class HeadlessAppleSignIn {
  private finish: ((outcome: Error | AppleSignInRecord) => void) | null = null;
  request: { scopes: Array<string>; state: string; nonce: string } | null =
    null;

  private settle(outcome: Error | AppleSignInRecord): void {
    const { finish } = this;
    if (finish == null) throw new Error("no Sign in with Apple sheet is open");
    this.finish = null;
    this.request = null;
    finish(outcome);
  }

  approve(
    record: Partial<{
      code: string;
      idToken: string;
      state: string;
      email: string;
      givenName: string;
      familyName: string;
    }> = {},
  ): void {
    this.settle({
      code: "code",
      idToken: "id-token",
      state: this.request?.state ?? "",
      email: "",
      givenName: "",
      familyName: "",
      ...record,
    });
  }

  cancel(): void {
    this.settle(
      new DOMException("The user canceled Sign in with Apple.", "AbortError"),
    );
  }

  fail(message: string): void {
    this.settle(new DOMException(message, "NotAllowedError"));
  }

  stubs(): Record<string, (...args: Array<never>) => unknown> {
    return {
      signInWithApple: async (request: AppleSignInRequest) =>
        new Promise<AppleSignInRecord>((resolve, reject) => {
          if (this.finish != null) this.cancel();
          this.request = request;
          this.finish = (outcome) => {
            if (outcome instanceof Error) reject(outcome);
            else resolve(outcome);
          };
        }),
      cancel: () => {
        if (this.finish != null) this.cancel();
      },
    };
  }
}
