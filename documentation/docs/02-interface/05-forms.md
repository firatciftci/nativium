---
title: Forms
---

HTML forms use the platform's native fields, pickers, and keyboard:

```html src=./examples/signup/signup.html

```

```css src=./examples/signup/signup.css

```

```ts src=./examples/signup/signup.ts

```

## Text fields

`<input>`, `<textarea>`, and `contenteditable` elements use the platform's native text fields, so they support selection, autocorrect, autofill, dictation, and keyboards for every language.

These attributes control the keyboard and text entry:

- `type` and `inputmode` pick the layout (`email`, `tel`, `numeric`, and so on)
- `enterkeyhint` sets the label of the return key
- `autocomplete` tells the autofill service what to fill in
- `autocapitalize`, `autocorrect`, and `spellcheck` turn automatic capitalization, autocorrection, and spellchecking on or off

On Android, submitting a form tells the system's autofill service that the user is done, so the service can offer to save a new password. If your app cancels the `submit` event and signs in with `fetch`, the service gets notified when the form leaves the page or the URL changes, as in Chrome.

On Android, `:autofill` matches a field the autofill service has filled until the field's value changes. On iOS, `:autofill` never matches because the system doesn't tell apps when it fills a field.

## Pickers

- `<select>` opens a menu on iOS and a list dialog on Android. With `multiple`, it appears as a list on the page instead.
- `date`, `time`, `datetime-local`, `month`, `week`, and `color` inputs open the platform's pickers in the phone's language.
- `file` inputs open the photo picker when `accept` has only image and video types. Otherwise, they open the document picker.
- `list` shows the options of a `<datalist>` as suggestions.

## Validation

`required`, `pattern`, `min`, and the other constraints work, as do `checkValidity()` and `setCustomValidity()`. When a form can't be submitted, the first invalid field gets focus and shows its message in a bubble, as it does in Safari and Chrome.

## Submitting

Users can submit a form with its submit button or the return key. To submit it programmatically, call `requestSubmit()`. Handle the `submit` event and send the form data yourself using `FormData`:

```ts
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  await fetch("/api/bookings", { method: "POST", body: new FormData(form) });
});
```
