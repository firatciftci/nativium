import type { CrashRecord } from "#web/crash-reports.native";
import CrashReports from "#web/crash-reports.native";
import { internalFetch } from "#web/csp";
import { isTrustworthy } from "#web/fetch";

const REPORTING_ENDPOINTS = "";
const ENDPOINT =
  /\s*([\w*.-]+)\s*=\s*"((?:[^"\\]|\\.)*)"\s*(?:;[^,]*)?(?:,|$)/gy;
const state = { header: REPORTING_ENDPOINTS, url: "", data: "{}" };

export function setReportingEndpoints(header: string): void {
  state.header = header;
}

export function reportingEndpoints(base: string): Map<string, string> {
  const endpoints = new Map<string, string>();
  ENDPOINT.lastIndex = 0;
  for (const [, name, value] of state.header.matchAll(ENDPOINT)) {
    if (name == null || value == null) continue;
    const url = URL.parse(value.replaceAll(/\\(.)/g, "$1"), base);
    if (url != null && isTrustworthy(url)) endpoints.set(name, url.href);
  }
  return endpoints;
}

function strippedURL(text: string): string {
  const url = URL.parse(text);
  if (url == null) return text;
  url.hash = "";
  url.username = "";
  url.password = "";
  return url.href;
}

export function rememberCrashData(entries: Map<string, string>): void {
  state.data = JSON.stringify(Object.fromEntries(entries));
  if (CrashReports.supported) CrashReports.remember(state.url, state.data);
}

export function rememberCrashURL(url: string): void {
  state.url = url;
  if (CrashReports.supported) CrashReports.remember(state.url, state.data);
}

function report(crash: CrashRecord): Record<string, unknown> {
  const data = JSON.parse(crash.data) as Record<string, string>;
  return {
    age: Math.max(0, Date.now() - crash.time),
    type: "crash",
    url: strippedURL(crash.url),
    user_agent: navigator.userAgent,
    body: {
      ...(crash.reason !== "" && { reason: crash.reason }),
      is_top_level: true,
      visibility_state: crash.visible ? "visible" : "hidden",
      ...(Object.keys(data).length > 0 && { crash_report_api: data }),
    },
  };
}

function crashEndpoint(base: string): string | undefined {
  const endpoints = reportingEndpoints(base);
  return endpoints.get("crash-reporting") ?? endpoints.get("default");
}

export async function deliverCrashReports(): Promise<void> {
  if (!CrashReports.supported || crashEndpoint(state.url) == null) return;
  const crashes = await CrashReports.takeCrashes();
  for (const crash of crashes) {
    const target = crashEndpoint(crash.url);
    if (target == null) continue;
    try {
      await internalFetch(target, {
        method: "POST",
        body: JSON.stringify([report(crash)]),
        headers: { "content-type": "application/reports+json" },
        credentials: "same-origin",
        keepalive: true,
      });
    } catch {}
  }
}
