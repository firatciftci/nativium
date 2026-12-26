export type A11yPage = { html: string; setup?: string };

export const a11yPages: Record<string, A11yPage> = {
  text: {
    html: `<h1>Heading one</h1>
<h2>Heading two</h2>
<h3>Heading three</h3>
<h4>Heading four</h4>
<h5>Heading five</h5>
<h6>Heading six</h6>
<div role="heading" aria-level="7">Heading seven</div>
<p>Plain paragraph text.</p>
<p>Mixed <b>bold</b>, <em>emphasis</em>, <code>code</code>, <mark>marked</mark>, <del>deleted</del>, <ins>inserted</ins>, <s>struck</s>, <abbr title="HyperText Markup Language">HTML</abbr>, <time datetime="2026-12-14">today</time>, <q>quoted</q>, H<sub>2</sub>O, and x<sup>2</sup>.</p>
<p>A sentence with <a href="#here">an inline link</a> in it.</p>
<blockquote>Quoted block</blockquote>
<pre>Preformatted text</pre>
<address>Address text</address>
<hr>
<figure><img alt="Figure image" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="40" height="40"><figcaption>Figure caption</figcaption></figure>
<img alt="Plain image" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="40" height="40">
<img alt="" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="40" height="40">
<div role="img" aria-label="ARIA image">🙂</div>
<svg width="40" height="40" role="img"><title>SVG image</title><rect width="40" height="40"/></svg>
<p lang="fr">Bonjour le monde.</p>
<p dir="rtl" lang="ar">مرحبا</p>
<p style="display: flex; gap: 4px"><span>Flex name</span><span>@flex · <time datetime="2026-12-14">5m</time></span></p>`,
  },
  lists: {
    html: `<ul><li>Bullet one</li><li>Bullet two</li></ul>
<ol><li>Number one</li><li>Number two</li><li>Number three</li></ol>
<dl><dt>Term</dt><dd>Definition</dd></dl>
<ul role="list" style="list-style: none"><li>Styled one</li><li>Styled two</li></ul>
<div role="list"><div role="listitem">ARIA item one</div><div role="listitem">ARIA item two</div></div>
<ul style="list-style: none"><li>Plain one</li><li>Plain two</li></ul>
<nav aria-label="Menu"><ul style="list-style: none"><li>Nav one</li><li>Nav two</li></ul></nav>
<details><summary>Closed details</summary><p>Hidden details text</p></details>
<details open><summary>Open details</summary><p>Shown details text</p></details>`,
  },
  landmarks: {
    html: `<header><p>Banner text</p></header>
<nav aria-label="Primary"><a href="#a">Nav link</a></nav>
<main><p>Main text</p>
<section aria-label="Named section"><p>Section text</p></section>
<section><p>Unnamed section text</p></section>
<article><header>Article header</header><p>Article text</p><footer>Article footer</footer></article>
<aside><p>Aside text</p></aside>
<form aria-label="Named form"><p>Form text</p></form>
<search><p>Search landmark text</p></search>
<div role="region" aria-label="Region"><p>Region text</p></div>
<div role="note">Note text</div>
<div role="group" aria-label="Group">Group text</div>
</main>
<footer><p>Footer text</p></footer>`,
  },
  table: {
    html: `<table>
<caption>Table caption</caption>
<thead><tr><th>Name</th><th>Count</th></tr></thead>
<tbody><tr><td>Apples</td><td>3</td></tr><tr><td>Pears</td><td>5</td></tr></tbody>
</table>
<div role="grid" aria-label="Grid">
<div role="row"><div role="columnheader">Col A</div><div role="columnheader">Col B</div></div>
<div role="row"><div role="gridcell">Cell A</div><div role="gridcell" aria-selected="true">Cell B</div></div>
</div>
<table role="presentation"><tr><td>Layout cell</td></tr></table>`,
  },
  controls: {
    html: `<button>Button</button>
<button disabled>Disabled button</button>
<button aria-pressed="true">Pressed toggle</button>
<button aria-pressed="false">Unpressed toggle</button>
<button aria-expanded="false" aria-haspopup="menu">Menu button</button>
<button aria-expanded="true">Expanded button</button>
<a href="#target">Link</a>
<a href="#current" aria-current="page">Current link</a>
<a>Anchor without href</a>
<div role="button" tabindex="0">ARIA button</div>
<div role="button" aria-disabled="true">ARIA disabled button</div>
<div role="link" tabindex="0">ARIA link</div>
<label><input type="checkbox" checked> Checked box</label>
<label><input type="checkbox"> Unchecked box</label>
<div role="checkbox" aria-checked="mixed" tabindex="0">Mixed box</div>
<fieldset><legend>Radio group</legend>
<label><input type="radio" name="r" checked> Radio one</label>
<label><input type="radio" name="r"> Radio two</label>
</fieldset>
<div role="switch" aria-checked="true" tabindex="0">Switch on</div>
<label><input type="checkbox" switch> Input switch</label>
<input type="button" value="Input button">
<input type="submit" value="Submit">
<input type="reset">
<input type="image" alt="Image button" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="20" height="20">`,
  },
  fields: {
    html: `<label>Text <input type="text" value="Typed"></label>
<input type="text" placeholder="Placeholder only">
<input type="text" aria-label="Labeled hint" placeholder="Type here">
<input type="text" aria-label="ARIA labeled" title="Title tip">
<label>Email <input type="email"></label>
<label>Password <input type="password" value="secret"></label>
<label>Search <input type="search"></label>
<label>Number <input type="number" value="4"></label>
<label>Phone <input type="tel"></label>
<label>Address <input type="url"></label>
<label>Required <input required></label>
<label>Invalid <input aria-invalid="true" aria-describedby="error"></label>
<p id="error">Error text</p>
<label>Read only <input readonly value="Fixed"></label>
<label>Disabled <input disabled value="Off"></label>
<label>Notes <textarea>Two
lines</textarea></label>
<div role="textbox" contenteditable aria-label="Editable"></div>
<label>Date <input type="date" value="2026-12-14"></label>
<label>Time <input type="time" value="09:30"></label>
<label>Color <input type="color" value="#ff0000"></label>
<label>File <input type="file"></label>`,
  },
  ranges: {
    html: `<label>Volume <input type="range" min="0" max="10" value="4"></label>
<div role="slider" aria-label="ARIA slider" aria-valuemin="0" aria-valuemax="100" aria-valuenow="30" aria-valuetext="thirty percent" tabindex="0"></div>
<div role="spinbutton" aria-label="Spinner" aria-valuemin="1" aria-valuemax="9" aria-valuenow="3" tabindex="0">3</div>
<label>Loading <progress value="70" max="100"></progress></label>
<label>Waiting <progress></progress></label>
<label>Fuel <meter value="0.6"></meter></label>
<div role="progressbar" aria-label="ARIA progress" aria-valuenow="25"></div>
<output>Output text</output>`,
  },
  selects: {
    html: `<label>Fruit <select><option>Apple</option><option selected>Pear</option></select></label>
<label>Colors <select multiple size="3"><option selected>Red</option><option>Green</option><option>Blue</option></select></label>
<div role="listbox" aria-label="ARIA listbox"><div role="option" aria-selected="true">Option one</div><div role="option" aria-selected="false">Option two</div></div>
<div role="combobox" aria-expanded="false" aria-label="ARIA combobox" tabindex="0">Choice</div>`,
  },
  values: {
    html: `<label>Meeting <input type="datetime-local" value="2026-12-14T09:30"></label>
<label>Month <input type="month" value="2026-12"></label>
<label>Week <input type="week" value="2026-W51"></label>
<label>Empty date <input type="date"></label>
<label>Seconds <input type="time" value="09:30:15"></label>
<label>Afternoon <input type="time" value="17:05"></label>
<label>None <select multiple size="3"><option>Red</option><option>Green</option><option>Blue</option></select></label>
<label>Two <select multiple size="3"><option>Red</option><option selected>Green</option><option selected>Blue</option></select></label>
<label>Grouped <select><optgroup label="Fruit"><option>Apple</option><option selected>Pear</option></optgroup></select></label>`,
  },
  leaves: {
    html: `<div role="tablist" aria-label="Documents"><div role="tab" tabindex="0" aria-selected="true">Report <button>Close report</button></div><div role="tab" tabindex="-1" aria-selected="false" aria-label="Summary">Summary <img alt="draft" src="/draft.png"></div></div>
<div role="checkbox" aria-checked="true" aria-label="Agree" tabindex="0">I accept the <a href="#terms">terms</a></div>
<div role="switch" aria-checked="false" tabindex="0">Wi-Fi <a href="#more">more</a></div>
<div role="radio" aria-checked="false" tabindex="0"><b>Bold</b> choice</div>
<div role="listbox" aria-label="Picks"><div role="option" aria-selected="false">Pick <a href="#details">details</a></div><div role="option" aria-selected="false" aria-label="Lime" tabindex="-1"><span>Green</span> <img alt="" src="/swatch.png"></div><div role="option" aria-selected="true"><img alt="Star" src="/star.png"> Starred</div></div>
<div role="menu" aria-label="Actions"><div role="menuitem" tabindex="-1"><img alt="Pin" src="/pin.png"> Pin</div><div role="menuitem" tabindex="-1">Share <a href="#share">options</a></div></div>
<div role="tree" aria-label="Folders"><div role="treeitem" tabindex="0" aria-expanded="true">Inbox<div role="group"><div role="treeitem" tabindex="-1">Unread</div></div></div><div role="treeitem" tabindex="-1" aria-expanded="true">Archive<div role="group"><div role="treeitem">Old</div></div></div></div>
<div tabindex="0">Focusable <a href="#inner">inner link</a> text</div>
<div tabindex="0" aria-label="Card"><p>First line</p><p>Second line</p></div>
<div contenteditable aria-label="Note">Some <a href="#note">noted</a> text</div>
<h2 aria-label="Labeled heading">Shown <a href="#heading">link</a></h2>
<button>Outer <span tabindex="0">inner</span></button>`,
  },
  aria: {
    html: `<div role="banner"><p>Role banner</p></div>
<div role="navigation" aria-label="Role nav"><a href="#nav">Nav</a></div>
<div role="main">
<div role="complementary" aria-label="Role aside"><p>Aside</p></div>
<div role="form" aria-label="Role form"><p>Form</p></div>
<div role="search" aria-label="Role search"><p>Search</p></div>
<div role="application" aria-label="Canvas app"><p>App</p></div>
<div role="document" aria-label="Embedded doc"><p>Doc</p></div>
<div role="alertdialog" aria-label="Confirm"><p>Sure?</p><button>OK</button></div>
<div role="marquee" aria-label="Ticker">News</div>
<div role="directory" aria-label="Contacts"><div role="listitem">Ana</div><div role="listitem">Bo</div></div>
<div role="paragraph">Role paragraph</div>
<div role="blockquote">Role quote</div>
<div role="generic">Generic text</div>
<div role="none"><p>None role</p></div>
<p><span role="code">x()</span> <span role="emphasis">em</span> <span role="strong">st</span> <span role="deletion">del</span> <span role="insertion">ins</span> <span role="time">noon</span> H<span role="subscript">2</span>O x<span role="superscript">2</span></p>
<div role="table" aria-label="Scores"><div role="caption">Score caption</div><div role="rowgroup"><div role="row"><span role="columnheader">Name</span><span role="columnheader">Score</span></div></div><div role="rowgroup"><div role="row"><span role="rowheader">Ana</span><span role="cell">9</span></div></div></div>
<div role="treegrid" aria-label="Files"><div role="row" aria-level="1" aria-expanded="true"><span role="gridcell">src</span></div><div role="row" aria-level="2"><span role="gridcell">main.ts</span></div></div>
<div role="menubar" aria-label="Main menu"><div role="menuitem" tabindex="0">File</div><div role="menuitem" tabindex="-1">Edit</div></div>
<div role="meter" aria-label="Disk" aria-valuenow="40" aria-valuemin="0" aria-valuemax="100"></div>
<div role="scrollbar" aria-label="Scroller" aria-controls="log" aria-valuenow="20" aria-orientation="vertical" tabindex="0"></div>
<div role="searchbox" aria-label="Role search box" tabindex="0"></div>
<div role="separator" aria-label="Divider"></div>
<div role="separator" aria-label="Resizer" tabindex="0" aria-valuenow="50"></div>
</div>`,
  },
  widgets: {
    html: `<div role="tablist" aria-label="Tabs">
<div role="tab" aria-selected="true" tabindex="0">First tab</div>
<div role="tab" aria-selected="false" tabindex="-1">Second tab</div>
</div>
<div role="tabpanel" aria-label="First tab">Panel text</div>
<div role="menu" aria-label="Menu">
<div role="menuitem" tabindex="-1">Menu item</div>
<div role="menuitemcheckbox" aria-checked="true" tabindex="-1">Checked item</div>
<div role="menuitemradio" aria-checked="false" tabindex="-1">Radio item</div>
</div>
<div role="tree" aria-label="Tree">
<div role="treeitem" aria-expanded="true" tabindex="0">Parent node</div>
</div>
<div role="toolbar" aria-label="Toolbar"><button>Tool</button></div>
<div role="tooltip">Tooltip text</div>
<div role="dialog" aria-label="Inline dialog"><p>Dialog text</p></div>
<div role="alert">Alert text</div>
<div role="status">Status text</div>
<div role="log">Log text</div>
<div role="timer">Timer text</div>
<div role="feed"><div role="article" aria-label="Feed article">Feed text</div></div>
<div role="math" aria-label="x squared">x²</div>
<div role="definition">Definition text</div>
<div role="term">Term text</div>
<div role="button" aria-roledescription="slide" tabindex="0">Described role</div>
<button aria-keyshortcuts="Control+S">Save</button>
<button aria-describedby="hint">Described button</button>
<p id="hint">Hint text</p>
<button aria-description="Description attribute">Description button</button>`,
  },
  hidden: {
    html: `<p>Visible text</p>
<p style="display: none">Display none</p>
<p style="visibility: hidden">Visibility hidden</p>
<p hidden>Hidden attribute</p>
<p aria-hidden="true">ARIA hidden</p>
<div inert><button>Inert button</button></div>
<p style="opacity: 0">Transparent text</p>
<p style="position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap">Visually hidden</p>
<p style="position: absolute; left: -9999px">Offscreen text</p>
<div style="height: 0; overflow: hidden"><p>Zero height</p></div>
<p>Last text</p>`,
  },
  names: {
    html: `<span id="first">First</span> <span id="second">Second</span>
<button aria-labelledby="first second">Ignored content</button>
<button aria-label="ARIA label">Content</button>
<button title="Title only"></button>
<button><img alt="Image alt" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="20" height="20"></button>
<a href="#img"><img alt="Linked image" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="20" height="20"></a>
<a href="#empty"></a>
<label for="for">Label for</label> <input id="for">
<button class="generated">Generated</button>
<style>.generated::before { content: "Before "; } .generated::after { content: " after"; }</style>
<div aria-label="Generic label">Generic content</div>
<p><span>Split </span><span>across </span><span>spans</span></p>`,
  },
  roledescription: {
    html: `<button aria-roledescription="attachment">Report.pdf</button>
<div role="region" aria-label="Slides" aria-roledescription="carousel"><div role="group" aria-label="1 of 3" aria-roledescription="slide">Slide one</div></div>
<nav aria-label="Site" aria-roledescription="menu bar"><a href="#a">Home</a></nav>
<div aria-roledescription="ignored">Generic text</div>
<section aria-roledescription="unnamed section"><p>Section text</p></section>
<a href="#file" aria-roledescription="download">File</a>
<h2 aria-roledescription="chapter">Chapter</h2>
<p aria-roledescription="note">Paragraph</p>
<img alt="Photo" aria-roledescription="portrait" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="20" height="20">
<div role="button" tabindex="0" aria-roledescription="  ">Blank</div>
<input type="checkbox" aria-label="Starred" aria-roledescription="star">`,
  },
  dpub: {
    html: `<section role="doc-chapter" aria-label="Chapter one"><p role="doc-subtitle">Subtitle</p><p>Chapter text<a href="#n1" role="doc-noteref">1</a></p></section>
<div role="doc-pagebreak" aria-label="Page 7"></div>
<img role="doc-cover" alt="Cover" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="20" height="20">
<aside role="doc-footnote" id="n1"><p>Footnote text</p><a href="#back" role="doc-backlink">Back</a></aside>
<div role="doc-bibliography"><ul><li>Bibliography item</li></ul></div>
<div role="doc-endnotes"><ol><li>Endnote</li></ol></div>
<nav role="doc-toc" aria-label="Contents"><a href="#c1">Chapter</a></nav>
<div role="doc-tip">Tip text</div>`,
  },
  dialog: {
    html: `<p>Behind the dialog</p>
<button>Behind button</button>
<dialog aria-labelledby="title"><h2 id="title">Dialog title</h2><p>Dialog body</p><button>Close</button></dialog>`,
    setup: `document.querySelector("dialog").showModal();`,
  },
  dialogs: {
    html: `<dialog open style="position: static"><h2>Heading first</h2><p>Body text</p><button>Close</button></dialog>
<dialog open style="position: static"><p>Text first</p><h3>Heading second</h3></dialog>
<dialog open style="position: static"><button>Only a button</button></dialog>
<div role="dialog"><p>Only text</p></div>
<div role="alertdialog"><h2>Alert heading</h2><p>Alert body</p></div>
<p>End</p>`,
  },
  parts: {
    html: `<h1>Parts</h1>
<div contenteditable="true" style="min-height: 2em"></div>
<div aria-labelledby="closed-title"><dialog><h2 id="closed-title">Closed dialog</h2></dialog></div>
<div aria-labelledby="sheet-title"><div style="position: fixed; width: 0; height: 0"></div><dialog><h2 id="sheet-title">Closed sheet</h2></dialog></div>
<svg width="120" height="48"><title>Visits</title><rect x="8" y="16" width="24" height="32"><title>Monday</title></rect></svg>
<input role="combobox" aria-expanded="false" placeholder="Search countries">
<textarea aria-label="New note" placeholder="Write a note"></textarea>
<input type="search" aria-label="Search notes" placeholder="Search">
<ul><li>Water is H<sub>2</sub>O</li></ul>
<div style="display: contents"><ul><li>Apples</li></ul></div>
<p>End</p>`,
  },
  markers: {
    html: `<ul><li>Parsed</li></ul>
<ul><li>Parsed <!-- -->split</li></ul>
<div id="built"></div>
<ul id="later"></ul>
<ul><li id="filled"> </li></ul>
<p>End</p>`,
    setup: `const built = document.createElement("ul");
for (const parts of [["Built"], ["Built ", "split"]]) {
  const item = document.createElement("li");
  item.append(...parts);
  built.append(item);
}
document.getElementById("built").append(built);
requestAnimationFrame(() => requestAnimationFrame(() => {
  const item = document.createElement("li");
  item.textContent = "Later";
  document.getElementById("later").append(item);
  document.getElementById("filled").firstChild.data = "Filled";
}));`,
  },
  live: {
    html: `<div aria-live="polite">Polite region</div>
<div aria-live="assertive">Assertive region</div>
<div aria-busy="true">Busy region</div>
<button popovertarget="pop">Popover button</button>
<div id="pop" popover>Popover text</div>`,
    setup: `document.getElementById("pop").showPopover();`,
  },
};

