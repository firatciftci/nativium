import { expect, it } from "vitest";
import { SUITES } from "./device-suites.ts";
import {
  allExpectations,
  expectations,
  failedChecks,
  isNotRun,
  judge,
  notRunLine,
  stepsNotRun,
  unstableEntries,
  unstableSightings,
} from "./expectations.ts";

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

it("tolerates on an unstable entry only failures that match its named symptoms, notes whether it showed, and fails any other line", () => {
  const symptoms = {
    timeout:
      "^harness: timeout, Chromium |: (?:missing|TIMEOUT|NOTRUN), Chromium ",
  };
  const send = {
    item: "devx/ios-wpt-flakes",
    bug: "a call never settles",
    unstable: {
      rate: "1 of 3 isolated runs",
      seen: "2026-12-20",
      symptoms: ["timeout"],
    },
  };
  const timedOut = [
    "harness: timeout, Chromium 0",
    "Sending in onopen should work: missing, Chromium PASS ()",
  ];
  expect(judge(timedOut, send, symptoms)).toEqual({
    counted: [],
    note: "unstable entry seen (devx/ios-wpt-flakes: a call never settles)",
  });
  expect(judge([], send, symptoms)).toEqual({
    counted: [],
    note: "unstable entry absent (devx/ios-wpt-flakes: a call never settles)",
  });
  const outside =
    "Sending in ondatachannel should work: FAIL, Chromium PASS (assert_equals: expected 1 but got 2)";
  expect(judge([...timedOut, outside], send, symptoms).counted).toEqual([
    outside,
  ]);
  expect(judge(timedOut, send).counted).toEqual(timedOut);
  expect(
    unstableSightings(
      "webrtc/a.html: unstable entry seen (x: y)\nwebrtc/b.html: unstable entry absent (x: y)\nwebrtc/c.html: expected failure (x: y)\n",
    ),
  ).toEqual({ "webrtc/a.html": true, "webrtc/b.html": false });
});

it("expects a unit that fails every run by its named symptoms, whichever tests they hit, and fails when it passes or fails any other way", () => {
  const symptoms = {
    timeout:
      "^harness: timeout, Chromium |: (?:missing|TIMEOUT|NOTRUN), Chromium ",
  };
  const id = {
    item: "devx/ios-wpt-datachannel-id",
    bug: "a close event never fires",
    failing: {
      rate: "12 of 12 full runs",
      seen: "2026-12-21",
      symptoms: ["timeout"],
    },
  };
  const one = [
    "harness: timeout, Chromium 0",
    "ids are reusable: missing, Chromium PASS ()",
  ];
  const note =
    "expected failure (devx/ios-wpt-datachannel-id: a close event never fires)";
  expect(judge(one, id, symptoms)).toEqual({ counted: [], note });
  expect(
    judge([...one, "odd ids: missing, Chromium PASS ()"], id, symptoms),
  ).toEqual({ counted: [], note });
  expect(judge([], id, symptoms).counted).toEqual([
    "unexpected pass: delete this entry in tools/oracle/platform/device-expected.json",
  ]);
  const outside = "odd ids: FAIL, Chromium PASS (assert_equals: 1 but got 2)";
  expect(judge([...one, outside], id, symptoms).counted).toEqual([outside]);
});

it("counts a planted new assertion in an iOS webrtc file with a symptom entry, and a planted timeout in a file without one", () => {
  const known = expectations("webrtc", "ios");
  const assertion =
    'Sending in onopen should work: FAIL, Chromium PASS (assert_equals: expected (string) "a" but got (string) "b")';
  for (const file of [
    "webrtc/RTCDataChannel-send.html",
    "webrtc/RTCDataChannel-id.html",
    "webrtc-encoded-transform/script-transform-generateKeyFrame.https.html",
  ])
    expect(
      known.judge(file, ["harness: timeout, Chromium 0", assertion]),
    ).toEqual([assertion]);
  const noFrame =
    'FAIL, Chromium PASS (assert_equals: expected (string) "got frame" but got (object) object "[object Object]")';
  const elsewhere = `generateKeyFrame timestamp should advance: ${noFrame}`;
  expect(
    known.judge(
      "webrtc-encoded-transform/script-transform-generateKeyFrame.https.html",
      [
        `generateKeyFrame throws NotAllowedError for invalid rid: ${noFrame}`,
        elsewhere,
      ],
    ),
  ).toEqual([elsewhere]);
  const timeout = [
    "harness: timeout, Chromium 0",
    "close() fires no events: missing, Chromium PASS ()",
  ];
  expect(known.judge("webrtc/RTCPeerConnection-close.html", timeout)).toEqual(
    timeout,
  );
  expect(known.judge("webrtc/RTCDataChannel-send.html", timeout)).toEqual([]);
});

