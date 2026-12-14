import type { SNDocument } from "#renderer";
import type { Storage } from "#web/storage";
import { document } from "#renderer";
import { dispatch, trust } from "#web/events";
import { joinGroup } from "#web/messaging";
import {
  documentStorage,
  isSameArea,
  StorageEvent,
  storageHooks,
  storageOwner,
} from "#web/storage";
import { frameWindowOf } from "./frame-context.ts";
import { childFrames } from "./frame.ts";
import { windowTarget } from "./window-target.ts";

type Area = "localStorage" | "sessionStorage";

type Change = {
  area: Area;
  key: string | null;
  oldValue: string | null;
  newValue: string | null;
  url: string;
  origin: string;
};

function documentsOf(owner: SNDocument, found: Array<SNDocument>): void {
  found.push(owner);
  for (const frame of childFrames(owner)) {
    const inner = Reflect.get(frame, "contentDocument") as SNDocument | null;
    if (inner != null) documentsOf(inner, found);
  }
}

function mainArea(area: Area): Storage {
  const found: unknown = Reflect.get(globalThis, area);
  return found as Storage;
}

function areaOf(owner: SNDocument, area: Area): Storage {
  const main = mainArea(area);
  return owner === document ? main : documentStorage(owner, main);
}

function originOf(owner: SNDocument): string {
  if (owner === document) return Reflect.get(globalThis, "origin");
  return frameWindowOf(owner)?.origin ?? "null";
}

function fire(change: Change, writer: SNDocument | null): void {
  const found: Array<SNDocument> = [];
  documentsOf(document, found);
  for (const owner of found) {
    const view = owner === document ? windowTarget : frameWindowOf(owner);
    if (view == null || owner === writer || originOf(owner) !== change.origin)
      continue;
    const event = new StorageEvent("storage", {
      key: change.key,
      oldValue: change.oldValue,
      newValue: change.newValue,
      url: change.url,
      storageArea: areaOf(owner, change.area),
    });
    trust(event);
    dispatch(view, event);
  }
}

function isChange(value: unknown): value is Change {
  return (
    typeof value === "object" &&
    value != null &&
    typeof Reflect.get(value, "area") === "string" &&
    typeof Reflect.get(value, "origin") === "string"
  );
}

export function installStorageEvents(): void {
  const send = joinGroup("storage", (value) => {
    if (isChange(value)) fire(value, null);
  });
  storageHooks.changed = (storage, key, oldValue, newValue) => {
    const writer = (storageOwner(storage) ?? document) as SNDocument;
    const change: Change = {
      area: isSameArea(storage, mainArea("localStorage"))
        ? "localStorage"
        : "sessionStorage",
      key,
      oldValue,
      newValue,
      url: writer.URL,
      origin: originOf(writer),
    };
    setTimeout(() => {
      fire(change, writer);
    }, 0);
    send?.(change);
  };
}
