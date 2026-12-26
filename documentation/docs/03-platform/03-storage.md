---
title: Storage
---

You store data with the web's own APIs. On a phone, all of it goes into a SQLite database that belongs to the app:

| API              | Good for                                     | Kept until                           |
| ---------------- | -------------------------------------------- | ------------------------------------ |
| `localStorage`   | settings and other small values (up to 5 MB) | the user deletes the app or its data |
| `sessionStorage` | the state of the current session             | the app is closed                    |
| `indexedDB`      | records, files, and anything large           | the user deletes the app or its data |
| `caches`         | responses to use offline                     | the user deletes the app or its data |

The system never clears this data to make room, so `navigator.storage.persist()` is always granted.

## Backups

When a user backs up a phone or moves to a new one, the app's `localStorage`, IndexedDB, and `caches` go along. These stay on the phone:

- `secureStorage` values, which only this phone's hardware can decrypt
- cookies, and everything that pages in an `<iframe>` or a sign-in window stored
- service worker registrations, push subscriptions, scheduled notifications, pending syncs, and background fetches
- the server responses that the app keeps as [offline data](loading-data#offline-data)
- downloaded [updates](building-for-release#over-the-air-updates)

After restoring a backup, users sign in again. Plan for data that arrives without its token: when `secureStorage.get()` resolves with `null`, show the sign-in screen.

The app has to set up the rest again. Register the service worker and subscribe to push on every start, and don't skip it because of a flag in `localStorage`: the flag is restored, but the subscription isn't. If the app schedules notifications, compare its own data at launch with `registration.getNotifications({ includeTriggered: true })` and schedule the missing ones.

A restored phone can't read data that you encrypted with a key from `secureStorage`, or open a `CryptoKey` that you saved in IndexedDB. Keep such data out of `localStorage` and IndexedDB, or make sure that the app can fetch it again.

## IndexedDB

Libraries like idb and Dexie work unchanged:

```ts
import { openDB } from "idb";

const db = await openDB("notes", 1, {
  upgrade(db) {
    db.createObjectStore("notes", { keyPath: "id", autoIncrement: true });
  },
});

await db.add("notes", { text: "Buy milk", created: new Date() });
```

Once a transaction completes, its data is on disk and survives even if the system kills the app a moment later. Because records are read only when you request them, a database can be much larger than the phone's memory.

A transaction that's still running when the page reloads, navigates, or closes finishes first, if that takes less than a second. After a second, only the transactions that called `commit()` go on, and the others are aborted. No new transaction starts then, so if you await saves one after another, the page can close before the later ones. Put them in one transaction:

```ts
const tx = db.transaction("notes", "readwrite");
for (const note of notes) tx.store.put(note);
await tx.done;
```

## Files

Store a file as a `Blob` in IndexedDB, then create a URL from it to display the file:

```ts
image.src = URL.createObjectURL(blob);
```

## Offline responses

On a phone, there are no service workers to serve cached responses to `fetch` requests. Check the cache yourself:

```ts
const cache = await caches.open("trips");
const response =
  (await cache.match("/api/trips")) ?? (await fetch("/api/trips"));
```

You don't need this for the app's own files, which ship inside the app and load offline.

## Secrets

Keep tokens and passwords in `secureStorage`, which puts them in the iOS keychain and the Android keystore instead of the app's database:

```ts
import { secureStorage } from "@nativium/core/native";

await secureStorage.set("refresh-token", token);
const saved = await secureStorage.get("refresh-token");
await secureStorage.delete("refresh-token");
```

`get` resolves with `null` when there is no value.

To require Face ID, Touch ID, or a fingerprint each time the app reads a value, pass `requireAuthentication` when you save the value and `prompt` when you read it:

```ts
if (secureStorage.authenticationSupported)
  await secureStorage.set("refresh-token", token, {
    requireAuthentication: true,
  });

const saved = await secureStorage.get("refresh-token", {
  prompt: "Sign in to your account",
});
```

If the user cancels authentication, `get` rejects with a `NotAllowedError`. If the user adds or removes a fingerprint or face, the system discards values that require biometric authentication. For those values, `get` resolves with `null`.

On iOS, Face ID requires a purpose string. Add `permissions: { biometrics: "Why the app needs it" }` to `nativium()` in `vite.config.ts`.

On the web, `secureStorage` stores values in IndexedDB and encrypts them with a key that scripts can't read. The browser doesn't store that key in hardware and can't prompt for biometrics, so `authenticationSupported` is `false`.