export type A11yStep = {
  action: string;
  find?: string;
  arg?: string | number;
  repeat?: number;
  until?: string;
};

export type A11yFlow = A11yPage & { steps: Array<A11yStep> };

export function flowLogger(url: string): string {
  return `{
  let sent = 0;
  const post = (entry) => fetch(${JSON.stringify(url)}, { method: "POST", body: ++sent + " " + entry, mode: "no-cors" });
  const named = (target) => target instanceof Element ? target.id || target.getAttribute("aria-label") || target.localName : "document";
  for (const type of ["click", "focusin", "input", "change", "toggle", "close", "cancel", "keydown", "scroll"])
    document.addEventListener(type, (event) => {
      const target = event.target;
      const detail = type === "scroll" && target instanceof Element ? " " + Math.round(target.scrollTop) : type === "keydown" ? " " + event.key : (type === "input" || type === "change") && "value" in target ? " " + target.value : "";
      post(type + " " + named(target) + detail);
    }, true);
}`;
}

const TALL = Array.from(
  { length: 30 },
  (_, index) => `<p>Line ${index + 1}</p>`,
).join("");

export const a11yFlows: Record<string, A11yFlow> = {
  focus: {
    html: `<button id="first">First</button>
<input id="field" aria-label="Field">
<button id="last">Last</button>
<div id="custom" role="button" tabindex="0">Custom</div>`,
    setup: `document.getElementById("field").focus();`,
    steps: [
      { action: "observe" },
      { action: "focus", find: "Last" },
      { action: "a11yFocus", find: "First" },
      { action: "click", find: "First" },
      { action: "click", find: "Custom" },
      { action: "setText", find: "Field", arg: "typed" },
    ],
  },
  modal: {
    html: `<p>Behind the dialog</p>
<button id="behind">Behind button</button>
<dialog id="dialog" aria-label="Modal"><p>Dialog body</p><button id="close" onclick="this.closest('dialog').close()">Close</button></dialog>`,
    setup: `document.getElementById("dialog").showModal();`,
    steps: [
      { action: "observe" },
      { action: "a11yFocus", find: "Behind button" },
      { action: "back" },
      { action: "observe" },
    ],
  },
  closing: {
    html: `<button id="opener">Opener</button>
<dialog id="dialog" aria-label="Modal"><p>Dialog body</p><button id="close" onclick="this.closest('dialog').close()">Close</button></dialog>`,
    setup: `document.getElementById("dialog").showModal();`,
    steps: [{ action: "click", find: "Close" }, { action: "observe" }],
  },
  popover: {
    html: `<button id="toggle" popovertarget="pop">Toggle</button>
<div id="pop" popover>Popover text</div>`,
    setup: `document.getElementById("pop").showPopover();`,
    steps: [
      { action: "observe" },
      { action: "back" },
      { action: "click", find: "Toggle" },
      { action: "click", find: "Toggle" },
    ],
  },
  inert: {
    html: `<div inert><button id="inert">Inert button</button></div>
<button id="live">Live button</button>`,
    steps: [
      { action: "click", find: "Inert button" },
      { action: "click", find: "Live button" },
    ],
  },
  adjust: {
    html: `<input id="volume" type="range" aria-label="Volume" min="0" max="10" value="4">
<div id="slider" role="slider" aria-label="ARIA slider" aria-valuemin="0" aria-valuemax="100" aria-valuenow="30" tabindex="0"></div>`,
    steps: [
      { action: "a11yFocus", find: "Volume" },
      { action: "scrollForward" },
      { action: "scrollBackward", repeat: 2 },
      { action: "setProgress", arg: 8 },
      { action: "a11yFocus", find: "ARIA slider" },
      { action: "scrollForward" },
      { action: "scrollBackward" },
    ],
  },
  scroll: {
    html: `<div id="scroller" tabindex="0" aria-label="Scroller" style="height: 120px; overflow: auto">${TALL}</div>`,
    steps: [
      { action: "a11yFocus", find: "Scroller" },
      { action: "scrollForward", repeat: 2 },
      { action: "scrollBackward" },
    ],
  },
  disclosure: {
    html: `<details id="details"><summary id="summary">More</summary><p>Hidden text</p></details>
<button id="menu" aria-expanded="false">Menu</button>`,
    steps: [
      { action: "expand", find: "More" },
      { action: "click", find: "More" },
      { action: "collapse", find: "More" },
      { action: "expand", find: "Menu" },
    ],
  },
  headings: {
    html: `<h1>Title</h1>
<p>Intro with <a href="#one">first link</a>.</p>
<nav aria-label="Site"><a href="#two">second link</a></nav>
<h2>Section</h2>
<main><h3>Deep</h3><ul><li>Item</li></ul><button>Press</button><input aria-label="Entry"></main>
<table><tr><td>Cell</td></tr></table>
<footer>Footer text</footer>`,
    steps: [
      { action: "next", arg: "HEADING", repeat: 4 },
      { action: "previous", arg: "HEADING", repeat: 3 },
      { action: "next", arg: "LINK", repeat: 3 },
      { action: "next", arg: "LANDMARK", repeat: 4 },
      { action: "previous", arg: "CONTROL", repeat: 4 },
      { action: "next", arg: "LIST", repeat: 2 },
      { action: "next", arg: "TABLE", repeat: 2 },
      { action: "next", arg: "H2", repeat: 2 },
    ],
  },
  roles: {
    html: `<header><p>Banner</p></header>
<nav aria-label="Primary"><a href="#a">Nav link</a></nav>
<main>
<h1>Heading one</h1>
<h3><a href="#h">Linked heading</a></h3>
<div role="heading" aria-level="8">Deep heading</div>
<section aria-label="Named section"><p>Section</p></section>
<form aria-label="Named form"><p>Form</p></form>
<search><p>Search</p></search>
<article><p>Article</p></article>
<aside><p>Aside</p></aside>
<blockquote>Quote</blockquote>
<figure><figcaption>Caption</figcaption></figure>
<p><mark>Marked</mark> <code>code</code> <em>emphasis</em> <strong>strong</strong> <time>noon</time> <del>gone</del> <ins>added</ins> <dfn>term</dfn> x<sub>1</sub> y<sup>2</sup></p>
<div role="note">Note</div>
<dl><dt>Term</dt><dd>Details</dd></dl>
<button aria-haspopup="menu">Menu button</button>
<button aria-haspopup="listbox">List button</button>
<button aria-haspopup="dialog">Dialog button</button>
<button aria-pressed="false">Toggle</button>
<button aria-roledescription="attachment">Report.pdf</button>
<a href="#b" aria-roledescription="download">File</a>
<div role="region" aria-label="Slides" aria-roledescription="carousel"><div role="group" aria-label="1 of 3" aria-roledescription="slide">Slide one</div></div>
<input type="email" aria-label="Email">
<input type="tel" aria-label="Phone">
<input type="url" aria-label="Address">
<input type="search" aria-label="Find">
<input type="checkbox" aria-label="Check">
<div role="radiogroup" aria-label="Choices"><input type="radio" aria-label="Radio"></div>
<div role="switch" aria-checked="false" tabindex="0">Switch</div>
<progress value="3" max="10" aria-label="Progress"></progress>
<meter value="0.5" aria-label="Meter"></meter>
<div role="spinbutton" aria-valuenow="2" aria-label="Spinner" tabindex="0"></div>
<div role="tablist"><div role="tab" aria-selected="true">Tab</div></div><div role="tabpanel">Panel</div>
<div role="menu"><div role="menuitem">Item</div><div role="menuitemcheckbox" aria-checked="true">Checked item</div></div>
<div role="tree"><div role="treeitem">Leaf</div></div>
<div role="toolbar" aria-label="Tools"><button>Tool</button></div>
<div role="alert">Alert</div>
<div role="status">Status</div>
<div role="log">Log</div>
<div role="timer">Timer</div>
<div role="tooltip">Tip</div>
<div role="math" aria-label="Formula">x</div>
<img alt="Picture" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="20" height="20">
<table><tr><th>Head</th></tr><tr><td>Cell</td></tr></table>
<details><summary>Summary</summary><p>Inside</p></details>
<select aria-label="Select"><option>One</option></select>
</main>
<footer><p>Footer</p></footer>`,
    steps: [{ action: "roles" }],
  },
  dpub: { html: a11yPages.dpub?.html ?? "", steps: [{ action: "roles" }] },
  parts: {
    html: a11yPages.parts?.html ?? "",
    steps: [{ action: "read" }, { action: "roles" }],
  },
  announce: {
    html: `<output id="count">0</output>
<button onclick="const count = document.getElementById('count'); count.value = String(Number(count.value) + 1)">Add one</button>
<div id="saved" aria-live="polite"></div>
<button onclick="document.getElementById('saved').textContent = 'Saved'">Save</button>`,
    steps: [
      { action: "click", find: "Add one" },
      { action: "click", find: "Save" },
    ],
  },
  aria: { html: a11yPages.aria?.html ?? "", steps: [{ action: "roles" }] },
  leaves: { html: a11yPages.leaves?.html ?? "", steps: [{ action: "roles" }] },
  blank: {
    html: `<p>Before</p>
<a href="#one">One</a> <a href="#two">Two</a> <button>Three</button> <span>Four</span>
<p>&nbsp;</p>
<h2>&nbsp;</h2>
<h2></h2>
<blockquote>&nbsp;</blockquote>
<pre>  </pre>
<ul><li>&nbsp;</li></ul>
<button style="white-space: pre"> </button>
<p>After</p>`,
    steps: [{ action: "read" }],
  },
  collections: {
    html: `<ul><li>One</li><li>Two</li></ul>
<ol><li>First</li><li>Second</li><li>Third</li></ol>
<ul><li>Outer<ul><li>Inner one</li><li>Inner two</li></ul></li></ul>
<dl><dt>Term</dt><dd>Definition</dd><dt>Other term</dt><dd>Other definition</dd></dl>
<div role="listbox" aria-label="Choices"><div role="option" aria-selected="true">Yes</div><div role="option">No</div></div>
<div role="listbox" aria-label="Many" aria-multiselectable="true"><div role="option">Red</div><div role="option">Blue</div></div>
<div role="tablist"><div role="tab" aria-selected="true">Tab one</div><div role="tab">Tab two</div></div>
<div role="menu"><div role="menuitem">Item</div><div role="menuitemcheckbox" aria-checked="true">Checked</div></div>
<div role="tree"><div role="treeitem" aria-expanded="true">Parent<div role="group"><div role="treeitem">Child</div></div></div><div role="treeitem">Sibling</div></div>
<div role="radiogroup" aria-label="Radios"><input type="radio" aria-label="A"><input type="radio" aria-label="B"></div>
<div role="list"><div role="listitem" aria-posinset="3" aria-setsize="9">Third of nine</div></div>
${a11yPages.table?.html ?? ""}
<table>
<caption>Spans</caption>
<tr><th>Region</th><th colspan="2">Sales</th></tr>
<tr><th scope="row" rowspan="2">North</th><td>1</td><td>2</td></tr>
<tr><td>3</td><td>4</td></tr>
</table>`,
    steps: [{ action: "collections" }],
  },
  granularity: {
    html: `<p id="text">Alpha beta gamma.</p>
<p>Second paragraph.</p>`,
    steps: [
      { action: "a11yFocus", find: "Alpha beta gamma." },
      { action: "nextGranularity", arg: 2, repeat: 4 },
      { action: "previousGranularity", arg: 2, repeat: 2 },
      { action: "nextGranularity", arg: 1, repeat: 3 },
      { action: "nextGranularity", arg: 8, repeat: 2 },
    ],
  },
};

