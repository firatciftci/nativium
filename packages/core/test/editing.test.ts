import { chromium } from "playwright-core";
import { afterAll, describe, expect, inject, it } from "vitest";
import { installWindow } from "#dom/window";
import { nativeHost } from "#renderer";
import { launch } from "@nativium/core/headless";
import type { EditCase } from "./fixtures/editing-probes.ts";
import Counter from "./fixtures/Counter.ts";
import {
  editContent,
  editControl,
  queryValues,
} from "./fixtures/editing-probes.ts";

const { context: PHONE, meta: PHONE_META } = inject("phone");

launch(Counter);
const host = nativeHost();
if (host == null) throw new Error("the headless host is not connected");
const ORIGIN = "http://app.test/";
host.url = ORIGIN;
installWindow();

const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage(PHONE);
await page.route(`${ORIGIN}**`, async (route) =>
  route.fulfill({
    body: `<!doctype html><html><head>${PHONE_META}</head><body></body></html>`,
    contentType: "text/html",
  }),
);
await page.goto(ORIGIN);

afterAll(async () => {
  await browser.close();
});

const CONTENT: Array<EditCase> = [
  ["insertText", "xy", "hel[]lo"],
  ["insertText", "xy", "he[llo w]orld"],
  ["insertText", " ", "foo[]"],
  ["insertText", "x", "foo[bar<b>baz]qux</b>"],
  ["delete", "", "foo[]bar"],
  ["delete", "", "[]foo"],
  ["delete", "", "<p>foo</p><p>[]bar</p>"],
  ["delete", "", "foo<br>[]bar"],
  ["delete", "", "fo[o<b>b]ar</b>"],
  ["forwardDelete", "", "foo[]bar"],
  ["forwardDelete", "", "foo[]"],
  ["forwardDelete", "", "<p>foo[]</p><p>bar</p>"],
  ["insertLineBreak", "", "foo[]"],
  ["insertLineBreak", "", "[]foo"],
  ["insertLineBreak", "", "<p>foo[]bar</p>"],
  ["insertParagraph", "", "hel[]lo"],
  ["insertParagraph", "", "foo[]"],
  ["insertParagraph", "", "[]foo"],
  ["insertParagraph", "", "<p>foo[]bar</p>"],
  ["insertParagraph", "", "<p>foo[]</p>"],
  ["insertParagraph", "", "<div>fo[o</div><div>b]ar</div>"],
  ["insertHTML", "<i>x</i>", "foo[]bar"],
  ["insertHTML", "x", "foo[bar]baz"],
  ["bold", "", "foo[bar]baz"],
  ["bold", "", "<b>foo[bar]baz</b>"],
  ["bold", "", "<b>[foo]</b>"],
  ["bold", "", "foo[]bar"],
  ["bold", "", "fo[o<i>b]ar</i>"],
  ["italic", "", "foo[bar]baz"],
  ["underline", "", "foo[bar]baz"],
  ["strikethrough", "", "foo[bar]baz"],
  ["subscript", "", "foo[bar]baz"],
  ["superscript", "", "foo[bar]baz"],
  ["createLink", "http://a.test/", "foo[bar]baz"],
  ["unlink", "", '<a href="x">foo[bar]baz</a>'],
  ["insertImage", "http://a.test/i.png", "foo[]bar"],
  ["insertHorizontalRule", "", "foo[]bar"],
  ["transpose", "", "ab[]cd"],
  ["unselect", "", "foo[]bar"],
];

