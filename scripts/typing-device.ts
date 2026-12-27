import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import type { Dev } from "./device.ts";
import {
  isEventually,
  LAB_READY,
  startDev,
  suiteExit,
  target,
} from "./device.ts";

type Field = "input" | "area" | "edit";
type Fault = "stale" | "undo" | "caret" | "page";

type Case = {
  name: string;
  field: Field;
  steps: Array<string>;
  wanted: string;
  caret?: number;
  setup?: string;
  read?: string;
  gap?: number;
  hold?: string;
  planted?: Fault;
  only?: typeof platform;
};

const root = path.resolve(import.meta.dirname, "..");
const { platform, name: device } = target();
const typed = (text: string): Array<string> =>
  Array.from(text, (letter) => `insert:${letter}`);

const SETUP = `(() => {
  document.getElementById("typing")?.remove();
  const host = document.createElement("div");
  host.id = "typing";
  host.style.cssText = "position: fixed; inset: 60px 0 auto 0; background: white; z-index: 1000";
  document.body.append(host);
  globalThis.typing = {
    host,
    heard: [],
    spin: (time) => { const end = performance.now() + time; while (performance.now() < end); },
    read: (field) => field.value ?? field.textContent,
    make: () => {
      host.innerHTML = '<form><input id="input"><textarea id="area"></textarea></form><div id="edit" contenteditable style="min-height: 30px"></div>';
      typing.heard.length = 0;
    },
  };
  host.addEventListener("submit", (event) => event.preventDefault());
  host.addEventListener("input", (event) => {
    typing.heard.push(typing.read(event.target));
    host.style.outline = typing.heard.length % 2 ? "1px solid red" : "1px solid blue";
    typing.spin(20);
  });
})()`;

const LETTERS = "Buy milk";
const LONG = "Buy milk, eggs, bread, and coffee beans";
const REPLACED =
  "letters follow the focus to the field that replaces a removed one";
const RELOADED = "input keeps every letter after a reload with keys in flight";
const GONE = "a page shows none of the frames of the page before it";
const ORDERED = "frames show in the order that JavaScript made them";
const NESTED =
  "a frame made while the screen answers the page shows before the screen's own next frame";
const ANSWERED =
  "keys whose handler needs the screen are all answered while the page reads cookies";
const FIELDS: Array<Field> = ["input", "area", "edit"];
const SPIN = "typing.spin(300);";
const rewrite = (code: string): string =>
  `field.addEventListener("input", () => { ${code} });`;
const cancel = (type: string): string =>
  String.raw`field.addEventListener("${type}", (event) => { if (/\D/.test(event.data ?? "")) event.preventDefault(); });`;

