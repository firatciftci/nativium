export type Result = {
  name: string;
  ok: boolean;
  failures: Array<string>;
  observed: Record<string, unknown>;
  ms: number;
  typing?: { selector: string; text: string };
};

export type Probe = {
  equal: (label: string, actual: unknown, expected: unknown) => void;
  near: (
    label: string,
    actual: number,
    expected: number,
    tolerance?: number,
  ) => void;
  ok: (label: string, isTrue: boolean, detail?: unknown) => void;
  observe: (label: string, value: unknown) => void;
  waitFor: (
    label: string,
    isDone: () => boolean | Promise<boolean>,
    timeout?: number,
  ) => Promise<void>;
  color: (
    label: string,
    source: CanvasImageSource,
    x: number,
    y: number,
    expected: [number, number, number],
  ) => void;
};

export type Typing = {
  selector: string;
  text: string;
  verify: (probe: Probe) => Promise<void>;
};

export type Route = (
  root: HTMLElement,
  probe: Probe,
) => Promise<Typing | undefined>;

function show(value: unknown): string {
  try {
    return value === undefined || typeof value === "function"
      ? String(value)
      : JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function isEqual(a: unknown, b: unknown): boolean {
  return show(a) === show(b);
}

export function sample(
  source: CanvasImageSource,
  x: number,
  y: number,
): [number, number, number, number] {
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (context == null) return [0, 0, 0, 0];
  context.drawImage(source, x, y, 1, 1, 0, 0, 1, 1);
  const [r = 0, g = 0, b = 0, a = 0] = context.getImageData(0, 0, 1, 1).data;
  return [r, g, b, a];
}

export function newProbe(
  failures: Array<string>,
  observed: Record<string, unknown>,
): Probe {
  const fail = (line: string): void => {
    failures.push(line);
  };
  return {
    equal(label, actual, expected) {
      if (!isEqual(actual, expected))
        fail(`${label}: wanted ${show(expected)}, got ${show(actual)}`);
    },
    near(label, actual, expected, tolerance = 1) {
      if (Math.abs(actual - expected) > tolerance || Number.isNaN(actual))
        fail(`${label}: wanted ${expected} ± ${tolerance}, got ${actual}`);
    },
    ok(label, isTrue, detail) {
      if (!isTrue)
        fail(detail === undefined ? label : `${label}: ${show(detail)}`);
    },
    observe(label, value) {
      observed[label] = value;
    },
    async waitFor(label, isDone, timeout = 10_000) {
      const started = performance.now();
      let last: unknown = null;
      while (performance.now() - started < timeout) {
        try {
          if (await isDone()) return;
          last = false;
        } catch (error) {
          last = String(error);
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      throw new Error(`timed out waiting for ${label} (last: ${show(last)})`);
    },
    color(label, source, x, y, expected) {
      const [r, g, b, a] = sample(source, x, y);
      const isClose =
        Math.abs(r - expected[0]) <= 12 &&
        Math.abs(g - expected[1]) <= 12 &&
        Math.abs(b - expected[2]) <= 12 &&
        a > 200;
      if (!isClose)
        fail(
          `${label}: wanted rgb(${expected.join(", ")}) at ${x}, ${y}, got rgba(${r}, ${g}, ${b}, ${a})`,
        );
    },
  };
}
