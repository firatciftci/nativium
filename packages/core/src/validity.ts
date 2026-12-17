import type { TemporalRange } from "./temporal.ts";
import {
  formatTemporal,
  isTemporal,
  parseTemporal,
  sanitizeTemporal,
  serializeTemporal,
  temporalRange,
} from "./temporal.ts";
import { parseColor } from "./web/canvas-sources.ts";

type Attributes = Pick<ReadonlyMap<string, string>, "get" | "has">;

export type ValidityFlag =
  | "valueMissing"
  | "typeMismatch"
  | "patternMismatch"
  | "tooLong"
  | "tooShort"
  | "rangeUnderflow"
  | "rangeOverflow"
  | "stepMismatch"
  | "badInput"
  | "customError";

export type Constraints = {
  type: string;
  tag: string;
  value: string;
  rawValue: string;
  defaultValue: string | null;
  attributes: Attributes;
  isMissing: boolean;
  isUserEdited: boolean;
  customMessage: string;
  profile: "android" | "ios";
};

export type Validity = { flags: ReadonlySet<ValidityFlag>; message: string };

const FLOAT = /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:e[-+]?\d+)?$/i;
const LOCAL_PART = /^[\w!#$%&'*+./=?^`{|}~-]+$/;
const DOMAIN =
  /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?(?:\.[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?)*$/i;
const LENGTH_TYPES = new Set([
  "text",
  "search",
  "url",
  "tel",
  "email",
  "password",
]);
const MAX_SAFE_STEP = 2 ** 53;

export function parseNumber(text: string | undefined): number | null {
  if (text == null || !FLOAT.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

function decimalText(text: string): string {
  const match = /^(-?)(\d*)(?:\.(\d*))?(?:e([-+]?\d+))?$/i.exec(text);
  if (match == null) return text;
  let digits = `${match[2] ?? ""}${match[3] ?? ""}`.replace(/^0+/, "");
  if (digits === "") return "0";
  const [, sign = "", , fraction = "", power = "0"] = match;
  let exponent = Number(power) - fraction.length;
  while (exponent < 0 && digits.endsWith("0")) {
    digits = digits.slice(0, -1);
    exponent += 1;
  }
  if (exponent === 0) return `${sign}${digits}`;
  const adjusted = exponent + digits.length - 1;
  if (exponent < 0 && adjusted >= 0)
    return `${sign}${digits.slice(0, adjusted + 1)}.${digits.slice(adjusted + 1)}`;
  if (exponent < 0 && adjusted >= -6)
    return `${sign}0.${"0".repeat(-adjusted - 1)}${digits}`;
  const significant = digits.replace(/(?<=.)0+$/, "");
  const mantissa =
    significant.length > 1
      ? `${significant[0]}.${significant.slice(1)}`
      : significant;
  return `${sign}${mantissa}e${adjusted < 0 ? "" : "+"}${adjusted}`;
}

function stripNewlines(text: string): string {
  return text.replaceAll(/[\n\r]/g, "");
}

function trimWhitespace(text: string): string {
  return text.replaceAll(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, "");
}

function colorValue(value: string): string {
  const color = parseColor(trimWhitespace(value));
  if (color == null || color === "current") return "#000000";
  const [red, green, blue] = color;
  return `#${[red, green, blue]
    .map((channel) =>
      Math.round(Math.min(1, Math.max(0, channel)) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

function rangeValue(value: string, attributes: Attributes): string {
  const min = parseNumber(attributes.get("min")) ?? 0;
  const max = Math.max(min, parseNumber(attributes.get("max")) ?? 100);
  const range = numberRange(attributes, null);
  const step = range.step ?? 1;
  const number = Math.max(
    min,
    Math.min(max, parseNumber(value) ?? min + (max - min) / 2),
  );
  if (range.step == null) return String(tidy(number));
  const rounded = min + Math.round((number - min) / step) * step;
  return String(tidy(rounded > max ? rounded - step : rounded));
}

export function sanitizeValue(
  type: string,
  value: string,
  attributes: Attributes,
): string {
  switch (type) {
    case "text":
    case "search":
    case "tel":
    case "password": {
      return stripNewlines(value);
    }
    case "color": {
      return colorValue(value);
    }
    case "number": {
      return parseNumber(value) == null ? "" : value;
    }
    case "range": {
      return rangeValue(value, attributes);
    }
    case "url": {
      return trimWhitespace(stripNewlines(value));
    }
    case "email": {
      const stripped = trimWhitespace(stripNewlines(value));
      return attributes.has("multiple")
        ? stripped
            .split(",")
            .map((part) => trimWhitespace(part))
            .join(",")
        : stripped;
    }
    default: {
      return isTemporal(type) ? sanitizeTemporal(type, value) : value;
    }
  }
}

function asciiDomain(domain: string): string {
  if (/^\p{ASCII}*$/u.test(domain)) return domain;
  try {
    return new URL(`http://${domain}`).hostname;
  } catch {
    return domain;
  }
}

function isEmail(address: string): boolean {
  const at = address.indexOf("@");
  if (at === -1) return false;
  return (
    LOCAL_PART.test(address.slice(0, at)) &&
    DOMAIN.test(asciiDomain(address.slice(at + 1)))
  );
}

function hasValidDots(domain: string): boolean {
  return (
    domain === "" ||
    (!domain.startsWith(".") && !domain.endsWith(".") && !domain.includes(".."))
  );
}

function emailMessage(address: string, isMultiple: boolean): string {
  if (address === "") return "Please enter a non-empty email address.";
  const at = address.indexOf("@");
  if (at === -1)
    return `Please include an '@' in the email address. '${address}' is missing an '@'.`;
  const local = address.slice(0, at);
  const domain = address.slice(at + 1);
  if (local === "")
    return `Please enter a part followed by '@'. '${address}' is incomplete.`;
  if (domain === "")
    return `Please enter a part following '@'. '${address}' is incomplete.`;
  const badLocal = [...local].find((symbol) => !LOCAL_PART.test(symbol));
  if (badLocal != null)
    return `A part followed by '@' should not contain the symbol '${badLocal}'.`;
  const badDomain = [...asciiDomain(domain)].find(
    (symbol) => !/[a-z\d.-]/i.test(symbol),
  );
  if (badDomain != null)
    return `A part following '@' should not contain the symbol '${badDomain}'.`;
  if (!hasValidDots(domain))
    return `'.' is used at a wrong position in '${domain}'.`;
  return isMultiple
    ? "Please enter a comma separated list of email addresses."
    : "Please enter an email address.";
}

function invalidEmail(value: string, isMultiple: boolean): string | null {
  const addresses = isMultiple ? value.split(",") : [value];
  return addresses.find((address) => !isEmail(address)) ?? null;
}

function isURL(value: string): boolean {
  try {
    return new URL(value).href !== "";
  } catch {
    return false;
  }
}

function doesMatchPattern(pattern: string, value: string): boolean {
  for (const flags of ["v", "u"]) {
    let expression: RegExp;
    try {
      expression = new RegExp(`^(?:${pattern})$`, flags);
    } catch {
      continue;
    }
    return expression.test(value);
  }
  return true;
}

export type StepRange = {
  min: number;
  max: number;
  step: number | null;
  base: number;
  hasLimits: boolean;
};

function numberRange(
  attributes: Attributes,
  defaultValue: string | null,
): StepRange {
  const min = parseNumber(attributes.get("min"));
  const max = parseNumber(attributes.get("max"));
  const rawStep = attributes.get("step");
  const parsedStep = parseNumber(rawStep);
  const step =
    rawStep?.toLowerCase() === "any"
      ? null
      : parsedStep != null && parsedStep > 0
        ? parsedStep
        : 1;
  return {
    min: min ?? -Infinity,
    max: max ?? Infinity,
    step,
    base: min ?? parseNumber(defaultValue ?? undefined) ?? 0,
    hasLimits: min != null || max != null,
  };
}

function tidy(value: number): number {
  return Number(value.toPrecision(15));
}

const DAY_LENGTH = 86_400_000;

export function stepRange(
  type: string,
  attributes: Attributes,
  defaultValue: string | null,
): StepRange {
  if (isTemporal(type)) {
    const range = temporalRange(type, attributes, defaultValue);
    const isTime = type === "time";
    return {
      min: range.min ?? (isTime ? 0 : -Infinity),
      max: range.max ?? (isTime ? DAY_LENGTH - 1 : Infinity),
      step: range.step,
      base: range.base,
      hasLimits: range.min != null || range.max != null,
    };
  }
  const range = numberRange(attributes, defaultValue);
  if (type !== "range") return range;
  const min = Number.isFinite(range.min) ? range.min : 0;
  const max = Number.isFinite(range.max) ? range.max : 100;
  return { ...range, min, max: Math.max(min, max) };
}

export function applyStep(
  value: number,
  count: number,
  range: StepRange,
): number | null {
  const { min, max, base } = range;
  if (min > max) return null;
  const current = Number.isNaN(value) ? 0 : value;
  const step = range.step ?? 1;
  const highest = base + Math.floor(tidy((max - base) / step)) * step;
  if (highest < min) return null;
  let remaining = count;
  let next = current;
  if (isStepMismatch(current, range)) {
    const steps = tidy((current - base) / step);
    if (remaining < 0) {
      next = base + Math.floor(steps) * step;
      remaining += 1;
    } else if (remaining > 0) {
      next = base + Math.ceil(steps) * step;
      remaining -= 1;
    }
  }
  next += step * remaining;
  if (next < min) next = base + Math.ceil(tidy((min - base) / step)) * step;
  if (next > max) next = highest;
  const isBackward =
    (count > 0 && next < current) || (count < 0 && next > current);
  if (isBackward && !Number.isNaN(value)) return null;
  return tidy(next);
}

function isStepMismatch(value: number, range: StepRange): boolean {
  if (range.step == null) return false;
  const distance = Math.abs(value - range.base);
  if (distance / MAX_SAFE_STEP > range.step) return false;
  const remainder = Math.abs(
    distance - range.step * Math.round(distance / range.step),
  );
  return remainder > range.step / 2 ** 24;
}

function stepMessage(
  value: number,
  range: StepRange,
  format: (value: number) => string = String,
): string {
  const step = range.step ?? 1;
  const clamped = Math.max(range.min, Math.min(value, range.max));
  const rounded = range.base + Math.round((clamped - range.base) / step) * step;
  const first = tidy(
    rounded > range.max
      ? rounded - step
      : rounded < range.min
        ? rounded + step
        : rounded,
  );
  const second = tidy(first < value ? first + step : first - step);
  if (second < range.min || second > range.max)
    return `Please enter a valid value. The nearest valid value is ${format(first)}.`;
  const [low, high] = first < second ? [first, second] : [second, first];
  return `Please enter a valid value. The two nearest valid values are ${format(low)} and ${format(high)}.`;
}

function missingMessage(constraints: Constraints): string {
  if (constraints.tag === "select") return "Please select an item in the list.";
  switch (constraints.tag === "input" ? constraints.type : "") {
    case "checkbox": {
      return "Please check this box if you want to proceed.";
    }
    case "radio": {
      return "Please select one of these options.";
    }
    case "file": {
      return "Please select a file.";
    }
    default: {
      return "Please fill out this field.";
    }
  }
}

function lengthChecks(
  constraints: Constraints,
  add: (flag: ValidityFlag, message: string) => void,
): void {
  const { attributes, tag, type, value } = constraints;
  if (
    value === "" ||
    !constraints.isUserEdited ||
    !(tag === "textarea" || LENGTH_TYPES.has(type))
  )
    return;
  const { length } = value;
  const current = `${length} character${length === 1 ? "" : "s"}`;
  const max = parseNumber(attributes.get("maxlength"));
  if (max != null && max >= 0 && length > max)
    add(
      "tooLong",
      `Please shorten this text to ${max} characters or less (you are currently using ${current}).`,
    );
  const min = parseNumber(attributes.get("minlength"));
  if (min != null && min >= 0 && length < min)
    add(
      "tooShort",
      `Please lengthen this text to ${min} characters or more (you are currently using ${current}).`,
    );
}

function numberChecks(
  constraints: Constraints,
  add: (flag: ValidityFlag, message: string) => void,
): void {
  const value = parseNumber(constraints.value);
  if (value == null || constraints.type !== "number") return;
  const range = numberRange(constraints.attributes, constraints.defaultValue);
  const min = decimalText(constraints.attributes.get("min") ?? "");
  const max = decimalText(constraints.attributes.get("max") ?? "");
  const reversed = `Minimum value (${min}) must be less than the maximum value (${max}).`;
  const isReversed = range.min > range.max;
  if (value < range.min)
    add(
      "rangeUnderflow",
      isReversed ? reversed : `Value must be greater than or equal to ${min}.`,
    );
  if (value > range.max)
    add(
      "rangeOverflow",
      isReversed ? reversed : `Value must be less than or equal to ${max}.`,
    );
  if (isStepMismatch(value, range))
    add("stepMismatch", stepMessage(value, range));
}

function wrappedLimits(
  isUnder: boolean,
  isOver: boolean,
  [later = "", earlier = "", between = ""]: Array<string>,
  add: (flag: ValidityFlag | null, message: string) => void,
): void {
  if (isUnder && isOver) {
    add("rangeUnderflow", between);
    add("rangeOverflow", "");
  } else if (isUnder) add(null, later);
  else if (isOver) add(null, earlier);
}

function temporalLimits(
  type: string,
  value: number,
  range: TemporalRange,
  add: (flag: ValidityFlag | null, message: string) => void,
): void {
  const { min, max } = range;
  const text = (limit: number | null): string =>
    limit == null ? "" : formatTemporal(type, limit);
  const isUnder = min != null && value < min;
  const isOver = max != null && value > max;
  const isReversed = min != null && max != null && min > max;
  const later = `Value must be ${text(min)} or later.`;
  const earlier = `Value must be ${text(max)} or earlier.`;
  if (isReversed && type === "time") {
    wrappedLimits(
      isUnder,
      isOver,
      [later, earlier, `Value must be between ${text(min)} and ${text(max)}.`],
      add,
    );
    return;
  }
  const reversed = `Minimum date (${text(min)}) must come before Maximum date (${text(max)}).`;
  if (isUnder) add("rangeUnderflow", isReversed ? reversed : later);
  if (isOver) add("rangeOverflow", isReversed ? reversed : earlier);
}

function temporalChecks(
  constraints: Constraints,
  add: (flag: ValidityFlag | null, message: string) => void,
): void {
  const { type } = constraints;
  const value = parseTemporal(type, constraints.value);
  if (value == null) return;
  const range = temporalRange(
    type,
    constraints.attributes,
    constraints.defaultValue,
  );
  temporalLimits(type, value, range, add);
  const steps: StepRange = {
    min: range.min ?? -Infinity,
    max: range.max ?? Infinity,
    step: range.step,
    base: range.base,
    hasLimits: false,
  };
  if (range.min != null && range.max != null && range.min > range.max) {
    steps.min = -Infinity;
    steps.max = Infinity;
  }
  if (!isStepMismatch(value, steps)) return;
  const isSecondShown =
    type !== "date" &&
    type !== "month" &&
    type !== "week" &&
    (range.step ?? 0) % 60_000 !== 0;
  add(
    "stepMismatch",
    stepMessage(value, steps, (each) =>
      formatTemporal(type, each, isSecondShown),
    ),
  );
}

function formatChecks(
  { attributes, type, value }: Constraints,
  add: (flag: ValidityFlag, message: string) => void,
): void {
  const isMultiple = attributes.has("multiple");
  if (type === "email") {
    const invalid = invalidEmail(value, isMultiple);
    if (invalid != null) add("typeMismatch", emailMessage(invalid, isMultiple));
  } else if (type === "url" && !isURL(value))
    add("typeMismatch", "Please enter a URL.");
  const pattern = attributes.get("pattern");
  if (pattern == null || !LENGTH_TYPES.has(type)) return;
  const values = type === "email" && isMultiple ? value.split(",") : [value];
  if (values.some((part) => !doesMatchPattern(pattern, part)))
    add("patternMismatch", "Please match the requested format.");
}

const SAFARI_MISSING = new Map([
  ["checkbox", "Select this checkbox"],
  ["radio", "Select one of these options"],
  ["file", "Select a file"],
]);

function safariLimit(constraints: Constraints, name: "min" | "max"): string {
  const { attributes, defaultValue, type } = constraints;
  if (!isTemporal(type)) return decimalText(attributes.get(name) ?? "");
  const limit = temporalRange(type, attributes, defaultValue)[name];
  return limit == null ? "" : serializeTemporal(type, limit);
}

function safariCharacters(attributes: Attributes, name: string): string {
  const count = parseNumber(attributes.get(name));
  return count === 1 ? "one character" : `${count} characters`;
}

function safariMessage(
  constraints: Constraints,
  flags: ReadonlySet<ValidityFlag>,
): string {
  const { attributes, tag, type } = constraints;
  const title = attributes.get("title") ?? "";
  const messages: Array<[ValidityFlag, () => string]> = [
    ["customError", () => constraints.customMessage],
    ["badInput", () => "Enter a number"],
    [
      "valueMissing",
      () =>
        tag === "select"
          ? "Select an item in the list"
          : ((tag === "input" ? SAFARI_MISSING.get(type) : null) ??
            "Fill out this field"),
    ],
    [
      "typeMismatch",
      () => (type === "url" ? "Enter a URL" : "Enter an email address"),
    ],
    [
      "patternMismatch",
      () =>
        title === ""
          ? "Match the requested format"
          : `Match the requested format: ${title}`,
    ],
    [
      "tooShort",
      () => `Use at least ${safariCharacters(attributes, "minlength")}`,
    ],
    [
      "tooLong",
      () => `Use no more than ${safariCharacters(attributes, "maxlength")}`,
    ],
    [
      "rangeUnderflow",
      () =>
        `Value must be greater than or equal to ${safariLimit(constraints, "min")}`,
    ],
    [
      "rangeOverflow",
      () =>
        `Value must be less than or equal to ${safariLimit(constraints, "max")}`,
    ],
    ["stepMismatch", () => "Enter a valid value"],
  ];
  for (const [flag, message] of messages) if (flags.has(flag)) return message();
  return "";
}

export function validate(constraints: Constraints): Validity {
  const flags = new Set<ValidityFlag>();
  const messages: Array<string> = [];
  const add = (flag: ValidityFlag | null, message: string): void => {
    if (flag != null) flags.add(flag);
    if (message !== "") messages.push(message);
  };
  const isInput = constraints.tag === "input";
  if (
    isInput &&
    constraints.value === "" &&
    constraints.isUserEdited &&
    constraints.rawValue !== "" &&
    constraints.type === "number"
  )
    add("badInput", "Please enter a number.");
  if (constraints.isMissing) add("valueMissing", missingMessage(constraints));
  if (isInput && constraints.value !== "") formatChecks(constraints, add);
  lengthChecks(constraints, add);
  if (isInput) numberChecks(constraints, add);
  if (isInput && isTemporal(constraints.type)) temporalChecks(constraints, add);
  if (constraints.customMessage !== "") {
    flags.add("customError");
    messages.unshift(constraints.customMessage);
  }
  return {
    flags,
    message:
      constraints.profile === "ios"
        ? safariMessage(constraints, flags)
        : (messages[0] ?? ""),
  };
}

function temporalState(
  type: string,
  value: string,
  attributes: Attributes,
): "in" | "out" | null {
  const number = parseTemporal(type, value);
  if (number == null) return "in";
  const { min, max } = temporalRange(type, attributes, null);
  if (min == null && max == null) return null;
  const isUnder = min != null && number < min;
  const isOver = max != null && number > max;
  if (type === "time" && min != null && max != null && min > max)
    return isUnder && isOver ? "out" : "in";
  return isUnder || isOver ? "out" : "in";
}

export function valueAsNumber(type: string, value: string): number {
  if (type === "number" || type === "range") return parseNumber(value) ?? NaN;
  return parseTemporal(type, value) ?? NaN;
}

export function rangeState(
  type: string,
  value: string,
  attributes: Attributes,
  defaultValue: string | null,
): "in" | "out" | null {
  if (type === "range") return "in";
  if (isTemporal(type)) return temporalState(type, value, attributes);
  if (type !== "number") return null;
  const number = parseNumber(value);
  if (number == null) return "in";
  const range = numberRange(attributes, defaultValue);
  if (!range.hasLimits) return null;
  return number < range.min || number > range.max ? "out" : "in";
}
