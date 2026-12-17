import type { OutgoingHttpHeaders } from "node:http";
import type { ResolvedConfig } from "vite";

export type IntegrationApi = {
  documentHeaders?: () => OutgoingHttpHeaders | null | undefined;
};

function lowercased(
  target: Map<string, OutgoingHttpHeaders[string]>,
  headers: OutgoingHttpHeaders | null | undefined,
): void {
  const entries = Object.entries(headers ?? {});
  for (const [name, value] of entries) target.set(name.toLowerCase(), value);
}

function token(value: OutgoingHttpHeaders[string]): string | null {
  const values = Array.isArray(value) ? value : [value];
  const [only] = values;
  if (only == null || values.length !== 1) return null;
  return String(only).split(";", 1)[0]?.trim() ?? null;
}

export function responseHeaders(
  config: ResolvedConfig,
): Map<string, OutgoingHttpHeaders[string]> {
  const headers = new Map<string, OutgoingHttpHeaders[string]>();
  lowercased(
    headers,
    config.command === "build" ? config.preview.headers : config.server.headers,
  );
  return headers;
}

export function documentHeaders(
  config: ResolvedConfig,
): Map<string, OutgoingHttpHeaders[string]> {
  const headers = responseHeaders(config);
  for (const plugin of config.plugins) {
    const api: unknown = plugin.api;
    if (typeof api !== "object" || api == null) continue;
    const integration = Reflect.get(api, "nativium") as
      | IntegrationApi
      | undefined;
    lowercased(headers, integration?.documentHeaders?.());
  }
  return headers;
}

export function isCrossOriginIsolated(
  headers: Map<string, OutgoingHttpHeaders[string]>,
): boolean {
  const embedder = token(headers.get("cross-origin-embedder-policy"));
  return (
    token(headers.get("cross-origin-opener-policy")) === "same-origin" &&
    (embedder === "require-corp" || embedder === "credentialless")
  );
}

export function securityPolicies(
  headers: Map<string, OutgoingHttpHeaders[string]>,
): Array<{ text: string; disposition: "enforce" | "report" }> {
  const policies: Array<{ text: string; disposition: "enforce" | "report" }> =
    [];
  for (const [name, disposition] of [
    ["content-security-policy", "enforce"],
    ["content-security-policy-report-only", "report"],
  ] as const) {
    const value = headers.get(name);
    const values = Array.isArray(value) ? value : [value];
    for (const text of values)
      if (text != null) policies.push({ text: String(text), disposition });
  }
  return policies;
}

function joinedHeader(
  headers: Map<string, OutgoingHttpHeaders[string]>,
  name: string,
): string {
  const value = headers.get(name);
  return (Array.isArray(value) ? value : [value])
    .filter((text) => text != null)
    .map(String)
    .join(", ");
}

export function reportingEndpoints(
  headers: Map<string, OutgoingHttpHeaders[string]>,
): string {
  return joinedHeader(headers, "reporting-endpoints");
}

export function documentPolicy(
  headers: Map<string, OutgoingHttpHeaders[string]>,
): string {
  return joinedHeader(headers, "document-policy");
}
