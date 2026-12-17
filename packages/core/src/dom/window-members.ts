import { rememberCrashData } from "#web/crash-reporting";
import { exposeSecureMembers } from "#web/events";
import { isTrustworthy } from "#web/fetch";
import { idl, replaceable, slotted } from "#web/idl";

const INTERNAL = Symbol("window members");
const CRASH_REPORT_LIMIT = 65_536;
const BARS = [
  "locationbar",
  "menubar",
  "personalbar",
  "scrollbars",
  "statusbar",
  "toolbar",
];

function illegal(name: string, token: symbol | undefined): void {
  if (token !== INTERNAL)
    throw new TypeError(`Failed to construct '${name}': Illegal constructor`);
}

function required(
  method: string,
  owner: string,
  count: number,
  args: Array<unknown>,
): void {
  if (args.length < count)
    throw new TypeError(
      `Failed to execute '${method}' on '${owner}': ${count} argument${count === 1 ? "" : "s"} required, but only ${args.length} present.`,
    );
}

function converted<T extends string | number>(
  method: string,
  owner: string,
  value: unknown,
  convert: (value: unknown) => T,
): T {
  if (typeof value === "symbol")
    throw new TypeError(
      `Failed to execute '${method}' on '${owner}': Cannot convert a Symbol value to a ${typeof convert(0)}`,
    );
  return convert(value);
}

export class BarProp {
  constructor(token?: symbol) {
    illegal("BarProp", token);
  }

  get visible(): boolean {
    return true;
  }
}

idl(BarProp);

export class External {
  constructor(token?: symbol) {
    illegal("External", token);
  }

  AddSearchProvider(): void {}

  IsSearchProviderInstalled(): void {}
}

idl(External);

const crashReports = slotted<{
  state: "new" | "pending" | "ready";
  limit: number;
  entries: Map<string, string>;
}>();

function crashReportBytes(entries: Map<string, string>): number {
  const text = JSON.stringify(Object.fromEntries(entries)).replaceAll(
    /[<>]/gu,
    String.raw`\u003C`,
  );
  return new TextEncoder().encode(text).length + 4;
}

function unsigned64(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const whole = Math.trunc(value) % 2 ** 64;
  return whole < 0 ? whole + 2 ** 64 : whole;
}

function readyReport(
  self: object,
  method: string,
): { limit: number; entries: Map<string, string> } {
  const report = crashReports.slot(self);
  if (report.state !== "ready")
    throw new DOMException(
      `Failed to execute '${method}' on 'CrashReportContext': CrashReportContext is not initialized. Call initialize() and wait for it to resolve.`,
      "InvalidStateError",
    );
  return report;
}

export class CrashReportContext {
  constructor(token?: symbol) {
    illegal("CrashReportContext", token);
    crashReports.slots.set(this, {
      state: "new",
      limit: 0,
      entries: new Map(),
    });
  }

  async initialize(...args: Array<unknown>): Promise<void> {
    const report = crashReports.slot(this);
    required("initialize", "CrashReportContext", 1, args);
    if (report.state !== "new")
      throw new DOMException(
        "Failed to execute 'initialize' on 'CrashReportContext': The initialize() method has already been called.",
        "InvalidStateError",
      );
    report.state = "pending";
    const length = unsigned64(
      converted("initialize", "CrashReportContext", args[0], Number),
    );
    if (length > CRASH_REPORT_LIMIT)
      throw new DOMException(
        "The requested size is too large.",
        "NotAllowedError",
      );
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    report.limit = length;
    report.state = "ready";
  }

  set(...args: Array<unknown>): void {
    required("set", "CrashReportContext", 2, args);
    const key = converted("set", "CrashReportContext", args[0], String);
    const value = converted("set", "CrashReportContext", args[1], String);
    const report = readyReport(this, "set");
    report.entries.set(key, value);
    if (crashReportBytes(report.entries) <= report.limit) {
      rememberCrashData(report.entries);
      return;
    }
    report.entries.delete(key);
    throw new DOMException(
      "Failed to execute 'set' on 'CrashReportContext': The crash report data is too large to be stored in the requested buffer.",
      "NotAllowedError",
    );
  }

