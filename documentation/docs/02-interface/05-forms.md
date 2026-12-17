---
title: Forms
---

Forms are HTML forms whose fields, pickers, and keyboard come from the platform:

```html src=./examples/signup/signup.html

```

```css src=./examples/signup/signup.css

```

```ts src=./examples/signup/signup.ts

```

## Text fields

`<input>`, `<textarea>`, and `contenteditable` elements are the platform's own text fields, so selection, autocorrect, autofill, dictation, and keyboards for every language all work. These attributes shape the keyboard:

- `type` and `inputmode` pick the layout (`email`, `tel`, `numeric`, and so on)
- `enterkeyhint` sets the label of the return key
- `autocomplete` says what to fill in
- `autocapitalize`, `autocorrect`, and `spellcheck` turn the corrections on and off

On Android, submitting a form tells the system's autofill service that the user is done, which lets the service offer to save a new password. If your app cancels the `submit` event and signs in with `fetch`, the service learns about it once the form leaves the page or the URL changes, as in Chrome. `:autofill` matches a field the autofill service has filled, until its value changes. iOS doesn't tell apps when it fills a field, so `:autofill` never matches there.

## Pickers

- `<select>` opens a menu on iOS and a list dialog on Android. With `multiple`, it stays a list in the page.
- `date`, `time`, `datetime-local`, `month`, `week`, and `color` inputs open the platform's pickers, in the language of the phone.
- `file` inputs open the photo picker when `accept` has only image and video types. Otherwise, they open the document picker.
- `list` shows the options of a `<datalist>` as suggestions.

## Validation

`required`, `pattern`, `min`, and the other constraints work, as do `checkValidity()` and `setCustomValidity()`. When a form can't be submitted, the first invalid field gets focus and shows its message in a bubble, as it does in Safari and Chrome.

## Submitting

A form is submitted by its button, by the return key, or by `requestSubmit()`. Handle `submit` and send a `FormData` yourself:

```ts
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  await fetch("/api/bookings", { method: "POST", body: new FormData(form) });
});
```
