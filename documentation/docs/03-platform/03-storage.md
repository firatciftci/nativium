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