  delete(...args: Array<unknown>): void {
    required("delete", "CrashReportContext", 1, args);
    const key = converted("delete", "CrashReportContext", args[0], String);
    const report = readyReport(this, "delete");
    if (report.entries.delete(key)) rememberCrashData(report.entries);
  }
}

for (const [method, length] of [
  ["initialize", 1],
  ["set", 2],
  ["delete", 1],
] as const)
  Object.defineProperty(
    Reflect.get(CrashReportContext.prototype, method),
    "length",
    { value: length },
  );
idl(CrashReportContext);

function noop(name: string, length: number, count = 0): PropertyDescriptor {
  const body = {
    [name](...args: Array<unknown>): void {
      required(name, "Window", count, args);
      for (const value of args.slice(0, count))
        converted(name, "Window", value, Number);
    },
  }[name];
  Object.defineProperty(body, "length", { value: length });
  return { value: body, writable: true, enumerable: true, configurable: true };
}

export function installWindowMembers({
  origin,
  navigator,
}: {
  origin: () => string;
  navigator: () => unknown;
}): void {
  const state = { name: "", status: "" };
  const external = new External(INTERNAL);
  const crashReport = new CrashReportContext(INTERNAL);
  const bars = new Map(BARS.map((name) => [name, new BarProp(INTERNAL)]));
  const text = (key: "name" | "status"): PropertyDescriptor => {
    const accessors = {
      get [key](): string {
        return state[key];
      },
      set [key](value: unknown) {
        state[key] = String(value);
      },
    };
    return {
      ...Object.getOwnPropertyDescriptor(accessors, key),
      enumerable: true,
      configurable: true,
    };
  };
  const reader = (key: string, read: () => unknown): PropertyDescriptor => {
    const accessors = {
      get [key](): unknown {
        return read();
      },
    };
    return {
      ...Object.getOwnPropertyDescriptor(accessors, key),
      enumerable: true,
      configurable: true,
    };
  };
  const isSecure = (): boolean => {
    const url = URL.parse(origin());
    return url == null || isTrustworthy(url);
  };
  exposeSecureMembers(isSecure());
  Object.defineProperties(globalThis, {
    name: text("name"),
    status: text("status"),
    closed: reader("closed", () => false),
    isSecureContext: reader("isSecureContext", isSecure),
    originAgentCluster: reader("originAgentCluster", () => true),
    crashReport: reader("crashReport", () => crashReport),
    opener: replaceable(globalThis, "opener", () => null),
    clientInformation: replaceable(globalThis, "clientInformation", navigator),
    external: replaceable(globalThis, "external", () => external),
    ...Object.fromEntries(
      [...bars].map(([key, bar]) => [
        key,
        replaceable(globalThis, key, () => bar),
      ]),
    ),
    ...Object.fromEntries(
      ["screenX", "screenY", "screenLeft", "screenTop"].map((key) => [
        key,
        replaceable(globalThis, key, () => 0),
      ]),
    ),
    close: {
      value: function close(): void {
        console.warn(
          "Scripts may close only the windows that were opened by them.",
        );
      },
      writable: true,
      enumerable: true,
      configurable: true,
    },
    stop: noop("stop", 0),
    focus: noop("focus", 0),
    blur: noop("blur", 0),
    captureEvents: noop("captureEvents", 0),
    releaseEvents: noop("releaseEvents", 0),
    moveTo: noop("moveTo", 2, 2),
    moveBy: noop("moveBy", 2, 2),
    resizeTo: noop("resizeTo", 2, 2),
    resizeBy: noop("resizeBy", 2, 2),
  });
}

export function installAliases(): void {
  for (const [alias, name] of [
    ["WebKitCSSMatrix", "DOMMatrix"],
    ["webkitURL", "URL"],
  ] as const)
    Object.defineProperty(
      globalThis,
      alias,
      Object.getOwnPropertyDescriptor(globalThis, name) ?? {},
    );
}
