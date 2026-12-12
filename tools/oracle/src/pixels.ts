export type Image = { data: ArrayLike<number>; width: number; height: number };

function channelDifference(
  expected: Image,
  actual: Image,
  from: number,
  to: number,
): number {
  let difference = 0;
  for (let channel = 0; channel < 4; channel++)
    difference = Math.max(
      difference,
      Math.abs(
        (expected.data[from + channel] ?? 0) - (actual.data[to + channel] ?? 0),
      ),
    );
  return difference;
}

function nearest(expected: Image, actual: Image, x: number, y: number): number {
  const { width, height } = expected;
  let best = 255;
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      const [nx, ny] = [x + dx, y + dy];
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      best = Math.min(
        best,
        channelDifference(
          expected,
          actual,
          (ny * width + nx) * 4,
          (y * width + x) * 4,
        ),
      );
    }
  return best;
}

export function mismatch(
  expected: Image,
  actual: Image,
  tolerance = 16,
  ignored?: ArrayLike<number>,
): { share: number; wrong: number } {
  let compared = 0;
  let off = 0;
  let wrong = 0;
  for (let y = 0; y < expected.height; y++)
    for (let x = 0; x < expected.width; x++) {
      if ((ignored?.[y * expected.width + x] ?? 0) > 0) continue;
      compared++;
      const difference = nearest(expected, actual, x, y);
      if (difference > tolerance) off++;
      if (difference > 64) wrong++;
    }
  const share = compared === 0 ? 0 : off / compared;
  return { share: share > 0.02 ? share : 0, wrong: wrong > 20 ? wrong : 0 };
}

export function exactMismatch(expected: Image, actual: Image): number {
  let wrong = 0;
  for (let at = 0; at < expected.width * expected.height * 4; at += 4)
    if (channelDifference(expected, actual, at, at) > 64) wrong++;
  return wrong;
}