const FORMATTING: Array<EditCase> = [
  ["formatBlock", "h1", "foo[]bar"],
  ["formatBlock", "<p>", "foo[]bar"],
  ["formatBlock", "h2", "<p>foo[]</p><p>bar</p>"],
  ["formatBlock", "p", "<div>a[b</div><div>c]d</div>"],
  ["formatBlock", "blockquote", "foo[]"],
  ["formatBlock", "pre", "<h1>fo[]o</h1>"],
  ["formatBlock", "x", "foo[]"],
  ["formatBlock", "div", "<h1>fo[]o</h1>"],
  ["formatBlock", "h1", "a<br>b[]c<br>d"],
  ["insertOrderedList", "", "foo[]bar"],
  ["insertUnorderedList", "", "<p>a[b</p><p>c]d</p>"],
  ["insertUnorderedList", "", "<ul><li>fo[]o</li></ul>"],
  ["insertOrderedList", "", "<ul><li>a[]</li></ul>"],
  ["insertUnorderedList", "", "a<br>b[]<br>c"],
  ["insertUnorderedList", "", "<ul><li>a</li><li>b[]</li><li>c</li></ul>"],
  ["indent", "", "foo[]"],
  ["indent", "", "<p>foo[]</p>"],
  ["indent", "", "<ul><li>a</li><li>b[]</li></ul>"],
  ["outdent", "", "<blockquote>foo[]</blockquote>"],
  [
    "outdent",
    "",
    '<blockquote style="margin: 0 0 0 40px; border: none; padding: 0px;">foo[]</blockquote>',
  ],
  ["outdent", "", "<ul><li>a</li><ul><li>b[]</li></ul></ul>"],
  ["outdent", "", "<ul><li>a[]</li></ul>"],
  ["outdent", "", "foo[]"],
  ["justifyCenter", "", "foo[]"],
  ["justifyRight", "", "<p>foo[]</p>"],
  ["justifyLeft", "", '<div style="text-align: center;">foo[]</div>'],
  ["justifyFull", "", "<p>a[b</p><p>c]d</p>"],
  ["justifyCenter", "", '<p style="text-align: center;">foo[]</p>'],
  ["foreColor", "red", "foo[bar]baz"],
  ["foreColor", "#00ff00", "foo[bar]baz"],
  ["foreColor", "red", "foo[]baz"],
  ["backColor", "#00f", "foo[bar]baz"],
  ["hiliteColor", "yellow", "foo[bar]baz"],
  ["fontName", "serif", "foo[bar]baz"],
  ["fontSize", "5", "foo[bar]baz"],
  ["fontSize", "7", "foo[bar]baz"],
  ["fontSize", "+1", "foo[bar]baz"],
  ["fontSize", "x", "foo[bar]baz"],
  ["removeFormat", "", "<b>fo[o</b><i>ba]r</i>"],
  ["removeFormat", "", '<span style="color: red">f[o]o</span>'],
  ["removeFormat", "", '<font color="red">f[oo</font>]x'],
  ["removeFormat", "", "f[o]o"],
  ["insertHTML", "<p>x</p>", "foo[]bar"],
  ["insertHTML", "<div>a</div><div>b</div>", "<p>foo[]bar</p>"],
  ["insertHTML", "<h1>x</h1>", "foo[]bar"],
  ["insertHTML", "<p>x</p>", "foo[]"],
  ["insertHTML", "a<p>b</p>c", "foo[]bar"],
  ["bold+insertText", "x", "foo[]bar"],
  ["bold+bold+insertText", "x", "foo[]bar"],
  ["italic+bold+insertText", "x", "<b>foo[]</b>"],
  ["foreColor+insertText", "red", "foo[]bar"],
  ["fontSize+insertText", "5", "foo[]bar"],
  ["bold+insertParagraph", "", "foo[]"],
  ["bold+insertText+insertText", "x", "foo[]bar"],
  ["underline+delete", "", "foo[]bar"],
  ["removeFormat", "", "<b>f[]oo</b>"],
  ["formatBlock", "h1", "<ul><li>a[]</li></ul>"],
  ["insertUnorderedList", "", "<p>a[]</p>"],
  ["justifyCenter", "", "<ul><li>a[]</li></ul>"],
  [
    "indent",
    "",
    '<blockquote style="margin: 0 0 0 40px; border: none; padding: 0px;">foo[]</blockquote>',
  ],
  ["foreColor", "blue", '<font color="#ff0000">foo[bar]baz</font>'],
  ["backColor", "red", "foo[]bar"],
  ["bold+insertParagraph+insertText", "x", "foo[]"],
  ["bold+delete+insertText", "x", "foo[]bar"],
  ["bold+insertText", "x", "<p>foo[]</p>"],
  ["foreColor+insertText", "rgba(255, 0, 0, 0.5)", "foo[]"],
  ["foreColor", "rgba(255, 0, 0, 0.5)", "f[o]o"],
  ["foreColor", "nope", "f[o]o"],
  ["backColor", "nope", "f[o]o"],
  ["fontSize", "0", "f[o]o"],
  ["fontSize", "-5", "f[o]o"],
  ["fontName", "", "f[o]o"],
  ["insertOrderedList", "", "<p>a[b</p><p>c]d</p>"],
  ["insertUnorderedList", "", "<div>a[]</div>"],
  ["indent", "", "<p>a[b</p><p>c]d</p>"],
  ["outdent", "", "<blockquote><p>a[]</p><p>b</p></blockquote>"],
  ["insertHTML", "<div>a</div><div>b</div>", "foo[]bar"],
  ["insertHTML", "<p>x</p>", "foo[]bar<br>baz"],
  ["bold", "", "fo[o<i>b]ar</i>"],
  ["foreColor", "red", "fo[o<i>b]ar</i>"],
  ["outdent", "", "<blockquote><p>a[]</p></blockquote>"],
  ["outdent", "", "<blockquote><p>a</p><p>b[]</p></blockquote>"],
  ["outdent", "", "<blockquote><div>a[]</div><div>b</div></blockquote>"],
  ["outdent", "", "<ul><li>a</li><li>b[]</li></ul>"],
  ["outdent", "", "<ul><li>a</li><ul><li>b[]</li><li>c</li></ul></ul>"],
  ["insertUnorderedList", "", "<ul><li>a</li><li>b[]</li></ul>"],
  ["insertUnorderedList", "", "<ul><li>a[]</li><li>b</li></ul>"],
  ["insertOrderedList", "", "<h1>a[]</h1>"],
  ["insertOrderedList", "", "<blockquote>a[]</blockquote>"],
  ["foreColor", "hsl(0 100% 50% / 0.5)", "f[o]o"],
  ["foreColor", "transparent", "f[o]o"],
  ["backColor", "nope", "f[]oo"],
  ["fontName", "serif", "f[]oo"],
  ["hiliteColor", "yellow", "f[]oo"],
  ["createLink", "http://a.test/", "f[]oo"],
  ["unlink", "", '<a href="x">f[]oo</a>'],
  ["removeFormat", "", "f[]oo"],
  ["delete", "", "<p>[]foo</p>"],
  ["forwardDelete", "", "<p>foo[]</p>"],
  ["delete", "", "<p>a</p><p>[]b</p>"],
];

