import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import type { Logger } from "vite";
import { TOKEN_PARAMETER } from "@nativium/core/internal/build";
import { Buffer } from "node:buffer";
import { timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";

export type AllowedHosts = true | ReadonlyArray<string>;

export const DEVTOOLS_ORIGIN = "devtools://devtools";
const LOCAL_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i;
const REPEAT = 60_000;
const REMEMBERED = 500;

export function addressOf(request: IncomingMessage): URL | null {
  return URL.parse(request.url ?? "/", "http://localhost");
}

export function peerOf(request: IncomingMessage): string {
  const address = request.socket.remoteAddress ?? "an unknown address";
  return address.replace(/^::ffff:/, "");
}

export function isLoopback(address: string): boolean {
  return address === "::1" || address.startsWith("127.");
}

function isAllowedHost(host: string, allowed: AllowedHosts): boolean {
  if (allowed === true) return true;
  const hostname = URL.parse(`http://${host}`)?.hostname;
  if (hostname == null) return false;
  return (
    isIP(hostname.replaceAll(/^\[|\]$/g, "")) !== 0 ||
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    allowed.some((name) =>
      name.startsWith(".")
        ? hostname === name.slice(1) || hostname.endsWith(name)
        : hostname === name,
    )
  );
}

function isSameToken(given: string, token: string): boolean {
  const [left, right] = [Buffer.from(given), Buffer.from(token)];
  return left.length === right.length && timingSafeEqual(left, right);
}

function plain(text: string): string {
  return text.replaceAll(/[^\u{20}-\u{7E}]/gu, "?").slice(0, 200);
}

function localHostProblem(request: IncomingMessage): string | null {
  const [host = "", ...others] = request.headersDistinct.host ?? [];
  if (others.length > 0) return "it named more than one host";
  if (host === "") return "it named no host";
  return LOCAL_HOST.test(host)
    ? null
    : `it asked for the host ${plain(host)}, which isn't localhost, 127.0.0.1, or [::1]`;
}

function pageProblem({ headers }: IncomingMessage): string | null {
  if (headers.origin != null)
    return `it came from a web page at ${plain(headers.origin)}`;
  const site = headers["sec-fetch-site"];
  return site == null || site === "none"
    ? null
    : `a web page sent it (Sec-Fetch-Site: ${plain(site)})`;
}

export class Guard {
  private readonly reported = new Map<string, number>();
  private readonly token: () => string;
  private readonly allowedHosts: () => AllowedHosts;
  private readonly logger: () => Logger;

  constructor(
    token: () => string,
    allowedHosts: () => AllowedHosts,
    logger: () => Logger,
  ) {
    this.token = token;
    this.allowedHosts = allowedHosts;
    this.logger = logger;
  }

  private originProblem(
    { headers: { host = "", origin } }: IncomingMessage,
    origins: ReadonlyArray<string>,
  ): string | null {
    if (!isAllowedHost(host, this.allowedHosts()))
      return host === ""
        ? "it named no host"
        : `it asked for the host ${plain(host)}, which isn't localhost, an IP address, or in Vite's server.allowedHosts`;
    if (
      origin != null &&
      !origins.includes(origin) &&
      URL.parse(origin)?.host !== host
    )
      return `it came from a web page at ${plain(origin)}`;
    return null;
  }

  private tokenProblem(request: IncomingMessage): string | null {
    const given = addressOf(request)?.searchParams.get(TOKEN_PARAMETER) ?? "";
    if (given === "")
      return "it sent no token; launch the app with `nativium dev` or scan its QR code";
    return isSameToken(given, this.token())
      ? null
      : "its token doesn't match this project's; launch the app with `nativium dev` or scan its QR code again";
  }

  private report(request: IncomingMessage, what: string, why: string): void {
    const agent = request.headers["user-agent"];
    const line = `refused ${what} from ${peerOf(request)}${agent == null ? "" : ` (${plain(agent)})`}: ${why}`;
    const now = Date.now();
    if (now - (this.reported.get(line) ?? -REPEAT) < REPEAT) return;
    if (this.reported.size >= REMEMBERED) this.reported.clear();
    this.reported.set(line, now);
    this.logger().warn(line);
  }

  signed(url: string): string {
    return `${url}?${TOKEN_PARAMETER}=${this.token()}`;
  }

  refusal(
    request: IncomingMessage,
    what: string,
    origins: ReadonlyArray<string> = [],
    isDiscovery = false,
  ): string | null {
    const why =
      (isDiscovery ? localHostProblem(request) : null) ??
      this.originProblem(request, origins) ??
      this.tokenProblem(request);
    if (why != null) this.report(request, what, why);
    return why;
  }

  localRefusal(request: IncomingMessage, what: string): string | null {
    const why = localHostProblem(request) ?? pageProblem(request);
    if (why != null) this.report(request, what, why);
    return why;
  }
}

export function refuse(socket: Duplex, why: string): void {
  const body = `Refused: ${why}\n`;
  socket.on("error", () => socket.destroy());
  socket.end(
    `HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
  );
}
