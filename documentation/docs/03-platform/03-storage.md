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

Once a transaction completes, its data is on the disk and survives even if the system kills the app a moment later. Because records are read when you ask for them, a database can be much larger than the memory of the phone.

## Files

Keep a file as a `Blob` in IndexedDB, then make a URL from it to show it:

```ts
image.src = URL.createObjectURL(blob);
```

## Offline responses

Because a phone has no service workers, nothing answers `fetch` from a cache for you. Look in the cache yourself:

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

`get` resolves with `null` when there is no value. If you want the user to unlock a value with Face ID, Touch ID, or a fingerprint each time the app reads it, pass `requireAuthentication` when you save it and `prompt` when you read it:

```ts
if (secureStorage.authenticationSupported)
  await secureStorage.set("refresh-token", token, {
    requireAuthentication: true,
  });

const saved = await secureStorage.get("refresh-token", {
  prompt: "Sign in to your account",
});
```

If the user cancels, `get` rejects with a `NotAllowedError`. If they add or remove a fingerprint or a face, the system discards the values that need it. In that case, `get` resolves with `null`. On iOS, Face ID needs a purpose string: add `permissions: { biometrics: "Why the app needs it" }` to `nativium()` in `vite.config.ts`.

On the web, `secureStorage` keeps values in IndexedDB, encrypted with a key that scripts can't read. Since the browser doesn't keep that key in hardware and can't ask for biometrics, `authenticationSupported` is `false` there.
