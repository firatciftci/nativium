export type Running = Map<string, { deadline: number; at: string }>;

export function nextBudget(
  running: Running,
  now: number,
  idle: { budget: number; at: string },
): { budget: number; at: string } {
  let latest: { deadline: number; at: string } | null = null;
  for (const test of running.values())
    if (latest == null || test.deadline > latest.deadline) latest = test;
  return latest == null
    ? idle
    : { budget: Math.max(1, latest.deadline - now), at: latest.at };
}
