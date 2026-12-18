import { afterAll, expect, it } from "vitest";
import { launch } from "@nativium/core/headless";
import { sharedChromium } from "./fixtures/chromium.ts";
import Counter from "./fixtures/Counter.ts";

const ORIGIN = "https://app.test";

const browser = await sharedChromium({ channel: "chromium" });

afterAll(async () => {
  await browser.close();
});

async function probe(): Promise<unknown> {
  const out: Record<string, unknown> = {};
  const scope = globalThis as unknown as Record<
    string,
    { prototype: object } & Record<string, unknown>
  >;
  const own = (target: object): Array<string> =>
    Reflect.ownKeys(target)
      .map(String)
      .toSorted((a, b) => a.localeCompare(b));
  const names = [
    "Credential",
    "CredentialsContainer",
    "PublicKeyCredential",
    "AuthenticatorResponse",
    "AuthenticatorAttestationResponse",
    "AuthenticatorAssertionResponse",
  ];
  out.interfaces = names.map((name) => {
    const type = scope[name] as unknown as (new () => object) & {
      prototype: object;
    };
    let error = "";
    try {
      Reflect.construct(type, []);
    } catch (error_) {
      error = `${(error_ as Error).name}: ${(error_ as Error).message}`;
    }
    return [
      name,
      own(type),
      own(type.prototype),
      error,
      (
        Reflect.getPrototypeOf(type.prototype) as {
          constructor?: { name: string };
        } | null
      )?.constructor?.name,
    ];
  });
  const container = navigator.credentials;
  out.container = [
    Object.prototype.toString.call(container),
    container === navigator.credentials,
    typeof Object.getOwnPropertyDescriptor(Navigator.prototype, "credentials")
      ?.get,
    container.create.length,
    container.get.length,
    container.store.length,
    container.preventSilentAccess.length,
  ];
  const Public = PublicKeyCredential as unknown as Record<
    string,
    (...args: Array<unknown>) => Promise<unknown>
  >;
  out.statics = [
    await Public.isUserVerifyingPlatformAuthenticatorAvailable?.(),
    await Public.isConditionalMediationAvailable?.(),
    typeof (await Public.getClientCapabilities?.()),
  ];
  const text = (buffer: ArrayBuffer): unknown => {
    const parsed = JSON.parse(new TextDecoder().decode(buffer)) as Record<
      string,
      unknown
    >;
    delete parsed.other_keys_can_be_added_here;
    return parsed;
  };
  const base64url = (buffer: ArrayBuffer): string => {
    let binary = "";
    const bytes = new Uint8Array(buffer);
    for (const byte of bytes) binary += String.fromCodePoint(byte);
    return btoa(binary)
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replace(/=+$/, "");
  };
  const options = (): PublicKeyCredentialCreationOptions => ({
    rp: { name: "App" },
    user: { id: new Uint8Array([1, 2, 3]), name: "u", displayName: "U" },
    challenge: new Uint8Array(32).fill(7),
    pubKeyCredParams: [{ type: "public-key", alg: -7 }],
    authenticatorSelection: {
      residentKey: "required",
      userVerification: "required",
    },
    extensions: { credProps: true },
  });
  const created = (await container.create({
    publicKey: options(),
  })) as PublicKeyCredential;
  const attestation = created.response as AuthenticatorAttestationResponse;
  const data = new Uint8Array(attestation.getAuthenticatorData());
  const json = created.toJSON() as unknown as {
    response: Record<string, unknown>;
  } & Record<string, unknown>;
  out.created = [
    Object.prototype.toString.call(created),
    created.type,
    created.id === base64url(created.rawId),
    created.rawId instanceof ArrayBuffer,
    created.authenticatorAttachment,
    created.getClientExtensionResults(),
    attestation.constructor.name,
    attestation.getTransports(),
    attestation.getPublicKeyAlgorithm(),
    attestation.getPublicKey()?.byteLength,
    data.length,
    data[32],
    text(attestation.clientDataJSON),
    attestation.attestationObject instanceof ArrayBuffer,
    Object.keys(json),
    Object.keys(json.response),
    json.id === created.id,
    json.response.clientDataJSON === base64url(attestation.clientDataJSON),
  ];
  const assertion = (await container.get({
    publicKey: {
      challenge: new Uint8Array(32).fill(9),
      allowCredentials: [{ type: "public-key", id: created.rawId }],
      userVerification: "required",
    },
  })) as PublicKeyCredential;
  const response = assertion.response as AuthenticatorAssertionResponse;
  const key = await crypto.subtle.importKey(
    "spki",
    attestation.getPublicKey() ?? new ArrayBuffer(0),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"],
  );
  const der = new Uint8Array(response.signature);
  const integer = (offset: number): [Uint8Array, number] => {
    const length = der[offset + 1] ?? 0;
    const bytes = der.subarray(offset + 2, offset + 2 + length);
    const trimmed = bytes.length > 32 ? bytes.subarray(-32) : bytes;
    const padded = new Uint8Array(32);
    padded.set(trimmed, 32 - trimmed.length);
    return [padded, offset + 2 + length];
  };
  const [r, next] = integer(2);
  const [s] = integer(next);
  const raw = new Uint8Array(64);
  raw.set(r);
  raw.set(s, 32);
  const hash = await crypto.subtle.digest("SHA-256", response.clientDataJSON);
  const signed = new Uint8Array(
    response.authenticatorData.byteLength + hash.byteLength,
  );
  signed.set(new Uint8Array(response.authenticatorData));
  signed.set(new Uint8Array(hash), response.authenticatorData.byteLength);
  const authenticator = new Uint8Array(response.authenticatorData);
  out.asserted = [
    assertion.id === created.id,
    assertion.authenticatorAttachment,
    response.constructor.name,
    text(response.clientDataJSON),
    authenticator.length,
    authenticator[32],
    response.userHandle == null
      ? null
      : [...new Uint8Array(response.userHandle)],
    await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      key,
      raw,
      signed,
    ),
    Object.keys(assertion.toJSON()),
  ];
  const discovered = (await container.get({
    publicKey: { challenge: new Uint8Array(16) },
  })) as PublicKeyCredential;
  out.discovered = [
    discovered.id === created.id,
    [
      ...new Uint8Array(
        (discovered.response as AuthenticatorAssertionResponse).userHandle ??
          new ArrayBuffer(0),
      ),
    ],
  ];
  const settle = async (body: () => unknown): Promise<unknown> => {
    try {
      const value = await body();
      return ["ok", Object.prototype.toString.call(value)];
    } catch (error) {
      return error instanceof Error
        ? [error.name, error.message]
        : ["value", String(error)];
    }
  };
  const create = Reflect.get(container, "create") as (
    ...args: Array<unknown>
  ) => Promise<unknown>;
  const get = Reflect.get(container, "get") as (
    ...args: Array<unknown>
  ) => Promise<unknown>;
  const changed = (
    change: (value: Record<string, unknown>) => void,
  ): Record<string, unknown> => {
    const value = options() as unknown as Record<string, unknown>;
    change(value);
    return value;
  };
  out.errors = [
    await settle(async () => create.call(container)),
    await settle(async () => create.call(container, {})),
    await settle(async () =>
      create.call(container, {
        publicKey: changed((value) => {
          delete value.rp;
        }),
      }),
    ),
    await settle(async () =>
      create.call(container, {
        publicKey: changed((value) => {
          delete value.challenge;
        }),
      }),
    ),
    await settle(async () =>
      create.call(container, {
        publicKey: changed((value) => {
          value.user = { name: "u", id: new Uint8Array(65), displayName: "" };
        }),
      }),
    ),
    await settle(async () =>
      create.call(container, {
        publicKey: changed((value) => {
          value.pubKeyCredParams = [{ type: "x", alg: -7 }];
        }),
      }),
    ),
    await settle(async () =>
      create.call(container, {
        publicKey: changed((value) => {
          value.pubKeyCredParams = [{ type: "public-key", alg: 9999 }];
          value.timeout = 500;
        }),
      }),
    ),
    await settle(async () =>
      create.call(container, {
        publicKey: changed((value) => {
          value.rp = { name: "x", id: "other.test" };
        }),
      }),
    ),
    await settle(async () =>
      create.call(container, {
        publicKey: changed((value) => {
          value.excludeCredentials = [
            { type: "public-key", id: created.rawId },
          ];
        }),
      }),
    ),
    await settle(async () => {
      const controller = new AbortController();
      const pending = create.call(container, {
        publicKey: changed((value) => {
          value.authenticatorSelection = {
            authenticatorAttachment: "cross-platform",
          };
        }),
        signal: controller.signal,
      });
      controller.abort(new DOMException("stop", "AbortError"));
      return pending;
    }),
    await settle(async () =>
      create.call(container, {
        publicKey: options(),
        signal: AbortSignal.abort("why"),
      }),
    ),
    await settle(async () => get.call(container)),
    await settle(async () => get.call(container, {})),
    await settle(async () =>
      get.call(container, {
        publicKey: {
          challenge: new Uint8Array(16),
          allowCredentials: [{ type: "public-key", id: new Uint8Array(16) }],
          timeout: 500,
        },
      }),
    ),
    await settle(async () =>
      get.call(container, {
        publicKey: { challenge: new Uint8Array(16), rpId: "other.test" },
      }),
    ),
    await settle(async () => Public.parseCreationOptionsFromJSON?.({})),
    await settle(async () =>
      Public.parseRequestOptionsFromJSON?.({ challenge: "!!" }),
    ),
  ];
  const parsed = Public.parseCreationOptionsFromJSON?.({
    rp: { name: "x" },
    user: { id: "AQ", name: "u", displayName: "U" },
    challenge: "AAAA",
    pubKeyCredParams: [],
  }) as unknown as Record<string, unknown>;
  out.parsed = [
    Object.keys(parsed).toSorted((a, b) => a.localeCompare(b)),
    [...new Uint8Array(parsed.challenge as ArrayBuffer)],
  ];
  return out;
}

it("creates and uses passkeys as Chromium does", async () => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.route(`${ORIGIN}/**`, async (route) =>
    route.fulfill({
      body: "<!doctype html><html><body></body></html>",
      contentType: "text/html",
    }),
  );
  await page.goto(`${ORIGIN}/`);
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
    },
  });
  const expected = await page.evaluate(probe);
  await context.close();
  const app = launch(Counter, { url: `${ORIGIN}/` });
  try {
    expect(await probe()).toEqual(expected);
    expect(app.credentials.passkeys).toContainEqual(
      expect.objectContaining({ rpId: "app.test", isDiscoverable: true }),
    );
  } finally {
    await app.destroy();
  }
}, 60_000);
