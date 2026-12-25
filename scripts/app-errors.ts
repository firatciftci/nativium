export type Excuse = { from: number; to: number; why: string };

const KNOWN_ON_IOS = new Set(["Uncaught the page is closed"]);

const UNCAUGHT = /^\[[^\]\n]+\] (Uncaught\b.*(?:\n {4}at .*)?)/gm;

export function judgeAppErrors(
  output: string,
  {
    platform,
    excuses = [],
  }: { platform?: string | undefined; excuses?: Array<Excuse> } = {},
): { counted: Array<string>; noted: Array<string> } {
  const counted: Array<string> = [];
  const noted: Array<string> = [];
  for (const { index, 1: text = "" } of output.matchAll(UNCAUGHT)) {
    const error = text.replace(/\s*\n\s*/, " ");
    const why =
      excuses.find(({ from, to }) => index >= from && index < to)?.why ??
      (platform === "ios" && KNOWN_ON_IOS.has(error)
        ? "tools/exclusions.yaml says why"
        : null);
    if (why == null) counted.push(`app error: ${error}`);
    else noted.push(`expected app error: ${error} (${why})`);
  }
  return { counted, noted };
}
