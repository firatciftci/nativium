const DIGITS =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function vlq(value: number): string {
  let rest = value < 0 ? (-value << 1) | 1 : value << 1;
  let text = "";
  do {
    const digit = rest & 31;
    rest >>>= 5;
    text += DIGITS[rest > 0 ? digit | 32 : digit];
  } while (rest > 0);
  return text;
}

export function sourceMap(
  source: string,
  mappings: ReadonlyArray<ReadonlyArray<ReadonlyArray<number>>>,
): string {
  const previous = [0, 0, 0, 0];
  const lines: Array<string> = [];
  for (const line of mappings) {
    previous[0] = 0;
    const segments: Array<string> = [];
    for (const segment of line) {
      let text = "";
      for (const [index, value] of segment.slice(0, 4).entries()) {
        text += vlq(value - (previous[index] ?? 0));
        previous[index] = value;
      }
      segments.push(text);
    }
    lines.push(segments.join(","));
  }
  return JSON.stringify({
    version: 3,
    sources: [source],
    names: [],
    mappings: lines.join(";"),
  });
}
