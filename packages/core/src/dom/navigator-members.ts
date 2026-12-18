import { nativeHost } from "#connection";
import { dispatch, EventTarget, trust, withEventHandlers } from "#web/events";
import { beaconBody } from "#web/fetch";
import { DOMRect } from "#web/geometry";
import { idl, slotted } from "#web/idl";

const INTERNAL = Symbol("navigator members");
const BEACON_QUOTA = 65_536;
const SAFELISTED = new Set([
  "application/x-www-form-urlencoded",
  "multipart/form-data",
  "text/plain",
]);

function illegal(name: string, token: symbol | undefined): void {
  if (token !== INTERNAL)
    throw new TypeError(`Failed to construct '${name}': Illegal constructor`);
}

function required(method: string, owner: string, args: Array<unknown>): void {
  if (args.length === 0)
    throw new TypeError(
      `Failed to execute '${method}' on '${owner}': 1 argument required, but only 0 present.`,
    );
}

const lists = slotted<{ owner: string }>();

function emptyList(name: string): {
  new (token?: symbol): object;
  prototype: object;
} {
  const List = class {
    constructor(token?: symbol) {
      illegal(name, token);
      lists.slots.set(this, { owner: name });
    }

    get length(): number {
      lists.slot(this);
      return 0;
    }

    item(...args: Array<unknown>): null {
      required("item", lists.slot(this).owner, args);
      return null;
    }

    namedItem(...args: Array<unknown>): null {
      required("namedItem", lists.slot(this).owner, args);
      return null;
    }
  };
  Object.defineProperty(List, "name", { value: name });
  Object.defineProperty(List.prototype, Symbol.iterator, {
    value: Array.prototype[Symbol.iterator],
    writable: true,
    configurable: true,
  });
  return List;
}

function lengths(type: { prototype: object }, names: Array<string>): void {
  for (const name of names)
    Object.defineProperty(
      Reflect.get(type.prototype, name) as object,
      "length",
      { value: 1 },
    );
}

export const PluginArray = emptyList("PluginArray");
export const MimeTypeArray = emptyList("MimeTypeArray");

Object.defineProperty(PluginArray.prototype, "refresh", {
  value: function refresh(this: object): void {
    lists.slot(this);
  },
  writable: true,
  configurable: true,
});
lengths(PluginArray, ["item", "namedItem"]);
lengths(MimeTypeArray, ["item", "namedItem"]);
idl(PluginArray);
idl(MimeTypeArray);

export class Plugin {
  constructor(token?: symbol) {
    illegal("Plugin", token);
  }

  get name(): string {
    return "";
  }

  get filename(): string {
    return "";
  }

  get description(): string {
    return "";
  }

  get length(): number {
    return 0;
  }

  item(...args: Array<unknown>): null {
    required("item", "Plugin", args);
    return null;
  }

  namedItem(...args: Array<unknown>): null {
    required("namedItem", "Plugin", args);
    return null;
  }
}

lengths(Plugin, ["item", "namedItem"]);
idl(Plugin);

export class MimeType {
  constructor(token?: symbol) {
    illegal("MimeType", token);
  }

  get type(): string {
    return "";
  }

  get suffixes(): string {
    return "";
  }

  get description(): string {
    return "";
  }

  get enabledPlugin(): Plugin | null {
    return null;
  }
}

idl(MimeType);

const keyboards = slotted<{ overlaysContent: boolean; rect: DOMRect }>();

export class VirtualKeyboard extends EventTarget {
  declare ongeometrychange: ((event: Event) => void) | null;

  constructor(token?: symbol) {
    super();
    illegal("VirtualKeyboard", token);
    keyboards.slots.set(this, {
      overlaysContent: false,
      rect: new DOMRect(0, 0, 0, 0),
    });
  }

  get boundingRect(): DOMRect {
    return keyboards.slot(this).rect;
  }

  get overlaysContent(): boolean {
    return keyboards.slot(this).overlaysContent;
  }

  set overlaysContent(value: unknown) {
    const slot = keyboards.slot(this);
    slot.overlaysContent = Boolean(value);
    syncKeyboard(slot);
  }

  show(): void {
    keyboards.slot(this);
  }

  hide(): void {
    keyboards.slot(this);
  }
}

withEventHandlers(VirtualKeyboard, ["geometrychange"]);
idl(VirtualKeyboard);

const virtualKeyboard = new VirtualKeyboard(INTERNAL);

function syncKeyboard(slot: { overlaysContent: boolean; rect: DOMRect }): void {
  const { x, y, width, height } = slot.rect;
  nativeHost()?.animations?.(
    JSON.stringify({
      op: "viewport",
      overlays: slot.overlaysContent,
      keyboard: [x, y, width, height],
    }),
  );
}

export function resetVirtualKeyboard(): void {
  const slot = keyboards.slot(virtualKeyboard);
  slot.overlaysContent = false;
  slot.rect = new DOMRect(0, 0, 0, 0);
  syncKeyboard(slot);
}

export function keyboardGeometry(
  width: number,
  height: number,
  inset: number,
): void {
  const slot = keyboards.slot(virtualKeyboard);
  const top = Math.ceil(height - inset - 1e-3);
  const bottom = Math.floor(height + 1e-3);
  slot.rect =
    inset > 0
      ? new DOMRect(0, top, Math.floor(width + 1e-3), bottom - top)
      : new DOMRect(0, 0, 0, 0);
  syncKeyboard(slot);
  const event = new Event("geometrychange");
  trust(event);
  dispatch(virtualKeyboard, event);
}

export function navigatorMembers({
  fetch,
  baseURL,
}: {
  fetch: (input: string, init: RequestInit) => Promise<unknown>;
  baseURL: () => string;
}): Record<string, unknown> {
  const plugins = new PluginArray(INTERNAL);
  const mimeTypes = new MimeTypeArray(INTERNAL);
  const beacons = { inflight: 0 };
  const context = "Failed to execute 'sendBeacon' on 'Navigator': ";
  return {
    plugins,
    mimeTypes,
    pdfViewerEnabled: false,
    javaEnabled(): boolean {
      return false;
    },
    sendBeacon(url: unknown, ...rest: Array<unknown>): boolean {
      if (arguments.length === 0)
        throw new TypeError(
          `${context}1 argument required, but only 0 present.`,
        );
      const target = URL.parse(String(url), baseURL());
      if (target == null)
        throw new TypeError(
          `${context}The URL argument is ill-formed or unsupported.`,
        );
      if (target.protocol !== "http:" && target.protocol !== "https:")
        throw new TypeError(
          `${context}Beacons are only supported over HTTP(S).`,
        );
      const body = beaconBody(rest[0]);
      if (body == null)
        throw new TypeError(
          `${context}sendBeacon cannot have a ReadableStream body.`,
        );
      const size = body.bytes.byteLength;
      if (beacons.inflight + size > BEACON_QUOTA) return false;
      beacons.inflight += size;
      const essence = body.type?.split(";", 1)[0]?.trim().toLowerCase();
      void fetch(target.href, {
        method: "POST",
        body: body.bytes,
        headers: body.type == null ? {} : { "Content-Type": body.type },
        keepalive: true,
        credentials: "include",
        mode: essence == null || SAFELISTED.has(essence) ? "no-cors" : "cors",
      })
        .catch(() => null)
        .finally(() => {
          beacons.inflight -= size;
        });
      return true;
    },
    virtualKeyboard,
  };
}