const CASES: Array<Case> = [
  ...FIELDS.map((field) => ({
    name: `${field} keeps every letter while answers to older ones come back`,
    field,
    steps: typed(LONG),
    wanted: LONG,
    caret: LONG.length,
    gap: 12,
    hold: "",
    ...(field === "input" && { planted: "stale" as const }),
  })),
  ...FIELDS.flatMap((field) =>
    [0, 12].map((gap) => ({
      name: `${field} keeps every letter, ${gap} ms apart`,
      field,
      steps: typed(LETTERS),
      wanted: LETTERS,
      caret: LETTERS.length,
      gap,
    })),
  ),
  ...FIELDS.map((field) => ({
    name: `${field} keeps letters beside deletions`,
    field,
    steps: [...typed("Buzz"), "delete:", "delete:", ...typed("y milk")],
    wanted: LETTERS,
  })),
  ...FIELDS.map((field) => ({
    name: `${field} keeps letters typed at a moved caret`,
    field,
    steps: [...typed("Bmilk"), "caret:1", ...typed("uy ")],
    wanted: LETTERS,
    caret: 4,
  })),
  ...FIELDS.map((field) => ({
    name: `${field} keeps composed text and the letters after it`,
    field,
    steps: [
      "mark:n",
      "mark:ni",
      "insert:你",
      ...typed("ab"),
      "mark:h",
      "mark:ha",
      "insert:好",
      ...typed("c"),
    ],
    wanted: "你ab好c",
  })),
  ...FIELDS.map((field) => ({
    name: `${field} keeps letters beside a correction`,
    field,
    steps: [...typed("teh"), "correct:the", ...typed(" end")],
    wanted: "the end",
  })),
  ...(["input", "area"] as const).map((field) => ({
    name: `${field} keeps letters beside a paste`,
    field,
    steps: [...typed("Buy "), "paste:", ...typed(" now")],
    wanted: "Buy milk now",
  })),
  ...(["input", "area"] as const).map((field) => ({
    name: `${field} keeps the text that the input handler set when an undo follows`,
    field,
    setup: rewrite('if (field.value === "abc") field.value = "Z";'),
    steps: [...typed("abc"), "undo:", ...typed("d")],
    wanted: "Zd",
    caret: 2,
    only: "ios" as const,
    ...(field === "input" && { planted: "undo" as const }),
  })),
  ...(["input", "area"] as const).map((field) => ({
    name: `${field} keeps letters typed after an undo`,
    field,
    steps: [...typed("Buy"), "undo:", ...typed("milk")],
    wanted: "true",
    read: 'String(field.value.endsWith("milk"))',
  })),
  ...FIELDS.map((field) => ({
    name: `${field} keeps letters from a hardware keyboard`,
    field,
    steps: Array.from(LETTERS, (letter, index) =>
      index % 2 === 0 ? `hardware:${letter}` : `insert:${letter}`,
    ),
    wanted: LETTERS,
  })),
  {
    name: "area keeps letters beside Return",
    field: "area",
    steps: [
      ...typed("Buy"),
      "enter:",
      ...typed("milk"),
      "enter:",
      ...typed("now"),
    ],
    wanted: "Buy\nmilk\nnow",
  },
  {
    name: "edit keeps letters beside Return",
    field: "edit",
    steps: [
      ...typed("Buy"),
      "enter:",
      ...typed("milk"),
      "enter:",
      ...typed("now"),
    ],
    wanted: "Buy<div>milk</div><div>now</div>",
    read: "field.innerHTML",
  },
  {
    name: "edit takes Backspace as a key from the keyboard",
    field: "edit",
    steps: [...typed("Buzz"), "backspace:", "backspace:", ...typed("y milk")],
    wanted: LETTERS,
    only: "android",
  },
  {
    name: "edit takes a hardware Return and Backspace once",
    field: "edit",
    steps: [
      ...typed("Buy"),
      "press:Enter",
      ...typed("milks"),
      "press:Backspace",
      ...typed("y"),
    ],
    wanted: "Buy<div>milky</div>",
    read: "field.innerHTML",
    only: "android",
  },
  {
    name: "input keeps letters typed after a submit that clears it",
    field: "input",
    setup:
      'globalThis.sent = []; field.form.addEventListener("submit", () => { sent.push(field.value); field.value = ""; });',
    steps: [
      ...typed("Buy"),
      "enter:",
      ...typed("milk"),
      "enter:",
      ...typed("now"),
    ],
    wanted: "Buy,milk,now",
    read: "[...sent, field.value].join()",
  },
  {
    name: "input at its maximum length keeps letters typed after a submit that clears it",
    field: "input",
    setup:
      'globalThis.sent = []; field.maxLength = 4; field.form.addEventListener("submit", () => { sent.push(field.value); field.value = ""; });',
    steps: [...typed("Buys"), "enter:", ...typed("milk")],
    wanted: "Buys,milk",
    read: "[...sent, field.value].join()",
  },
  {
    name: "input stops at its maximum length",
    field: "input",
    setup: "field.maxLength = 5;",
    steps: typed(LETTERS),
    wanted: "Buy m",
    caret: 5,
  },
  {
    name: "input at its maximum length drops a letter typed in the middle",
    field: "input",
    setup: "field.maxLength = 5;",
    steps: [...typed("Buy m"), "caret:3", ...typed("ab")],
    wanted: "Buy m",
    caret: 3,
  },
  {
    name: "input keeps every letter through a filter to uppercase",
    field: "input",
    setup: rewrite("field.value = field.value.toUpperCase();"),
    steps: typed(LETTERS),
    wanted: "BUY MILK",
    caret: LETTERS.length,
  },
  {
    name: "input keeps every digit through a filter to digits",
    field: "input",
    setup: rewrite(String.raw`field.value = field.value.replace(/\D/g, "");`),
    steps: typed("1a2b3c4"),
    wanted: "1234",
  },
  {
    name: "input keeps every digit when beforeinput cancels letters",
    field: "input",
    setup: cancel("beforeinput"),
    steps: typed("1a2b3c4"),
    wanted: "1234",
    caret: 4,
  },
  {
    name: "input keeps every letter when a framework writes back its value",
    field: "input",
    setup: rewrite(
      "const { value } = field; queueMicrotask(() => { field.value = value; });",
    ),
    steps: typed(LETTERS),
    wanted: LETTERS,
  },
  {
    name: "input types at the caret that script sets",
    field: "input",
    setup: rewrite("field.setSelectionRange(0, 0);"),
    steps: typed("abcd"),
    wanted: "dcba",
    caret: 0,
  },
  {
    name: "letters follow the focus that script moves",
    field: "input",
    setup:
      'field.form.innerHTML = "<input maxlength=1><input maxlength=1><input maxlength=1><input maxlength=1>"; field = typing.field = typing.host.querySelector("input"); for (const box of typing.host.querySelectorAll("input")) box.addEventListener("input", () => box.nextElementSibling?.focus());',
    steps: typed("1234"),
    wanted: "1,2,3,4",
    read: 'Array.from(typing.host.querySelectorAll("input"), (box) => box.value).join()',
  },
  {
    name: "area keeps letters and Return while a native view is measured",
    field: "area",
    setup:
      'typing.host.append(Object.assign(document.createElement("nv-navigation-bar"), { id: "measured", heading: "a" }));',
    hold: 'const bar = document.getElementById("measured"); const end = performance.now() + 400; for (let turn = 0; performance.now() < end; turn++) { bar.style.width = 200 + (turn % 50) + "px"; bar.offsetHeight; }',
    steps: [
      ...typed("Buy"),
      "enter:",
      ...typed("milk"),
      "enter:",
      ...typed("now"),
    ],
    gap: 12,
    wanted: "Buy\nmilk\nnow",
  },
];

