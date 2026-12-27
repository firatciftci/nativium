import { Buffer } from "node:buffer";
import { CookieJar } from "tough-cookie";
import { binding } from "#binding";
import type { HeadlessStub } from "./headless-natives.ts";
import type { Host } from "./host.ts";
import type { ClipboardEntry } from "./web/clipboard.ts";
import type { Entry } from "./web/data-store.ts";
import type { File as WebFile } from "./web/form-data.ts";
import type { DeviceSystem } from "./web/user-agent.ts";
import { connection } from "./connection.ts";
import { directionOf } from "./dom/selection.ts";
import { HeadlessAppReview } from "./headless-app-review.ts";
import { HeadlessAppleSignIn } from "./headless-apple-sign-in.ts";
import { HeadlessAudioSession } from "./headless-audio-session.ts";
import { HeadlessAuth } from "./headless-auth.ts";
import { HeadlessBackgroundFetch } from "./headless-background-fetch.ts";
import { HeadlessContacts } from "./headless-contacts.ts";
import { HeadlessCrashReports } from "./headless-crash-reports.ts";
import { HeadlessCredentials } from "./headless-credentials.ts";
import { dataStore, HeadlessData } from "./headless-data.ts";
import { HeadlessDevice } from "./headless-device.ts";
import { HeadlessDigitalGoods } from "./headless-digital-goods.ts";
import { HeadlessExtensionStorage } from "./headless-extension-storage.ts";
import {
  closeFileSystem,
  fileSystemStub,
  windowOwner,
} from "./headless-file-system.ts";
import { HeadlessGamepads } from "./headless-gamepad.ts";
import { HeadlessGeolocation } from "./headless-geolocation.ts";
import { HeadlessHaptics } from "./headless-haptics.ts";
import { HeadlessIdentity } from "./headless-identity.ts";
import { HeadlessLaunch } from "./headless-launch.ts";
import { HeadlessMediaSession } from "./headless-media-session.ts";
import { HeadlessNotifications } from "./headless-notifications.ts";
import { HeadlessPush } from "./headless-push.ts";
import { HeadlessSecureStorage } from "./headless-secure-storage.ts";
import { HeadlessSensors } from "./headless-sensors.ts";
import { HeadlessSpeech } from "./headless-speech.ts";
import { decodeEntries, decodeWrite, encodeEntries } from "./web/data-store.ts";

export type HeadlessBubble = { id: number; message: string; limit: number };
export type HeadlessFile = {
  name: string;
  type?: string;
  lastModified?: number;
  data: Uint8Array | string;
};
export type HeadlessPick = { id: number; accept: string; isMultiple: boolean };
export type HeadlessPicker = {
  id: number;
  type: string;
  value: string;
  min: string;
  max: string;
  step: string;
};
type Detail = Record<string, unknown>;
type Emit = (name: string, event: string, detail: unknown) => unknown;
type Box = { x: number; y: number; width: number; height: number };
type EditorState = {
  text: string;
  start: number;
  end: number;
  composition: Array<number> | null;
  number: number;
  undo: boolean;
  redo: boolean;
};
type SelectionView = Detail & {
  caret: { rect: Array<number>; color: string } | null;
};
type Upload = {
  controller: ReadableStreamDefaultController<Uint8Array>;
  abort: AbortController;
};

const NodeWebSocket = WebSocket;
export const nodeFetch = fetch;
const encoder = new TextEncoder();

function slice(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
}

async function send(
  url: string,
  init: RequestInit,
  jar: CookieJar | null,
): Promise<globalThis.Response> {
  const headers = new Headers(init.headers);
  const isCrossSite = headers.get("sec-fetch-site") === "cross-site";
  const sameSiteContext = isCrossSite ? "lax" : "strict";
  const cookie = jar?.getCookieStringSync(url, { sameSiteContext }) ?? "";
  if (cookie !== "") headers.set("cookie", cookie);
  const response = await nodeFetch(url, {
    ...init,
    headers,
    redirect: "manual",
  });
  if (jar != null)
    for (const line of response.headers.getSetCookie())
      jar.setCookieSync(line, url, { loose: true, ignoreError: true });
  return response;
}

