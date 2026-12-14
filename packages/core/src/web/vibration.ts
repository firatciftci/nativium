const PATTERN_LENGTH_MAX = 99;
const DURATION_MAX = 10_000;

export function sanitizedVibration(pattern: Array<number>): Array<number> {
  const durations = pattern
    .slice(0, PATTERN_LENGTH_MAX)
    .map((duration) => Math.min(duration, DURATION_MAX));
  if (durations.length % 2 === 0) durations.pop();
  return durations;
}