const isControl = process.env.NATIVIUM_DEVICE_CONTROL === "typing";
const LATENESS = 40;
const late = (name: string): string =>
  `${name}, with JavaScript ${LATENESS} ms behind`;
const PLANTS: Array<[Fault, string]> = [
  ...CASES.flatMap(({ name, planted, only }): Array<[Fault, string]> =>
    planted == null || (only != null && only !== platform)
      ? []
      : [[planted, platform === "android" ? late(name) : name]],
  ),
  ...(platform === "ios"
    ? ([
        ["caret", REPLACED],
        ["page", GONE],
      ] satisfies Array<[Fault, string]>)
    : []),
];
const only = isControl ? PLANTS.map(([, name]) => name) : process.argv.slice(2);
const results: Array<[string, boolean]> = [];
const detected: Array<string> = [];
const check = (
  name: string,
  isPassing: boolean,
  detail = "",
  planted?: [Fault, boolean],
): void => {
  results.push([name, isPassing]);
  process.stdout.write(
    `${isPassing ? "ok" : "FAILED"} ${name}${isPassing ? "" : detail}\n`,
  );
  if (!isPassing && isControl && planted?.[1] === true)
    detected.push(`${planted[0]}: ${name}${detail}`);
};
const start = async (): Promise<Dev> =>
  startDev(path.join(root, "apps/lab"), {
    launch: [platform],
    on: device,
    ready: LAB_READY,
  });
let dev = await start();
const evaluate = async (code: string): Promise<unknown> =>
  dev.drive("eval", [code], device);
