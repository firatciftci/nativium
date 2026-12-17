import type { CrashRecord } from "#web/crash-reports.native";
import CrashReports from "#web/crash-reports.native";
import { internalFetch } from "#web/csp";
import { isTrustworthy } from "#web/fetch";

const REPORTING_ENDPOINTS = "";
const DOCUMENT_POLICY = "";
const ENDPOINT =
  /\s*([\w*.-]+)\s*=\s*"((?:[^"\\]|\\.)*)"\s*(?:;[^,]*)?(?:,|$)/gy;
const STACK_POLICY = "include-js-call-stacks-in-crash-reports";
const STACK_LIMIT = 10;
const ANONYMOUS = "?anon_";
const state = {
  header: REPORTING_ENDPOINTS,
  policy: DOCUMENT_POLICY,
  url: "",
  data: "{}",
};

type TraceFrame = {
  name?: string;
  category?: string;
  parent?: number;
  funcVirtAddr?: string;
  offset?: string;
  url?: string;
  line?: string;
};

type Trace = {
  samples?: Array<{ sf?: number }>;
  stackFrames?: Record<string, TraceFrame>;
};

export function setReportingEndpoints(header: string): void {
  state.header = header;
}

export function setDocumentPolicy(header: string): void {
  state.policy = header;
}

function hasStackPolicy(): boolean {
  let isIncluded = false;
  for (const member of state.policy.split(",")) {
    const [key = "", value] = (member.split(";", 1)[0] ?? "")
      .split("=")
      .map((part) => part.trim());
    if (key === STACK_POLICY) isIncluded = value == null || value === "?1";
  }
  return isIncluded;
}

function frameText(frame: TraceFrame): string | undefined {
  const label = frame.name ?? "";
  if (frame.category === "Native")
    return `${label.replace(/^\[\w+\] /, "")} (native)`;
  if (frame.category !== "JavaScript") return undefined;
  let name = label;
  let location: string;
  if (frame.line != null) {
    const open = label.lastIndexOf("(");
    name = label.slice(0, open);
    location = label.slice(open + 1, -1);
  } else if (frame.funcVirtAddr != null && frame.offset != null) {
    const column = Number(frame.funcVirtAddr) + Number(frame.offset);
    location = `address at ${frame.url ?? "unknown"}:1:${column}`;
  } else return undefined;
  return name === "" || name.startsWith(ANONYMOUS)
    ? location
    : `${name} (${location})`;
}

export function traceStack(text: string): string | undefined {
  let trace: Trace;
  try {
    trace = JSON.parse(text) as Trace;
  } catch {
    return undefined;
  }
  const frames = trace.stackFrames ?? {};
  let id = trace.samples?.at(-1)?.sf;
  let stack = "";
  let count = 0;
  while (id != null && count < STACK_LIMIT) {
    const frame: TraceFrame | undefined = frames[String(id)];
    if (frame == null) break;
    const line = frameText(frame);
    if (line != null) {
      stack += `\n    at ${line}`;
      count += 1;
    }
    id = frame.parent;
  }
  return stack === "" ? undefined : stack;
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
  const stack =
    crash.reason === "unresponsive" && hasStackPolicy()
      ? traceStack(crash.trace)
      : undefined;
  return {
    age: Math.max(0, Date.now() - crash.time),
    type: "crash",
    url: strippedURL(crash.url),
    user_agent: navigator.userAgent,
    body: {
      ...(crash.reason !== "" && { reason: crash.reason }),
      ...(stack != null && { stack }),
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
