import { held } from "./callback-realms.ts";
import { idl, slotted } from "./idl.ts";

const INTERNAL = Symbol("reporting");
const BUFFER_LIMIT = 100;

function illegal(name: string, token: symbol | undefined): void {
  if (token !== INTERNAL)
    throw new TypeError(`Failed to construct '${name}': Illegal constructor`);
}

export class ReportBody {
  constructor(token?: symbol) {
    illegal("ReportBody", token);
  }

  toJSON(): Record<string, unknown> {
    return {};
  }
}

idl(ReportBody);

export type CSPViolation = {
  sourceFile: string | null;
  lineNumber: number | null;
  columnNumber: number | null;
  documentURL: string;
  referrer: string | null;
  blockedURL: string | null;
  effectiveDirective: string;
  originalPolicy: string;
  sample: string | null;
  disposition: string;
  statusCode: number;
};

const violations = slotted<CSPViolation>();

export class CSPViolationReportBody extends ReportBody {
  constructor(token?: symbol, violation?: CSPViolation) {
    illegal("CSPViolationReportBody", token);
    super(token);
    if (violation != null) violations.slots.set(this, violation);
  }

  get documentURL(): string {
    return violations.slot(this).documentURL;
  }

  get referrer(): string | null {
    return violations.slot(this).referrer;
  }

  get blockedURL(): string | null {
    return violations.slot(this).blockedURL;
  }

  get effectiveDirective(): string {
    return violations.slot(this).effectiveDirective;
  }

  get originalPolicy(): string {
    return violations.slot(this).originalPolicy;
  }

  get sourceFile(): string | null {
    return violations.slot(this).sourceFile;
  }

  get sample(): string | null {
    return violations.slot(this).sample;
  }

  get disposition(): string {
    return violations.slot(this).disposition;
  }

  get statusCode(): number {
    return violations.slot(this).statusCode;
  }

  get lineNumber(): number | null {
    return violations.slot(this).lineNumber;
  }

  get columnNumber(): number | null {
    return violations.slot(this).columnNumber;
  }

  override toJSON(): Record<string, unknown> {
    return { ...violations.slot(this) };
  }
}

idl(CSPViolationReportBody);

const reports = slotted<{
  type: string;
  url: string;
  body: ReportBody | null;
}>();

export class Report {
  constructor(token: symbol, type: string, url: string, body: ReportBody) {
    illegal("Report", token);
    reports.slots.set(this, { type, url, body });
  }

  get type(): string {
    return reports.slot(this).type;
  }

  get url(): string {
    return reports.slot(this).url;
  }

  get body(): ReportBody | null {
    return reports.slot(this).body;
  }

  toJSON(): Record<string, unknown> {
    const { type, url, body } = reports.slot(this);
    return { type, url, body: body?.toJSON() ?? null };
  }
}

idl(Report);
Reflect.deleteProperty(Report.prototype, "constructor");

type ReportingCallback = (
  reports: Array<Report>,
  observer: ReportingObserver,
) => void;

type ObserverSlot = {
  context: Context;
  callback: ReportingCallback;
  types: Array<string> | null;
  isBuffered: boolean;
  queue: Array<Report>;
  isScheduled: boolean;
};

type Context = { registered: Set<ReportingObserver>; buffer: Array<Report> };

export const reportingHooks: { owner: () => object | null } = {
  owner: () => null,
};

const observers = slotted<ObserverSlot>();
const contexts = new WeakMap<object, Context>();

function contextOf(owner: object | null): Context {
  const key = owner ?? reportingHooks;
  const found = contexts.get(key);
  if (found != null) return found;
  const context: Context = { registered: new Set(), buffer: [] };
  contexts.set(key, context);
  return context;
}

function deliver(observer: ReportingObserver, report: Report): void {
  const slot = observers.slot(observer);
  if (slot.types != null && !slot.types.includes(reports.slot(report).type))
    return;
  slot.queue.push(report);
  if (slot.isScheduled) return;
  slot.isScheduled = true;
  setTimeout(() => {
    slot.isScheduled = false;
    if (slot.queue.length === 0) return;
    const records = slot.queue;
    slot.queue = [];
    slot.callback.call(observer, records, observer);
  }, 0);
}

const CONSTRUCT = "Failed to construct 'ReportingObserver': ";

function typesOf(options: object): Array<string> | null {
  const types: unknown = Reflect.get(options, "types");
  if (types === undefined) return null;
  if (
    typeof types !== "object" ||
    types == null ||
    typeof Reflect.get(types, Symbol.iterator) !== "function"
  )
    throw new TypeError(
      `${CONSTRUCT}Failed to read the 'types' property from 'ReportingObserverOptions': The provided value cannot be converted to a sequence.`,
    );
  return [...(types as Iterable<unknown>)].map(String);
}

export class ReportingObserver {
  constructor(...args: Array<unknown>) {
    if (args.length === 0)
      throw new TypeError(
        `${CONSTRUCT}1 argument required, but only 0 present.`,
      );
    const [callback, options = {}] = args;
    if (typeof callback !== "function")
      throw new TypeError(`${CONSTRUCT}parameter 1 is not of type 'Function'.`);
    if (options !== null && typeof options !== "object")
      throw new TypeError(
        `${CONSTRUCT}The provided value is not of type 'ReportingObserverOptions'.`,
      );
    const dictionary = options ?? {};
    observers.slots.set(this, {
      context: contextOf(reportingHooks.owner()),
      callback: held(callback as ReportingCallback),
      types: typesOf(dictionary),
      isBuffered: Boolean(Reflect.get(dictionary, "buffered")),
      queue: [],
      isScheduled: false,
    });
  }

  observe(): void {
    const slot = observers.slot(this);
    const { registered, buffer } = slot.context;
    if (registered.has(this)) return;
    registered.add(this);
    if (!slot.isBuffered) return;
    slot.isBuffered = false;
    for (const report of buffer) deliver(this, report);
  }

  disconnect(): void {
    observers.slot(this).context.registered.delete(this);
  }

  takeRecords(): Array<Report> {
    const slot = observers.slot(this);
    const records = slot.queue;
    slot.queue = [];
    return records;
  }
}

Object.defineProperty(ReportingObserver, "length", { value: 1 });
idl(ReportingObserver);

export function queueReport(
  owner: object | null,
  type: string,
  url: string,
  body: ReportBody,
): void {
  const { registered, buffer } = contextOf(owner);
  const report = new Report(INTERNAL, type, url, body);
  buffer.push(report);
  if (buffer.length > BUFFER_LIMIT) buffer.shift();
  for (const observer of registered) deliver(observer, report);
}

export function cspViolationBody(
  violation: CSPViolation,
): CSPViolationReportBody {
  return new CSPViolationReportBody(INTERNAL, violation);
}

export const reportingGlobals = {
  ReportingObserver,
  ReportBody,
  CSPViolationReportBody,
};
