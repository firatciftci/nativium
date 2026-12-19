import { expect, it } from "vitest";
import { SUITES } from "./device-suites.ts";
import { allExpectations, judge, unstableEntries } from "./expectations.ts";

it("passes a unit only when its differences equal its expectation, and fails an unexpected pass", () => {
  const expectation = {
    item: "frameworks/never-starts",
    bug: "never starts",
    differences: ["didn't start"],
  };
  expect(judge(["didn't start"], expectation).counted).toEqual([]);
  expect(judge(["didn't start", "+ x"], expectation).counted).toEqual([
    "didn't start",
    "+ x",
  ]);
  expect(judge([], expectation).counted).toHaveLength(1);
  expect(judge(["+ x"], undefined).counted).toEqual(["+ x"]);
});

it("tolerates on an unstable entry only typed characters lost in its named elements", () => {
  const typing = {
    item: "threads/ios-typing-loss",
    bug: "loses keys",
    unstable: {
      rate: "3 of 16 typing flows in one run",
      seen: "2026-12-18",
      typed: ["Ada", "Ferry times"],
      elements: ['textField "" value="{typed}"', 'staticText "Hello, {typed}"'],
    },
  };
  const lost = [
    '+   > textField "" value="Ad" [bit18 bit21]',
    '+   > staticText "Hello, Ad" [staticText]',
    '-   > textField "" value="Ada" [bit18 bit21]',
    '-   > staticText "Hello, Ada" [staticText]',
  ];
  expect(judge(lost, typing).counted).toEqual([]);
  expect(judge([], typing).counted).toEqual([]);
  for (const line of [
    '+   > textField "" value="Adx" [bit18 bit21]',
    '+   > textField "" value="Ada!" [bit18 bit21]',
    '+   > toolbar "Toolbar"',
    "didn't start",
    "didn't finish: timed out",
  ])
    expect(judge([...lost, line], typing).counted).toEqual([line]);
  const notes = [
    '+   > staticText "Fery tims" [staticText]',
    '+   > textView "Edit note" value="Fery tims" [bit18 bit47]',
    '-   > textView "Edit note" value="Ferry times" [bit18 bit47]',
    '+   > staticText "Fery tims" [staticText]',
  ];
  expect(
    judge(notes, {
      ...typing,
      unstable: {
        ...typing.unstable,
        elements: [
          'textView "Edit note" value="{typed}"',
          'staticText "{typed}"',
        ],
      },
    }).counted,
  ).toEqual([]);
  const missing = '-   > staticText "Hello, Ada" [staticText]';
  expect(judge([missing], typing).counted).toEqual([missing]);
});

it("names every expectation's item in the file's item list, and lists no other", () => {
  const all = allExpectations();
  const used = new Set<string>();
  for (const [suite, platforms] of Object.entries(all.suites)) {
    expect(Object.keys(SUITES)).toContain(suite);
    for (const units of Object.values(platforms))
      for (const [unit, entry] of Object.entries(units)) {
        expect(all.items).toContain(entry.item);
        expect(entry.unstable != null || entry.differences != null).toBe(true);
        if (unit === "*") expect(entry.unstable).toBeDefined();
        if (entry.unstable != null) {
          expect(entry.unstable.rate).toMatch(/^\d+ of \d+ /);
          expect(entry.unstable.seen).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        }
        used.add(entry.item);
      }
  }
  expect(all.items.toSorted((a, b) => a.localeCompare(b))).toEqual(
    [...used].toSorted((a, b) => a.localeCompare(b)),
  );
  expect(unstableEntries(all).length).toBeGreaterThan(0);
});
