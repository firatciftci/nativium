import type { Listed } from "./a11y-snapshot.ts";
import type { Screen } from "./side-by-side.ts";

type Color = [number, number, number];

export type Taken = { listed: Array<Listed>; screen: Screen; scale: number };
type Drawn = { ground: Color; ink: Color | null };

const INK = 32;
const LEAST_INK = 0.005;
const FAR = 64;
const MOST_OF_SCREEN = 0.15;

function distance(one: Color, two: Color): number {
  return Math.max(
    ...one.map((value, index) => Math.abs(value - (two[index] ?? 0))),
  );
}

function drawnIn({ frame }: Listed, { screen, scale }: Taken): Drawn | null {
  const [left, top, width, height] = frame;
  const x = Math.max(0, Math.round(left * scale));
  const y = Math.max(0, Math.round(top * scale));
  const right = Math.min(screen.width, Math.round((left + width) * scale));
  const bottom = Math.min(screen.height, Math.round((top + height) * scale));
  if (right <= x || bottom <= y) return null;
  const colors = new Map<number, number>();
  for (let row = y; row < bottom; row++)
    for (let column = x; column < right; column++) {
      const [red = 0, green = 0, blue = 0] = screen.pixel(column, row);
      const key = red * 65_536 + green * 256 + blue;
      colors.set(key, (colors.get(key) ?? 0) + 1);
    }
  let most = 0;
  let ground: Color = [0, 0, 0];
  const color = (key: number): Color => [
    Math.floor(key / 65_536),
    Math.floor(key / 256) % 256,
    key % 256,
  ];
  for (const [key, count] of colors)
    if (count > most) {
      most = count;
      ground = color(key);
    }
  const sum: Color = [0, 0, 0];
  let inked = 0;
  for (const [key, count] of colors) {
    const found = color(key);
    if (distance(found, ground) <= INK) continue;
    inked += count;
    for (const [index, value] of found.entries())
      sum[index] = (sum[index] ?? 0) + value * count;
  }
  const covered = inked / ((right - x) * (bottom - y));
  return {
    ground,
    ink:
      covered < LEAST_INK
        ? null
        : [
            Math.round(sum[0] / inked),
            Math.round(sum[1] / inked),
            Math.round(sum[2] / inked),
          ],
  };
}

function described({ ground, ink }: Drawn): string {
  return `${ink == null ? "nothing" : `rgb(${ink.join(" ")})`} on rgb(${ground.join(" ")})`;
}

function isDrawnAlike(one: Drawn, two: Drawn): boolean {
  if (distance(one.ground, two.ground) > FAR) return false;
  return one.ink == null || two.ink == null
    ? one.ink === two.ink
    : distance(one.ink, two.ink) <= FAR;
}

export function differing(twin: Screen, ours: Screen): number {
  if (twin.width !== ours.width || twin.height !== ours.height) return 1;
  let count = 0;
  let total = 0;
  for (let y = 0; y < twin.height; y += 2)
    for (let x = 0; x < twin.width; x += 2) {
      total += 1;
      const a = twin.pixel(x, y);
      const b = ours.pixel(x, y);
      if (a.some((value, index) => Math.abs(value - (b[index] ?? 0)) > INK))
        count += 1;
    }
  return count / total;
}

export function pixelDifferences(
  reference: Taken,
  ours: Taken,
): { share: number; lines: Array<string>; notes: Array<string> } {
  const share = differing(reference.screen, ours.screen);
  const lines =
    share > MOST_OF_SCREEN ? ["drawn differently: the whole screen"] : [];
  const notes: Array<string> = [];
  const rest = [...ours.listed];
  for (const entry of reference.listed) {
    const at = rest.findIndex(({ line }) => line === entry.line);
    if (at === -1) continue;
    const [match = entry] = rest.splice(at, 1);
    if (!entry.isLeaf || !match.isLeaf) continue;
    const wanted = drawnIn(entry, reference);
    const got = drawnIn(match, ours);
    if (wanted == null || got == null || isDrawnAlike(wanted, got)) continue;
    lines.push(`drawn differently: ${entry.line}`);
    notes.push(
      `${entry.line}: ${described(got)}, and the reference ${described(wanted)}`,
    );
  }
  return { share, lines, notes };
}

export async function agreed(
  take: () => Promise<Taken>,
  limit = 4,
): Promise<Taken | null> {
  const seen = new Set<string>();
  for (let count = 0; count < limit; count++) {
    const taken = await take();
    const tree = taken.listed.map(({ line }) => line).join("\n");
    if (seen.has(tree)) return taken;
    seen.add(tree);
  }
  return null;
}

export function hasReconnected(log: string): boolean {
  return /^\S+ disconnected\n(?:.*\n)*?\S+ connected$/m.test(log);
}