it("names every expectation's item in the file's item list, and lists no other", () => {
  const all = allExpectations();
  const used = new Set<string>();
  for (const [suite, platforms] of Object.entries(all.suites)) {
    expect(Object.keys(SUITES)).toContain(suite);
    for (const units of Object.values(platforms))
      for (const [unit, entry] of Object.entries(units)) {
        expect(all.items).toContain(entry.item);
        expect(
          [entry.unstable, entry.failing, entry.differences].filter(
            (kind) => kind != null,
          ),
        ).toHaveLength(1);
        if (unit === "*") expect(entry.unstable).toBeDefined();
        const counted = entry.unstable ?? entry.failing;
        if (counted != null) {
          expect(counted.rate).toMatch(/^\d+ of \d+ /);
          expect(counted.seen).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        }
        used.add(entry.item);
      }
  }
  expect(all.items.toSorted((a, b) => a.localeCompare(b))).toEqual(
    [...used].toSorted((a, b) => a.localeCompare(b)),
  );
  expect(unstableEntries(all).length).toBeGreaterThan(0);
});

it("expects every run to fail only on an entry whose counted runs all failed", () => {
  const rates = Object.values(allExpectations().suites)
    .flatMap((platforms) => Object.values(platforms))
    .flatMap((units) => Object.values(units))
    .flatMap(({ failing }) => failing?.rate ?? []);
  expect(rates.length).toBeGreaterThan(0);
  for (const rate of rates) expect(rate).toMatch(/^(\d+) of \1 /);
});

it("names only symptoms the file defines, each a valid pattern", () => {
  const all = allExpectations();
  const used = Object.values(all.suites)
    .flatMap((platforms) => Object.values(platforms))
    .flatMap((units) => Object.values(units))
    .flatMap(({ unstable, failing }) => [
      ...(unstable != null && "symptoms" in unstable ? unstable.symptoms : []),
      ...(failing?.symptoms ?? []),
    ]);
  expect(used.length).toBeGreaterThan(0);
  expect(new Set(used)).toEqual(new Set(Object.keys(all.symptoms)));
  for (const pattern of Object.values(all.symptoms))
    expect(() => new RegExp(pattern)).not.toThrow();
});

it("reduces an app's failed run to its failed checks, steps, and labels, without the counts that vary between runs", () => {
  const menu =
    '  document.querySelector("nv-menu[for=options]").open: wanted true, got false';
  expect(
    failedChecks("lab", [
      "== lab",
      menu,
      "  step 12 of 37 failed",
      "lab dev FAILED (uiWaits 13)",
      "  kept the dependency cache in /tmp/x/lab-vite-cache",
      menu,
      "  step 12 of 37 failed",
      "lab release checks FAILED (uiWaits 14)",
      "lab release FAILED",
    ]),
  ).toEqual([
    menu.trim(),
    "step 12 of 37 failed",
    "lab dev FAILED",
    menu.trim(),
    "step 12 of 37 failed",
    "lab release checks FAILED",
    "lab release FAILED",
  ]);
  expect(failedChecks("feed", ["== feed", "  odd output"])).toEqual([
    "feed FAILED",
  ]);
});

it("counts the steps a run says it never reached, by unit", () => {
  expect(isNotRun("  step 13 of 38 not run: select Large")).toBe(true);
  expect(isNotRun("  step 12 of 38 failed")).toBe(false);
  expect(
    stepsNotRun(
      ["== lab", notRunLine("lab", 25), "ran units: lab feed"].join("\n"),
    ),
  ).toEqual({ lab: 25 });
  expect(stepsNotRun("ran units: lab")).toEqual({});
});