const keepalive = binding as {
  keepaliveNext: (
    state: string,
    status: number,
    headers: string,
  ) => string | null;
};

async function carryOn(
  state: string,
  response: globalThis.Response,
  cookies: CookieJar,
  signal: AbortSignal,
): Promise<void> {
  await response.body?.cancel();
  const next = keepalive.keepaliveNext(
    state,
    response.status,
    JSON.stringify([...response.headers]),
  );
  if (next == null) return;
  const hop = JSON.parse(next) as {
    method: string;
    url: string;
    headers: Array<[string, string]>;
    body: string | null;
    hasCredentials: boolean;
    state: string;
  };
  const answer = await send(
    hop.url,
    {
      method: hop.method,
      headers: hop.headers,
      body: hop.body == null ? null : Buffer.from(hop.body, "base64"),
      signal,
    },
    hop.hasCredentials ? cookies : null,
  );
  await carryOn(hop.state, answer, cookies, signal);
}

export async function transfer(
  host: Host,
  id: number,
  url: string,
  init: RequestInit,
  signal: AbortSignal,
  jar: CookieJar | null,
  kept: {
    state: string;
    cookies: CookieJar;
    isAlive: () => boolean;
    answered: () => void;
  } | null = null,
): Promise<void> {
  try {
    const response = await send(url, { ...init, signal }, jar);
    if (kept?.isAlive() === false) {
      await carryOn(kept.state, response, kept.cookies, signal);
      return;
    }
    kept?.answered();
    host.responded?.(id, response.status, response.statusText, response.url, [
      ...response.headers.entries(),
    ]);
    const chunks = response.body ?? [];
    for await (const chunk of chunks) {
      host.received?.(id, slice(chunk));
    }
    host.completed?.(id, null);
  } catch (error) {
    if (!signal.aborted && kept?.isAlive() !== false)
      host.completed?.(
        id,
        error instanceof Error ? error.message : String(error),
      );
  }
}

export function cookieList(jar: CookieJar, url: string): string {
  return JSON.stringify(
    jar.getCookiesSync(url, { http: false }).map((cookie) => {
      const expires = cookie.expiryTime(
        cookie.creation instanceof Date ? cookie.creation : undefined,
      );
      return {
        domain: cookie.hostOnly === true ? null : cookie.domain,
        expires: expires != null && Number.isFinite(expires) ? expires : null,
        name: cookie.key,
        path: cookie.path,
        sameSite: ["strict", "lax", "none"].includes(cookie.sameSite ?? "")
          ? cookie.sameSite
          : undefined,
        secure: cookie.secure,
        value: cookie.value,
      };
    }),
  );
}

export class HeadlessWeb {
  private host: Host | null = null;
  private emitter: Emit | null = null;
  private readonly uploads = new Map<number, Upload>();
  private readonly sockets = new Map<number, WebSocket>();
  private readonly failedWrites = new Map<number, unknown>();
  private writes = 0;
  private readonly session: Map<string, Map<string, string>>;
  private readonly sharing: Array<(isDone: boolean) => void> = [];
  private readonly owner = windowOwner();
  private readonly fileSystem = fileSystemStub(this.owner);
  readonly device = new HeadlessDevice(
    (event, detail) => this.emit("sn.device", event, detail),
    () => {
      const [width = 390, height = 844] = this.host?.viewport?.() ?? [];
      return [width, height];
    },
  );
  readonly sensors = new HeadlessSensors((event, detail) =>
    this.emit("sn.sensors", event, detail),
  );
  readonly mediaSession = new HeadlessMediaSession((command) =>
    this.emit("sn.mediasession", "action", command),
  );
  readonly audioSession = new HeadlessAudioSession((state) =>
    this.emit("sn.audiosession", "state", { state }),
  );

  readonly secureStorage = new HeadlessSecureStorage();
  readonly haptics = new HeadlessHaptics();
  readonly appReview = new HeadlessAppReview();
  readonly appleSignIn = new HeadlessAppleSignIn();
  readonly auth = new HeadlessAuth();
  readonly digitalGoods = new HeadlessDigitalGoods();
  readonly extensionStorage = new HeadlessExtensionStorage();
  readonly crashReports = new HeadlessCrashReports();
  readonly launches = new HeadlessLaunch((event, detail) => {
    this.emit("sn.launch", event, detail);
  });