export const a11yTables: Record<string, A11yPage> = {
  table: { html: a11yPages.table?.html ?? "" },
  spans: {
    html: `<table>
<caption>Spans</caption>
<tr><th>Region</th><th colspan="2">Sales</th></tr>
<tr><th scope="row" rowspan="2">North</th><td>1</td><td>2</td></tr>
<tr><td>3</td><td>4</td></tr>
</table>`,
  },
};

export type AppFlow = {
  app: string;
  path?: string;
  env?: Record<string, string>;
  mask?: RegExp;
  settled?: string;
  steps: Array<A11yStep>;
};

function frameworkFlow(name: string, isRouted: boolean): AppFlow {
  return {
    app: `frameworks/${name}`,
    steps: [
      { action: "read" },
      { action: "click", find: "Count: 0" },
      { action: "setText", arg: "Ada" },
      { action: "read" },
      ...(isRouted
        ? [
            { action: "click", find: "About", until: "From the server" },
            { action: "read" },
          ]
        : []),
    ],
  };
}

function exampleFlow(name: string, steps: Array<A11yStep>): AppFlow {
  return {
    app: "apps/examples",
    env: { VITE_EXAMPLE: name },
    steps: [{ action: "read" }, ...steps],
  };
}

const CORPUS_ROUTES = [
  "chart-js",
  "codemirror",
  "d3",
  "dompurify",
  "echarts",
  "embla-carousel",
  "floating-ui",
  "gsap",
  "katex",
  "leaflet",
  "lexical",
  "lottie-web",
  "maplibre-gl",
  "marked",
  "motion",
  "pixi-js",
  "shiki",
  "sortablejs",
  "swiper",
  "three",
  "tiptap",
];

