---
title: Accessibility
---

The HTML and ARIA that make a page accessible on the web make the app accessible too. The core builds an accessibility tree by Chromium's rules, which VoiceOver and TalkBack read:

```html
<button aria-pressed="false" aria-label="Like">♡ 12</button>
<img src="/avatar.webp" alt="" width="40" height="40" />
```

A screen reader says "Like, button" and skips the image because its `alt` is empty.

## What carries over

- Roles, names, states, and the reading order come from your elements, as they do in a browser.
- VoiceOver's rotor and TalkBack's reading controls jump between headings, links, landmarks, lists, tables, and form fields, the same way they do in Safari and Chrome. TalkBack also reads text by character, word, and line.
- TalkBack gives each element the same role it has in Chrome (such as "heading 2" or "menu pop up button"); `aria-roledescription` replaces it.
- VoiceOver can move by row and column in a data table, because each table gives it the same rows, columns, spans, and header cells that Safari gives it.
- TalkBack announces how many items a list has, where each item sits in it, and a table's rows, columns, and spans, the same way Chrome does.
- The DPUB-ARIA roles for digital publishing, such as `doc-chapter`, `doc-noteref`, and `doc-toc`, work as they do in the browser.
- The screen reader announces `aria-live` regions and skips `inert` and `aria-hidden` elements.
- `document.title` names the screen.
- A double tap clicks an element. A swipe up or down steps a slider and fires `input` and `change`.
- Text in `rem` grows with [the user's text size](units-and-safe-areas#text-that-scales).

## Custom actions

VoiceOver and TalkBack have a menu of actions for the current element. `aria-actions` fills it so that people don't have to swipe to each button:

```html
<p aria-actions="reply archive">Are you coming on Friday?</p>
<button id="reply">Reply</button>
<button id="archive">Archive</button>
```

## Focus

With a hardware keyboard, Tab moves through the page in Chromium's order. Keep a visible focus ring for it:

```css
:focus-visible {
  outline: 2px solid;
  outline-offset: 2px;
}
```

## Where Nativium differs from Safari

On iOS, VoiceOver gets what Safari gives it for the same page. On Android, TalkBack gets what Chrome gives it. There are four exceptions, three of them places where Safari makes VoiceOver read a name twice. In those, Nativium follows Chrome:

- A `<label>` around a checkbox, radio button, or switch names the control once, unlike Safari, which also exposes the label's text again after the control.
- A `<summary>` is one button with its name said once, unlike Safari, which puts the name in the button's label twice and adds an inner button for the disclosure triangle.
- An `<input role="combobox">` reads its placeholder once, unlike Safari, which also exposes the placeholder as static text after the field.

The fourth is about list markers. VoiceOver always reads a list item's marker together with its text ("• Apples"), as Safari does when it parses the list from HTML. Safari reads the marker as a separate element after the item when the item's content changes after the page has loaded (for example, when a framework hydrates or adds items), so what it reads depends on when the list was built.

## Checking it

[`nativium verify`](verifying-an-app) finds controls without a name and flags places where the screen reader sees something other than what you wrote. To look for yourself, print what the screen reader gets:

```sh
pnpm nativium drive reader --on ios
```

UI test tools such as Maestro read the platform's accessibility tree and find elements by the same labels and text that a screen reader announces:

```yaml
- tapOn: "New todo"
- inputText: "Buy milk"
- tapOn: "Add"
- assertVisible: "Buy milk"
```

Nativium's own tests can't swipe through an app with a real screen reader, so try that on a phone before you release.