const native = async (): Promise<{ caret: string; text: string } | null> => {
  const field = await evaluate("__nativium.field()");
  if (typeof field !== "string") return null;
  const [start = "", end = "", ...text] = field.split(",");
  return {
    caret: start === end ? start : `${start}-${end}`,
    text: text.join(","),
  };
};

const isShown = async (text: string, timeout: number): Promise<boolean> =>
  isEventually(async () => {
    const shown = await native();
    return shown?.text === text;
  }, timeout);

async function hasBegun(field: Field, setup = ""): Promise<boolean> {
  await evaluate(
    `(() => { document.activeElement?.blur(); typing.make(); let field = typing.field = document.getElementById("${field}"); ${setup}; typing.field.focus(); })()`,
  );
  return isShown("", 10_000);
}

async function settled(): Promise<void> {
  let last = "";
  let same = 0;
  await isEventually(async () => {
    const next = JSON.stringify([
      await evaluate("typing.heard.length"),
      await native(),
    ]);
    same = next === last ? same + 1 : 0;
    last = next;
    return same >= 3;
  }, 20_000);
}

function isLossy(text: string, wanted: string): boolean {
  let at = 0;
  for (const letter of wanted) if (text[at] === letter) at += 1;
  return at === text.length && text.length < wanted.length;
}

async function caretFaults(): Promise<Array<string>> {
  const shown = await native();
  const selection = await evaluate(
    '(() => { const field = document.activeElement ?? typing.field; return "selectionStart" in field ? (field.selectionStart === field.selectionEnd ? String(field.selectionStart) : field.selectionStart + "-" + field.selectionEnd) : null; })()',
  );
  return typeof selection !== "string" || shown?.caret === selection
    ? []
    : [`the caret is at ${shown?.caret}, JavaScript has ${selection}`];
}

async function run(test: Case): Promise<void> {
  const {
    name,
    field,
    steps,
    wanted,
    caret,
    setup,
    gap = 0,
    hold = SPIN,
    planted,
  } = test;
  if (test.only != null && test.only !== platform) return;
  if (!(await hasBegun(field, setup))) {
    check(name, false, ": the field never took the focus");
    return;
  }
  await evaluate(
    `(() => { __nativium.keys(${JSON.stringify(steps)}, ${gap}, ${JSON.stringify(isControl ? (planted ?? "") : "")}); ${hold} })()`,
  );
  await settled();
  const text = await evaluate(
    `(() => { const { field } = typing; return ${test.read ?? "typing.read(field)"}; })()`,
  );
  const focused = await evaluate(
    "(({ value, innerText }) => value ?? innerText)(document.activeElement ?? typing.field)",
  );
  const shown = await native();
  const faults = [
    ...(text === wanted
      ? []
      : [
          `JavaScript has ${JSON.stringify(text)}, wanted ${JSON.stringify(wanted)}`,
        ]),
    ...(shown?.text === focused
      ? []
      : [
          `the field shows ${JSON.stringify(shown?.text)}, JavaScript has ${JSON.stringify(focused)}`,
        ]),
    ...(caret == null || shown?.caret === String(caret)
      ? []
      : [`the caret is at ${shown?.caret}, wanted ${caret}`]),
    ...(field === "edit" ? [] : await caretFaults()),
  ];
  if (field !== "edit") {
    await evaluate('(document.activeElement ?? typing.field).value = "set"');
    if (!(await isShown("set", 5000)))
      faults.push("the field ignores a value that script sets afterwards");
  }
  const heard = await evaluate("JSON.stringify(typing.heard)");
  check(
    name,
    faults.length === 0,
    `: ${faults.join("; ")}; heard ${String(heard)}`,
    planted == null
      ? undefined
      : [
          planted,
          planted === "stale"
            ? isLossy(String(text), wanted)
            : String(text) !== wanted,
        ],
  );
}

