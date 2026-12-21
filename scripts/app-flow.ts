export type Step<T> = {
  name: string;
  check: (target: T) => Promise<boolean>;
  recover?: (target: T) => Promise<boolean>;
};

export async function isEveryStepPassing<T>(
  steps: Array<Step<T>>,
  target: T,
  say: (line: string) => void,
): Promise<boolean> {
  let hasPassed = true;
  for (const [index, { check, recover }] of steps.entries()) {
    if (await check(target)) continue;
    hasPassed = false;
    say(`  step ${index + 1} of ${steps.length} failed`);
    if (recover != null && (await recover(target))) continue;
    for (const [at, { name }] of steps.entries())
      if (at > index)
        say(`  step ${at + 1} of ${steps.length} not run: ${name}`);
    break;
  }
  return hasPassed;
}
