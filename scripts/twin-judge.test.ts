import { expect, it } from "vitest";
import type { Taken } from "./twin-judge.ts";
import { agreed, hasReconnected, pixelDifferences } from "./twin-judge.ts";

type Color = [number, number, number];

const WHITE: Color = [255, 255, 255];
const BLACK: Color = [0, 0, 0];
const BLUE: Color = [51, 102, 255];
const SAVE = 'button "Save" [button]';
const POPUP = 'other "dismiss popup"';

function taken({
  at = 10,
  ground = WHITE,
  ink = BLACK,
  line = SAVE,
  sheet,
}: {
  at?: number;
  ground?: Color;
  ink?: Color;
  line?: string;
  sheet?: number;
} = {}): Taken {
  return {
    scale: 2,
    listed: [
      { line: 'other "main"', frame: [0, 0, 50, 50], isLeaf: false },
      sheet == null
        ? { line, frame: [5, at / 2, 20, 10], isLeaf: true }
        : { line: POPUP, frame: [-50, -50, 150, 150], isLeaf: true },
    ],
    screen: {
      width: 100,
      height: 100,
      pixel: (x, y) => {
        if (sheet != null && y >= sheet && y < sheet + 40)
          return [128, 128, 128];
        const isInside = x >= 10 && x < 50 && y >= at && y < at + 20;
        if (!isInside) return WHITE;
        return x >= 20 && x < 28 && y >= at + 5 && y < at + 15 ? ink : ground;
      },
    },
  };
}

it("fails a control drawn in the wrong color though its accessibility tree is unchanged", () => {
  const drawnWrongly = [`drawn differently: ${SAVE}`];
  expect(pixelDifferences(taken(), taken()).lines).toEqual([]);
  expect(pixelDifferences(taken(), taken({ ink: BLUE })).lines).toEqual(
    drawnWrongly,
  );
  expect(pixelDifferences(taken(), taken({ ink: WHITE })).lines).toEqual(
    drawnWrongly,
  );
  const inverted = pixelDifferences(
    taken(),
    taken({ ground: BLUE, ink: WHITE }),
  );
  expect(inverted.lines).toContain(`drawn differently: ${SAVE}`);
  expect(inverted.notes[0]).toBe(
    `${SAVE}: rgb(255 255 255) on rgb(51 102 255), and the reference rgb(0 0 0) on rgb(255 255 255)`,
  );
});

it("compares a control where each side shows it, and leaves one listed on one side alone to the accessibility trees", () => {
  expect(pixelDifferences(taken(), taken({ at: 24 })).lines).toEqual([]);
  expect(
    pixelDifferences(taken(), taken({ line: "other", ink: BLUE })).lines,
  ).toEqual([]);
});

it("fails a popup whose tree lists one line when most of the screen differs from the browser's", () => {
  const { share, lines } = pixelDifferences(
    taken({ sheet: 40 }),
    taken({ sheet: 60 }),
  );
  expect(share).toBe(0.4);
  expect(lines).toEqual(["drawn differently: the whole screen"]);
});

async function agreedLine(trees: Array<string>): Promise<string | undefined> {
  const left = [...trees];
  const found = await agreed(async () => taken({ line: left.shift() ?? "" }));
  return found?.listed[1]?.line;
}

it("takes the browser's side again until two loads list the same tree, and gives up after four", async () => {
  expect(await agreedLine(["unnamed", "named", "named"])).toBe("named");
  expect(await agreedLine(["named", "named", "unnamed"])).toBe("named");
  expect(await agreedLine(["a", "b", "c", "d", "d"])).toBeUndefined();
});

it("tells a connection that dropped and came back from an app that went away", () => {
  expect(
    hasReconnected("sn-android disconnected\nsn-android connected\n"),
  ).toBe(true);
  expect(
    hasReconnected(
      "[web] a line\nsn-ios disconnected\nxcodebuild says hello\nsn-ios connected\n",
    ),
  ).toBe(true);
  expect(hasReconnected("sn-android disconnected\n")).toBe(false);
  expect(hasReconnected("sn-android connected\n")).toBe(false);
});