async function prepare(): Promise<void> {
  await evaluate(SETUP);
  if (isControl && platform === "android")
    await evaluate('__nativium.keys(["stale:true"], 0)');
  await evaluate(
    'typing.host.innerHTML = "<button id=copy>copy</button>"; document.getElementById("copy").addEventListener("click", async () => { await navigator.clipboard.writeText("milk"); typing.host.dataset.copied = ""; })',
  );
  await dev.drive("tap", ["#copy"], device);
  const hasCopied = await isEventually(
    async () => (await evaluate('typing.host.dataset.copied === ""')) === true,
    10_000,
  );
  if (!hasCopied)
    throw new Error("the page could not write the clipboard after a tap");
  if (!(isControl && platform === "ios")) {
    return;
  }

  await hasBegun("input");
  await evaluate('__nativium.keys(["insert:a", "insert:b"], 12)');
  await settled();
}

async function runLate(test: Case): Promise<void> {
  await evaluate(`__nativium.keys(["late:${LATENESS}"], 0)`);
  try {
    await run({ ...test, name: late(test.name) });
  } finally {
    await evaluate('__nativium.keys(["late:0"], 0)');
  }
}

async function runReplaced(): Promise<void> {
  await hasBegun(
    "input",
    'field.addEventListener("input", () => { const next = document.createElement("input"); field.replaceWith(next); typing.field = next; next.focus(); }, { once: true });',
  );
  await evaluate(
    `(() => { __nativium.keys(${JSON.stringify(typed("abcd"))}, 0, ${JSON.stringify(isControl && platform === "ios" ? "caret" : "")}); typing.spin(300); })()`,
  );
  await settled();
  const text = await evaluate("typing.field.value");
  const shown = await native();
  const misplaced = await caretFaults();
  const faults = [
    ...(text === "bcd" && shown?.text === "bcd"
      ? []
      : [
          `JavaScript has ${JSON.stringify(text)}, the field shows ${JSON.stringify(shown?.text)}`,
        ]),
    ...misplaced,
  ];
  check(
    REPLACED,
    faults.length === 0,
    `: ${faults.join("; ")}; heard ${String(await evaluate("JSON.stringify(typing.heard)"))}`,
    platform === "ios" ? ["caret", misplaced.length > 0] : undefined,
  );
}

async function reloaded(): Promise<void> {
  const isBack = await isEventually(
    async () =>
      (await evaluate(
        `typeof globalThis.typing === "undefined" && ${LAB_READY}`,
      )) === true,
    60_000,
  );
  if (!isBack) throw new Error("the page did not come back from its reload");
}

async function runReloaded(): Promise<void> {
  await hasBegun("input");
  await evaluate(
    `(() => { __nativium.keys(${JSON.stringify(typed(LETTERS))}, 12); location.reload(); })()`,
  );
  await reloaded();
  await evaluate(SETUP);
  await run({
    name: RELOADED,
    field: "input",
    steps: typed(LETTERS),
    wanted: LETTERS,
  });
}

const strays = async (): Promise<number> =>
  Number(
    await evaluate("__nativium.stats().nodes - __nativium.layout().length / 5"),
  );

const strayed = (before: number, after: number): string =>
  `: the screen has ${after} elements that aren't laid out in the page, and had ${before} before`;

const refused = async (): Promise<number> =>
  Number(await evaluate("__nativium.stats().refused"));

async function runGone(): Promise<void> {
  await evaluate("location.reload()");
  await reloaded();
  const before = await strays();
  const refusedBefore = await refused();
  await evaluate(SETUP);
  await evaluate(
    `(() => {
      __nativium.keys([], 0, ${JSON.stringify(isControl ? "page" : "")});
      const rows = Array.from({ length: 500 }, () => {
        const row = document.createElement("div");
        row.style.cssText = "position: fixed; top: 0; width: 60px; height: 2px; background: red";
        return row;
      });
      document.body.append(...rows);
      let turn = 0;
      const churn = () => {
        turn += 1;
        for (const row of rows) row.style.opacity = turn % 2 ? "0.9" : "";
        typing.spin(50);
        setTimeout(churn);
      };
      setTimeout(churn);
      location.reload();
    })()`,
  );
  await reloaded();
  const after = await strays();
  const hasRefused = (await refused()) > refusedBefore;
  check(
    GONE,
    before === after && hasRefused,
    `${strayed(before, after)}; ${hasRefused ? "it" : "it never"} refused a frame`,
    ["page", !hasRefused],
  );
  await evaluate("__nativium.keys([], 0)");
  await evaluate(SETUP);
}