  readonly push = new HeadlessPush((event, detail) => {
    this.emit("sn.push", event, detail);
  });

  readonly notifications = new HeadlessNotifications((event, detail) => {
    this.emit("sn.notifications", event, detail);
  });

  readonly backgroundFetch = new HeadlessBackgroundFetch((event, detail) => {
    this.emit("sn.backgroundFetch", event, detail);
  });

  readonly geolocation = new HeadlessGeolocation((event, detail) =>
    this.emit("sn.geolocation", event, detail),
  );
  readonly contacts = new HeadlessContacts();
  readonly speech = new HeadlessSpeech((module, event, detail) =>
    this.emit(module, event, detail),
  );
  readonly credentials = new HeadlessCredentials();
  readonly identity = new HeadlessIdentity();
  readonly gamepads = new HeadlessGamepads((event, detail) =>
    this.emit("sn.gamepad", event, detail),
  );

  readonly data: HeadlessData;
  readonly cookies: CookieJar;
  readonly selections = new Map<
    number,
    { start: number; end: number; direction: string }
  >();

  readonly bubbles: Array<HeadlessBubble> = [];
  readonly downloads: Array<{ name: string; type: string; data: Uint8Array }> =
    [];
  readonly shares: Array<{
    id: number;
    title: string;
    text: string;
    url: string;
    files: Array<File>;
  }> = [];

  textSelection: Detail | null = null;
  editor: Detail | null = null;
  clipboard: Array<ClipboardEntry> | null = null;
  isPasteDenied = false;
  isOnline = true;
  bubble: HeadlessBubble | null = null;
  pick: HeadlessPick | null = null;
  picker: HeadlessPicker | null = null;
  suggestions: {
    id: number;
    options: Array<{ value: string; label: string }>;
  } | null = null;
  scale = 3;
  wasDiscarded = false;
  storeLatency = 0;
  system: Partial<Record<"android" | "ios", DeviceSystem>> = {};

  constructor(
    session = new Map<string, Map<string, string>>(),
    data = new HeadlessData(),
    cookies = new CookieJar(),
  ) {
    this.session = session;
    this.data = data;
    this.cookies = cookies;
  }

  private store(origin: string): Map<string, string> {
    const items = this.session.get(origin) ?? new Map<string, string>();
    this.session.set(origin, items);
    return items;
  }

  private async later<Value>(body: () => Value): Promise<Value> {
    let outcome: { value: Value } | { error: unknown };
    try {
      outcome = { value: body() };
    } catch (error) {
      outcome = { error };
    }
    return new Promise((resolve, reject) => {
      setTimeout(() => {
        if ("value" in outcome) resolve(outcome.value);
        else reject(outcome.error);
      }, this.storeLatency);
    });
  }

  private readStore(
    origin: string,
    data: ArrayBuffer,
    limit: number | null,
    isReverse: boolean,
  ): ArrayBuffer {
    const entries: Array<Entry> = [];
    const ranges = decodeEntries(new Uint8Array(data));
    for (const [index, [lower, upper]] of ranges.entries()) {
      if (index > 0) entries.push([new Uint8Array(0), new Uint8Array(0)]);
      const rows = dataStore(this.data).read(
        origin,
        lower,
        upper,
        limit ?? -1,
        isReverse,
      );
      for (const row of rows) entries.push(row);
    }
    return encodeEntries(entries).buffer;
  }

  private drive({
    key,
    text,
    marked,
  }: {
    key: string | null;
    text: string;
    marked: Array<string>;
  }): void {
    switch (key) {
      case "Backspace": {
        this.emit("sn.editor", "key", { key: "Backspace", shift: false });
        return;
      }
      case "Undo": {
        this.emit("sn.editor", "undo");
        return;
      }
      case "Redo": {
        this.emit("sn.editor", "redo");
        return;
      }
      default:
    }
    for (const step of marked)
      this.emit("sn.editor", "mark", {
        text: step,
        start: step.length,
        end: step.length,
      });
    const parts = marked.length > 0 ? [text] : [...text];
    for (const part of parts) this.emit("sn.editor", "insert", part);
  }

