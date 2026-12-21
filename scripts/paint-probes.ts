export function measuredProbes<T>(
  tags: Array<string>,
  [marker, ...probes]: Array<T>,
  [gotMarker, ...gotProbes]: Array<T>,
  measure: (index: number, wanted: [T, T], got: [T, T]) => string,
): Array<string> {
  return tags.map((tag, index) => {
    const probe = probes[index];
    const got = gotProbes[index];
    return marker == null || gotMarker == null || probe == null || got == null
      ? `probe ${index}: not measured: ${tag}`
      : measure(index, [marker, probe], [gotMarker, got]);
  });
}

export function isEveryProbeRight(lines: Array<string>): boolean {
  return lines.every((line) => /^probe \d+: 0 wrong/.test(line));
}
