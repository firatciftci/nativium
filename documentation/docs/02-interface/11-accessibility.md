---
title: Accessibility
---

The HTML and ARIA that make a page accessible on the web make the app accessible too. The core uses Chromium's rules to build the accessibility tree that VoiceOver and TalkBack read:

```html
<button aria-pressed="false" aria-label="Like">♡ 12</button>
<img src="/avatar.webp" alt="" width="40" height="40" />
```

A screen reader says "Like, button" and skips the image because its `alt` is empty.

## What carries over

- Roles, names, states, and the reading order come from your elements, as they do in a browser.
- VoiceOver's rotor and TalkBack's reading controls jump between headings, links, landmarks, lists, tables, and form fields, the same way they do in Safari and Chrome. TalkBack also reads text by character, word, and line.
- TalkBack announces the same role for each element as it does in Chrome (such as "heading 2" or "menu pop up button"). If you set `aria-roledescription`, TalkBack announces that description instead.
- VoiceOver can move by row and column in a data table because the table exposes the same rows, columns, spans, and header cells as Safari.
- As in Chrome, TalkBack announces the number of items in a list and each item's position, as well as the rows, columns, and spans in a table.
- The DPUB-ARIA roles for digital publishing, such as `doc-chapter`, `doc-noteref`, and `doc-toc`, work as they do in the browser.
- The screen reader announces `aria-live` regions and skips `inert` and `aria-hidden` elements.
- `document.title` names the screen.
- A double tap clicks an element. A swipe up or down moves a slider by one step and fires `input` and `change`.
- Text in `rem` grows with [the user's text size](units-and-safe-areas#text-that-scales).

## Custom actions

VoiceOver and TalkBack have a menu of actions for the current element. `aria-actions` fills it so that people don't have to swipe to each button:

```html
<p aria-actions="reply archive">Are you coming on Friday?</p>
<button id="reply">Reply</button>
<button id="archive">Archive</button>
```

## Focus

On a hardware keyboard, Tab moves focus through the page in Chromium's order. Keep the focus ring visible:

```css
:focus-visible {
  outline: 2px solid;
  outline-offset: 2px;
}
```

## Where Nativium differs from Safari

On Android, Nativium exposes the same accessibility information to TalkBack as Chrome does. On iOS, it exposes the same information to VoiceOver as Safari does, with four exceptions.

In three cases, Safari makes VoiceOver read a name twice. Nativium follows Chrome instead:

- When a `<label>` wraps a checkbox, radio button, or switch, it names the control once. Safari also exposes the label's text after the control.
- A `<summary>` is exposed as a single button whose name is announced once. Safari includes the name twice in the button's label and adds an inner button for the disclosure triangle.
- The placeholder of an `<input role="combobox">` is announced once. Safari also exposes the placeholder as static text after the field.

The fourth is about list markers. VoiceOver always reads a list item's marker together with its text ("• Apples"), as Safari does when it parses the list from HTML. Safari reads the marker as a separate element after the item when the item's content changes after the page has loaded (for example, when a framework hydrates or adds items), so what it reads depends on when the list was built.

## Checking it

[`nativium verify`](verifying-an-app) finds controls without a name and flags differences between what you wrote and what the screen reader sees. To inspect the accessibility tree yourself, print what the screen reader gets:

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

Before you release, swipe through the app on a phone with a real screen reader. Nativium's own tests can't do this.
