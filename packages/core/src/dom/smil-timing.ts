const FULL = /^(\d+):([0-5]\d):([0-5]\d(?:\.\d+)?)$/;
const PARTIAL = /^([0-5]\d):([0-5]\d(?:\.\d+)?)$/;
const COUNT = /^(\d+(?:\.\d*)?|\.\d+)(h|min|s|ms)?$/;
const SCALE: Record<string, number> = { h: 3600, min: 60, s: 1, ms: 0.001 };

export const SMIL_TAGS: ReadonlySet<string> = new Set([
  "animate",
  "set",
  "animateTransform",
]);

export function clockValue(text: string): number | null {
  const value = text.trim();
  const full = FULL.exec(value);
  if (full != null)
    return Number(full[1]) * 3600 + Number(full[2]) * 60 + Number(full[3]);
  const partial = PARTIAL.exec(value);
  if (partial != null) return Number(partial[1]) * 60 + Number(partial[2]);
  const count = COUNT.exec(value);
  if (count == null) return null;
  return Number(count[1]) * (SCALE[count[2] ?? "s"] ?? 1);
}

export function offsetValue(text: string): number | null {
  const value = text.trim();
  const clock = clockValue(value.replace(/^[+-]\s*/, ""));
  return clock == null ? null : value.startsWith("-") ? -clock : clock;
}

export function timeList(text: string): {
  offsets: Array<number>;
  isPlain: boolean;
} {
  const offsets: Array<number> = [];
  let isPlain = true;
  for (const part of text.split(";")) {
    const value = part.trim();
    if (value === "" || value === "indefinite") continue;
    const offset = offsetValue(value);
    if (offset == null) isPlain = false;
    else offsets.push(offset);
  }
  return { offsets, isPlain };
}