const VALUES: Array<EditCase> = [
  ["", "", "fo[]o"],
  ["", "", '<font color="red">fo[]o</font>'],
  ["", "", '<span style="color: rgba(0, 0, 255, 0.5)">f[o]o</span>'],
  ["", "", '<span style="background-color: yellow">f[o]o</span>'],
  ["", "", '<p style="background-color: rgb(0, 0, 255)"><b>f[]o</b></p>'],
  ["", "", '<font face="Georgia">fo[]o</font>'],
  ["", "", "<font face=\"'Courier New', serif\">fo[]o</font>"],
  ["", "", '<font size="5">fo[]o</font>'],
  ["", "", '<span style="font-size: 40px">f[]o</span>'],
  ["", "", '<span style="font-size: 15px">f[]o</span>'],
  ["", "", '<font color="red">f[o</font>o]'],
  ["", "", 'f[o<font color="red">o]</font>'],
  ["foreColor", "red", "foo[]"],
  ["backColor", "#00f", "foo[]"],
  ["fontName", "serif", "foo[]"],
  ["fontSize", "6", "foo[]"],
  ["foreColor", "red", "f[o]o"],
];

const CONTROLS: Array<EditCase> = [];
for (const tag of ["input", "textarea"])
  for (const text of ["hel[]lo world", "he[llo w]orld", "[]hello", "hello[]"])
    for (const [command, value] of [
      ["insertText", "xy"],
      ["insertHTML", "<b>x</b>y"],
      ["delete", ""],
      ["forwardDelete", ""],
      ["insertLineBreak", ""],
      ["insertParagraph", ""],
      ["cut", ""],
      ["selectAll", ""],
      ["transpose", ""],
      ["unselect", ""],
    ] as const)
      CONTROLS.push([command, value, `${tag}:${text}`]);

const SHADOWED = [
  "parentNode",
  "parentElement",
  "nextSibling",
  "previousSibling",
  "firstChild",
  "lastChild",
]
  .map((name) => `<input name="${name}">`)
  .join("");

for (const [command, value, text] of [
  ["insertText", "xy", "fo[]o"],
  ["insertText", "xy", "f[o]o"],
  ["delete", "", "fo[]o"],
  ["forwardDelete", "", "fo[]o"],
  ["insertLineBreak", "", "fo[]o"],
  ["insertHTML", "<i>x</i>", "fo[]o"],
  ["bold", "", "f[o]o"],
  ["italic", "", "<b>f[o]o</b>"],
] as const)
  CONTENT.push([command, value, `<form>${SHADOWED}${text}</form>`]);

describe("execCommand in contenteditable matches Chromium", () => {
  for (const sample of CONTENT)
    it(`${sample[0]} ${sample[2]}`, async () => {
      const expected = await page.evaluate(editContent, sample);
      expect(editContent(sample)).toEqual(expected);
    });
});

describe("formatting commands in contenteditable match Chromium", () => {
  for (const sample of FORMATTING)
    it(`${sample[0]} ${sample[1]} ${sample[2]}`, async () => {
      const expected = await page.evaluate(editContent, sample);
      expect(editContent(sample)).toEqual(expected);
    });
});

describe("queryCommandValue reads the selection like Chromium", () => {
  for (const sample of VALUES)
    it(`${sample[0]} ${sample[1]} ${sample[2]}`, async () => {
      const expected = await page.evaluate(queryValues, sample);
      expect(queryValues(sample)).toEqual(expected);
    });
});

describe("execCommand in text controls matches Chromium", () => {
  for (const sample of CONTROLS)
    it(`${sample[0]} ${sample[2]}`, async () => {
      const expected = await page.evaluate(editControl, sample);
      expect(editControl(sample)).toEqual(expected);
    });
});