export const appFlows: Record<string, AppFlow> = {
  counter: {
    app: "apps/counter",
    steps: [
      { action: "read" },
      { action: "click", find: "+", repeat: 2 },
      { action: "click", find: "−" },
      { action: "read" },
      { action: "click", find: "Reset" },
      { action: "read" },
    ],
  },
  todo: {
    app: "apps/todo",
    steps: [
      { action: "read" },
      { action: "setText", find: "New todo", arg: "Buy milk" },
      { action: "click", find: "Add" },
      { action: "read" },
      { action: "click", find: "Buy milk" },
      { action: "read" },
      { action: "click", find: "Active" },
      { action: "read" },
      { action: "click", find: "All" },
      { action: "click", find: "Delete Buy milk" },
      { action: "read" },
    ],
  },
  feed: {
    app: "apps/feed",
    mask: /\b\d+[mhdwy]\b/g,
    steps: [
      { action: "read", arg: 12 },
      { action: "click", find: "Like" },
      { action: "read", arg: 12 },
      { action: "click", find: "Liked" },
    ],
  },
  notes: {
    app: "apps/notes",
    steps: [
      { action: "read" },
      { action: "setText", find: "New note", arg: "Ferry times" },
      { action: "click", find: "Add" },
      { action: "read" },
      { action: "click", find: "Edit" },
      { action: "read" },
      { action: "click", find: "Cancel" },
      { action: "read" },
    ],
  },
  kit: {
    app: "apps/kit",
    steps: [
      { action: "read" },
      { action: "click", find: "About", until: "untitled page" },
      { action: "read" },
    ],
  },
  lab: {
    app: "apps/lab",
    mask: /\b\d+ ms\b/g,
    steps: [{ action: "read", arg: 60 }],
  },
  "example-counter": exampleFlow("counter", [
    { action: "click", find: "Add one", repeat: 2 },
    { action: "read" },
  ]),
  "example-daylight": {
    ...exampleFlow("daylight", [
      { action: "click", find: "Noon" },
      { action: "read" },
    ]),
    mask: /\b\d{1,2}:\d{2}(?:\s?[AP]M)?/g,
  },
  "example-confirm": exampleFlow("confirm", [
    { action: "click", find: "Delete all notes" },
    { action: "read" },
    { action: "click", find: "Delete" },
    { action: "read" },
  ]),
  "example-events": exampleFlow("events", [
    { action: "click", find: "Tap here" },
    { action: "read" },
  ]),
  "example-shuffle": exampleFlow("shuffle", []),
  "example-signup": exampleFlow("signup", [
    { action: "click", find: "Sit outside" },
    { action: "setText", find: "Name", arg: "Ada" },
    { action: "read" },
  ]),
  ...Object.fromEntries(
    ["angular", "lit", "preact", "react", "solid", "svelte", "vue"].map(
      (name) => [name, frameworkFlow(name, false)],
    ),
  ),
  ...Object.fromEntries(
    [
      "astro",
      "astro-static",
      "next",
      "nuxt",
      "react-router",
      "sveltekit",
      "tanstack-start",
    ].map((name) => [name, frameworkFlow(name, true)]),
  ),
  ...Object.fromEntries(
    CORPUS_ROUTES.map((name) => [
      `corpus-${name}`,
      {
        app: "apps/corpus",
        path: `/#${name}`,
        settled: `corpus.result(${JSON.stringify(name)}) != null`,
        steps: [
          { action: "wait", arg: 5000 },
          { action: "read", find: "zod" },
        ],
      },
    ]),
  ),
};