async function runOrdered(): Promise<void> {
  await evaluate("typing.make()");
  const before = await strays();
  await evaluate(
    `(() => {
      __nativium.keys(["hold:0", "hold:400"], 300);
      setTimeout(() => {
        const row = document.createElement("div");
        row.style.cssText = "width: 60px; height: 20px; background: red";
        typing.host.append(row);
        setTimeout(() => {
          row.remove();
          typing.host.offsetHeight;
          document.cookie;
        });
      }, 500);
    })()`,
  );
  await evaluate("new Promise((resolve) => setTimeout(resolve, 1500))");
  const between = await strays();
  check(ORDERED, before === between, strayed(before, between));
  await evaluate(
    `(() => {
      const box = document.createElement("div");
      box.style.cssText = "width: 60px; height: 20px; overflow: scroll";
      box.innerHTML = "<div style='height: 900px'></div>";
      typing.host.append(box);
      for (let turn = 0; turn < 300; turn += 1)
        __nativium.bounce(0, () => {
          box.style.opacity = turn % 2 ? "0.9" : "";
          box.scrollTop = turn;
          return 0;
        });
      box.remove();
    })()`,
  );
  await evaluate("new Promise((resolve) => setTimeout(resolve, 200))");
  const after = await strays();
  check(NESTED, between === after, strayed(between, after));
}

async function runAnswered(): Promise<void> {
  if (!(await hasBegun("input"))) {
    check(ANSWERED, false, ": the field never took the focus");
    return;
  }
  await evaluate(
    `(() => {
      typing.answered = 0;
      typing.field.addEventListener("keydown", () => {
        __nativium.layout();
        typing.answered += 1;
      });
      const churn = () => {
        const end = performance.now() + 50;
        while (performance.now() < end) document.cookie;
        if (typing.answered < 100) setTimeout(churn);
      };
      setTimeout(churn);
      __nativium.keys(Array(100).fill("hardware:a"), 10);
    })()`,
  );
  const isAnswered = await Promise.race([
    isEventually(
      async () => (await evaluate("typing.answered")) === 100,
      20_000,
    ),
    delay(30_000, false),
  ]);
  check(ANSWERED, isAnswered, ": the app stopped answering");
}

const RUNS: Array<[string, () => Promise<void>]> = [
  ...CASES.map((test): [string, () => Promise<void>] => [
    test.name,
    async () => run(test),
  ]),
  ...CASES.filter(
    ({ field }) => platform === "android" && field !== "edit",
  ).map((test): [string, () => Promise<void>] => [
    late(test.name),
    async () => runLate(test),
  ]),
  [REPLACED, runReplaced],
  [RELOADED, runReloaded],
  ...(platform === "ios"
    ? ([
        [ORDERED, runOrdered],
        [GONE, runGone],
        [ANSWERED, runAnswered],
      ] satisfies Array<[string, () => Promise<void>]>)
    : []),
];

try {
  await prepare();
  for (const [name, body] of RUNS) {
    if (only.length > 0 && only.every((part) => !name.includes(part))) continue;
    try {
      await body();
    } catch (error) {
      if (!String(error).includes("no device is connected")) throw error;
      check(name, false, ": the app stopped");
      await dev.close();
      dev = await start();
      await prepare();
    }
  }
} finally {
  await dev.close();
}
if (isControl) {
  const missed = PLANTS.filter(([fault, name]) =>
    detected.every((line) => !line.startsWith(`${fault}: ${name}`)),
  );
  process.stdout.write(
    missed.length === 0
      ? `control detected: ${detected.join(" | ")}\n`
      : `control missed: ${missed.map(([fault, name]) => `${fault} in ${name}`).join(", ")}\n`,
  );
}
process.exitCode = suiteExit(results);
