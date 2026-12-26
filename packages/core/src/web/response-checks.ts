import { digestOf, normalizedBase64 } from "./csp.ts";
import { logError } from "./messaging.ts";
import { hasPart } from "./part-loader.ts";
import { part } from "./parts.ts";

type Refusal = { reason: string; isError: boolean };
type Readable = { get: (name: string) => string | null };

const STRENGTHS = ["sha256", "sha384", "sha512"];
const ALGORITHM = /^sha-?(256|384|512)-/u;
const SIGNED = /(?:^|[\t\n\f\r ])ed25519-/u;
const DIGEST = /^[\w+/-]+={0,2}$/u;
const SCRIPT_TYPES =
  /^(?:(?:application|text)\/(?:x-)?(?:java|ecma)script|text\/(?:javascript1\.[0-5]|jscript|livescript))$/u;
const NEVER_SCRIPT = /^(?:audio|image|video)\/|^text\/csv$/u;
const IP_ADDRESS = /^(?:[\d.]+|\[.*\])$/u;
const DATA_TYPES: Record<string, RegExp> = {
  json: /^(?:(?:application|text)\/json|[^/]+\/[^/]+\+json)$/u,
  css: /^text\/css$/u,
};

type Integrity = { algorithm: string; digests: Array<string> };

function parsedIntegrity(integrity: string): Integrity {
  let strongest = "";
  let digests: Array<string> = [];
  for (const token of integrity.split(/[\t\n\f\r ]+/u)) {
    if (token === "" || SIGNED.test(token)) continue;
    const size = ALGORITHM.exec(token)?.[1];
    if (size == null) {
      logError(
        `Error parsing 'integrity' attribute ('${integrity}'). The specified hash algorithm must be one of 'sha256', 'sha384', 'sha512', or 'ed25519'.`,
      );
      continue;
    }
    const [digest = "", ...rest] = token.replace(ALGORITHM, "").split("?");
    if (!DIGEST.test(digest)) {
      logError(
        `Error parsing 'integrity' attribute ('${integrity}'). The digest must be a valid, base64-encoded value.`,
      );
      continue;
    }
    const option = rest.join("?");
    if (option !== "")
      logError(
        `Ignoring unrecognized 'integrity' attribute option '${option}'.`,
      );
    const algorithm = `sha${size}`;
    if (STRENGTHS.indexOf(algorithm) < STRENGTHS.indexOf(strongest)) continue;
    if (algorithm !== strongest) digests = [];
    strongest = algorithm;
    digests.push(normalizedBase64(digest));
  }
  return { algorithm: strongest, digests };
}

export function integrityRefusal(
  bytes: ArrayBuffer,
  integrity: string,
  href: string,
): string | null {
  if (SIGNED.test(integrity))
    return `Failed to load resource: '${href}' names a signature's key (ed25519) in its 'integrity' attribute. Nativium doesn't check signatures, so it doesn't load the resource. Use a sha256, sha384, or sha512 hash instead.`;
  const { algorithm, digests } = parsedIntegrity(integrity);
  if (algorithm === "") return null;
  const actual = digestOf(algorithm, bytes);
  if (digests.includes(normalizedBase64(actual))) return null;
  return `Failed to find a valid digest in the 'integrity' attribute for resource '${href}' with computed ${algorithm.replace("sha", "SHA-")} integrity '${actual}'. The resource has been blocked.`;
}

export function unverifiable(href: string): string {
  return `Subresource Integrity: The resource '${href}' has an integrity attribute, but the resource requires the request to be CORS enabled to check the integrity, and it is not. The resource has been blocked because the integrity cannot be enforced.`;
}

function isSameSite(one: URL, other: URL): boolean {
  if (IP_ADDRESS.test(one.hostname) || IP_ADDRESS.test(other.hostname))
    return false;
  if (one.hostname === other.hostname) return true;
  if (!hasPart("domains")) return false;
  const [site, otherSite] = [one, other].map(({ hostname }) =>
    part("domains").getDomain(hostname, { allowPrivateDomains: true }),
  );
  return site != null && site === otherSite;
}

export function embeddingRefusal(
  headers: Readable,
  href: string,
  origin: string,
): string | null {
  const allowed = headers.get("cross-origin-resource-policy");
  if (allowed !== "same-origin" && allowed !== "same-site") return null;
  const url = new URL(href);
  if (url.origin === origin) return null;
  const client = URL.parse(origin);
  if (
    allowed === "same-site" &&
    client != null &&
    isSameSite(client, url) &&
    (client.protocol === "https:" || url.protocol !== "https:")
  )
    return null;
  return `Failed to load resource: '${href}' has the Cross-Origin-Resource-Policy '${allowed}'.`;
}

function typeOf(headers: Readable): { essence: string; isStrict: boolean } {
  const type = headers.get("content-type") ?? "";
  return {
    essence: (type.split(";", 1)[0] ?? "").trim().toLowerCase(),
    isStrict:
      headers.get("x-content-type-options")?.trim().toLowerCase() === "nosniff",
  };
}

export function scriptRefusal(headers: Readable, href: string): Refusal | null {
  const { essence, isStrict } = typeOf(headers);
  const isNever = NEVER_SCRIPT.test(essence);
  if (!isNever && (!isStrict || SCRIPT_TYPES.test(essence))) return null;
  const why = isNever ? "" : ", and strict MIME type checking is enabled";
  return {
    reason: `Refused to execute script from '${href}' because its MIME type ('${essence}') is not executable${why}.`,
    isError: true,
  };
}

export function sheetRefusal(headers: Readable, href: string): Refusal | null {
  const { essence, isStrict } = typeOf(headers);
  if (essence === "text/css" || (essence === "" && !isStrict)) return null;
  return {
    reason: `Refused to apply style from '${href}' because its MIME type ('${essence}') is not a supported stylesheet MIME type, and strict MIME checking is enabled.`,
    isError: isStrict,
  };
}

export function isModuleType(headers: Readable, type: string): boolean {
  return (DATA_TYPES[type] ?? SCRIPT_TYPES).test(typeOf(headers).essence);
}