  private startUpload(
    id: number,
    method: string,
    url: string,
    headers: Array<Array<string>>,
    hasCredentials: boolean,
  ): void {
    const host = this.host;
    if (host == null) return;
    const abort = new AbortController();
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        this.uploads.set(id, { controller, abort });
      },
    });
    void transfer(
      host,
      id,
      url,
      {
        method,
        headers: headers as Array<[string, string]>,
        body,
        duplex: "half",
      } as RequestInit,
      abort.signal,
      hasCredentials ? this.cookies : null,
    );
  }

  private openSocket(id: number, url: string, protocols: Array<string>): void {
    const socket = new NodeWebSocket(url, protocols);
    socket.binaryType = "arraybuffer";
    this.sockets.set(id, socket);
    socket.addEventListener("open", () => {
      this.emit("sn.sockets", "opened", {
        id,
        protocol: socket.protocol,
        extensions: socket.extensions,
      });
    });
    socket.addEventListener("message", (event: MessageEvent<unknown>) => {
      this.emit(
        "sn.sockets",
        "received",
        typeof event.data === "string"
          ? { id, text: event.data, data: null }
          : { id, text: null, data: event.data as ArrayBuffer },
      );
    });
    socket.addEventListener("error", () => {
      this.emit("sn.sockets", "failed", { id });
    });
    socket.addEventListener("close", (event) => {
      this.sockets.delete(id);
      this.emit("sn.sockets", "closed", {
        id,
        code: event.code,
        reason: event.reason,
        wasClean: event.wasClean,
      });
    });
  }

  private sent(id: number, size: number): void {
    setTimeout(() => this.emit("sn.sockets", "sent", { id, size }), 0);
  }

  private written(id: number): void {
    const failure = this.failedWrites.get(id);
    if (failure !== undefined) throw failure;
  }

  stubs(): Record<string, HeadlessStub> {
    return {
      "sn.fs": this.fileSystem,
      "sn.system": {
        version: () =>
          this.system[this.host?.profile ?? "android"] ?? { model: "" },
        isOnline: () => this.isOnline,
        scale: () => this.scale,
        wasDiscarded: () => this.wasDiscarded,
      },
      "sn.storage": {
        session: (origin: string) => Object.fromEntries(this.store(origin)),
        setSession: (origin: string, key: string, value: string | null) => {
          const items = this.store(origin);
          if (value == null) items.delete(key);
          else items.set(key, value);
        },
        clearSession: (origin: string) => {
          this.store(origin).clear();
        },
        read: async (
          origin: string,
          data: ArrayBuffer,
          limit: number | null,
          isReverse: boolean,
        ) => this.later(() => this.readStore(origin, data, limit, isReverse)),
        readNow: (
          origin: string,
          data: ArrayBuffer,
          limit: number | null,
          isReverse: boolean,
        ) => this.readStore(origin, data, limit, isReverse),
        write: (origin: string, data: ArrayBuffer, isStrict: boolean) => {
          this.writes += 1;
          try {
            dataStore(this.data).write(
              origin,
              decodeWrite(new Uint8Array(data)),
              isStrict,
            );
          } catch (error) {
            this.failedWrites.set(this.writes, error);
          }
          return this.writes;
        },
        written: async (id: number) => this.later(() => this.written(id)),
        writtenNow: (id: number) => this.written(id),
        estimate: (origin: string) => dataStore(this.data).estimate(origin),
      },
      "sn.clipboard": {
        write: (items: Array<{ type: string; data: ArrayBuffer }>) => {
          this.clipboard = items.map(({ type, data }) => ({
            type,
            data: new Uint8Array(data),
          }));
        },
        read: async () =>
          new Promise((resolve) => {
            const entries = this.clipboard ?? [];
            setTimeout(() => {
              resolve(
                this.isPasteDenied
                  ? null
                  : entries.map(({ type, data }) => ({
                      type,
                      data: slice(data),
                    })),
              );
            }, 0);
          }),
      },
      "sn.sockets": {
        open: (id: number, url: string, protocols: Array<string>) => {
          this.openSocket(id, url, protocols);
        },
        sendText: (id: number, text: string) => {
          this.sockets.get(id)?.send(text);
          this.sent(id, encoder.encode(text).byteLength);
        },
        sendBytes: (id: number, data: ArrayBuffer) => {
          this.sockets.get(id)?.send(new Uint8Array(data));
          this.sent(id, data.byteLength);
        },
        close: (id: number, code: number | null, reason: string) => {
          const socket = this.sockets.get(id);
          setTimeout(() => {
            if (code == null) socket?.close();
            else socket?.close(code, reason);
          }, 0);
        },
      },
      "sn.uploads": {
        start: (
          id: number,
          method: string,
          url: string,
          headers: Array<Array<string>>,
          hasCredentials: boolean,
        ) => {
          this.startUpload(id, method, url, headers, hasCredentials);
        },
        write: (id: number, data: ArrayBuffer) => {
          this.uploads.get(id)?.controller.enqueue(new Uint8Array(data));
        },
        end: (id: number) => {
          this.uploads.get(id)?.controller.close();
          this.uploads.delete(id);
        },
      },
      "sn.files": {
        pick: (node: number, accept: string, isMultiple: boolean) => {
          this.pick = { id: node, accept, isMultiple };
        },
        complete: (files: Array<WebFile>) => {
          const { pick } = this;
          if (pick == null) return false;
          this.pick = null;
          this.emit("sn.files", "picked", { node: pick.id, files });
          return true;
        },
        save: (file: WebFile) => {
          void file.arrayBuffer().then((data) => {
            this.downloads.push({
              name: file.name,
              type: file.type,
              data: new Uint8Array(data),
            });
          });
        },
      },
      "sn.device": this.device.stubs(),
      "sn.sensors": this.sensors.stubs(),
      "sn.geolocation": this.geolocation.stubs(),
      "sn.permissions": {
        permissionState: async () => "prompt",
        requestPermission: async () => "prompt",
      },
      "sn.notifications": this.notifications.stubs(),
      "sn.push": this.push.stubs(),
      "sn.backgroundFetch": this.backgroundFetch.stubs(),
      "sn.mediasession": this.mediaSession.stubs(),
      "sn.audiosession": this.audioSession.stubs(),
      "sn.secureStorage": this.secureStorage.stubs(),
      "sn.haptics": this.haptics.stubs(),
      "sn.appReview": this.appReview.stubs(),
      "sn.appleSignIn": this.appleSignIn.stubs(),
      "sn.auth": this.auth.stubs(),
      "sn.digitalGoods": this.digitalGoods.stubs(),
      "sn.extensionStorage": this.extensionStorage.stubs(),
      "sn.crashReports": this.crashReports.stubs(),
      "sn.launch": this.launches.stubs(),
      "sn.contacts": this.contacts.stubs(),
      "sn.speech": this.speech.speechStubs(),
      "sn.recognition": this.speech.recognitionStubs(),
      "sn.credentials": this.credentials.stubs(),
      "sn.identity": this.identity.stubs(),
      "sn.gamepad": this.gamepads.stubs(),
      "sn.share": {
        share: async (
          title: string,
          text: string,
          url: string,
          files: Array<File>,
        ) =>
          new Promise((resolve) => {
            this.shares.push({
              id: this.shares.length + this.sharing.length + 1,
              title,
              text,
              url,
              files,
            });
            this.sharing.push(resolve);
          }),
        dismiss: () => {
          this.finishShare(false);
        },
      },
      "sn.forms": {
        select: (
          node: number,
          start: number,
          end: number,
          direction: string,
        ) => {
          this.selections.set(node, { start, end, direction });
        },
        showBubble: (
          node: number,
          message: string,
          _box: Box,
          limit: number,
        ) => {
          this.bubble = { id: node, message, limit };
          this.bubbles.push(this.bubble);
        },
        hideBubble: () => {
          this.bubble = null;
        },
        showSuggestions: (
          node: number,
          options: Array<{ value: string; label: string }>,
        ) => {
          this.suggestions = { id: node, options };
        },
        hideSuggestions: () => {
          this.suggestions = null;
        },
        openPicker: (
          node: number,
          { type, value, min, max, step }: Omit<HeadlessPicker, "id">,
        ) => {
          this.picker = { id: node, type, value, min, max, step };
        },
        completePicker: (value: string | null) => {
          if (this.picker == null) return false;
          this.choosePicked(value);
          return true;
        },
      },
      "sn.editor": {
        focus: (traits: Detail, state: EditorState | null) => {
          this.editor = { ...traits, ...state };
        },
        update: (state: EditorState) => {
          this.editor = { ...this.editor, ...state };
        },
        answer: (state: EditorState | null) => {
          if (this.editor != null) this.editor = { ...this.editor, ...state };
        },
        blur: () => {
          this.editor = null;
        },
        drive: (input: {
          key: string | null;
          text: string;
          marked: Array<string>;
        }) => {
          this.drive(input);
        },
        showSelection: (view: SelectionView | null) => {
          if (view == null) {
            this.textSelection = null;
            return;
          }
          const { caret, ...rest } = view;
          this.textSelection =
            caret == null
              ? rest
              : { ...rest, caret: [...caret.rect, caret.color] };
        },
      },
    };
  }

  close(): void {
    closeFileSystem(this.owner);
  }

  serve(host: Host): void {
    const stubs = this.stubs();
    const emitters = new Map<
      string,
      (event: string, detail: unknown) => unknown
    >();
    host.natives = {
      bind: (name, _descriptor, emit) => {
        emitters.set(name, emit);
        return false;
      },
      call: (name, member, args) => {
        const body = stubs[name]?.[member] as
          | ((...args: Array<unknown>) => unknown)
          | undefined;
        return body?.(...args);
      },
      get: () => {},
      set: () => {},
      observe: () => {},
      construct: (name) => {
        throw new DOMException(`${name} has no classes`, "NotSupportedError");
      },
    };
    connection.host = host;
    this.connect(host, (name, event, detail) =>
      emitters.get(name)?.(event, detail),
    );
  }

  connect(host: Host, emit: Emit): void {
    this.host = host;
    this.emitter = emit;
  }

  emit(name: string, event: string, detail?: unknown): unknown {
    return this.emitter?.(name, event, detail) ?? null;
  }

  setScale(scale: number): void {
    this.scale = scale;
    this.emit("sn.system", "scaled", scale);
  }

  selectRange(id: number, anchor: number, focus: number): void {
    this.selections.set(id, {
      start: Math.min(anchor, focus),
      end: Math.max(anchor, focus),
      direction: directionOf(anchor, focus),
    });
    this.emit("sn.forms", "selected", { node: id, anchor, focus });
  }

  choose(files: Array<HeadlessFile>): void {
    const { pick } = this;
    if (pick == null) throw new Error("no file picker is open");
    this.pick = null;
    this.emit("sn.files", "picked", {
      node: pick.id,
      files: files.map(
        (file) =>
          new File(
            [
              typeof file.data === "string"
                ? encoder.encode(file.data)
                : (file.data as Uint8Array<ArrayBuffer>),
            ],
            file.name,
            { type: file.type ?? "", lastModified: file.lastModified ?? 0 },
          ),
      ),
    });
  }

  suggest(value: string): void {
    const suggestions = this.suggestions;
    if (suggestions == null) throw new Error("no suggestions are shown");
    this.emit("sn.forms", "suggested", { node: suggestions.id, value });
  }

  choosePicked(value: string | null): void {
    const { picker } = this;
    if (picker == null) throw new Error("no picker is open");
    this.picker = null;
    this.emit("sn.forms", "chosen", { node: picker.id, value });
  }

  cancelPick(): void {
    const { pick } = this;
    if (pick == null) throw new Error("no file picker is open");
    this.pick = null;
    this.emit("sn.files", "picked", { node: pick.id, files: null });
  }

  finishShare(isDone: boolean): void {
    this.shares.shift();
    this.sharing.shift()?.(isDone);
  }

  cancel(id: number): void {
    this.uploads.get(id)?.abort.abort();
    this.uploads.delete(id);
  }
}
