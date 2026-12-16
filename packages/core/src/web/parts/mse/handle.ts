import type {
  SourceFormat,
  SourceLink,
  SourceSink,
  SourceState,
} from "#web/media-source-link";
import { registerHostType } from "#web/host-types";
import { idl } from "#web/idl";
import {
  CLOSED_STATE,
  linkHandle,
  linkOf,
  stateOf,
} from "#web/media-source-link";

type Slot = {
  source: object | null;
  port: MessagePort | null;
  isDetached: boolean;
};

type Notice =
  | ["format", number, number, number, SourceFormat]
  | ["frames", number, number, ArrayBuffer]
  | ["remove", number, number, ArrayBuffer]
  | ["durationChanged", number, SourceState, number]
  | ["initialized", number, SourceState, number]
  | ["changed", number, SourceState]
  | ["failed", number, SourceState, number, string];

const TOKEN = Symbol("MediaSourceHandle");
const handles = new WeakMap<object, Slot>();
const owned = new WeakMap<object, MediaSourceHandle>();

export class MediaSourceHandle {
  constructor(token?: symbol, source: object | null = null) {
    if (token !== TOKEN)
      throw new TypeError(
        "Failed to construct 'MediaSourceHandle': Illegal constructor",
      );
    handles.set(this, { source, port: null, isDetached: false });
  }
}

idl(MediaSourceHandle);

function serve(source: object, port: MessagePort): void {
  const link = linkOf(source);
  if (link == null) return;
  const attachment = { id: 0 };
  const send = (notice: Notice, transfer: Array<ArrayBuffer> = []): void => {
    port.postMessage(notice, transfer);
  };
  const sink: SourceSink = {
    output: () => ({
      format: (track, format, described) => {
        send(["format", attachment.id, track, format, described]);
      },
      frames: (track, packed) => {
        send(["frames", attachment.id, track, packed], [packed]);
      },
      remove: (track, ids) => {
        send(["remove", attachment.id, track, ids], [ids]);
      },
    }),
    durationChanged: (duration) => {
      send(["durationChanged", attachment.id, stateOf(link), duration]);
    },
    initialized: (duration) => {
      send(["initialized", attachment.id, stateOf(link), duration]);
    },
    changed: () => {
      send(["changed", attachment.id, stateOf(link)]);
    },
    failed: (code, message) => {
      send(["failed", attachment.id, stateOf(link), code, message]);
    },
  };
  port.addEventListener("message", (event) => {
    const [kind, id] = event.data as [string, number];
    if (kind === "attach") {
      attachment.id = id;
      link.attach(sink);
    } else if (kind === "detach" && attachment.id === id) {
      attachment.id = 0;
      link.detach();
    }
  });
  port.start();
}

function remote(port: MessagePort): SourceLink {
  const current: { sink: SourceSink | null; id: number; state: SourceState } = {
    sink: null,
    id: 0,
    state: CLOSED_STATE,
  };
  const attachments = { next: 0 };
  const apply = (notice: Notice): void => {
    const { sink } = current;
    if (sink == null || notice[1] !== current.id) return;
    switch (notice[0]) {
      case "format": {
        sink.output()?.format(notice[2], notice[3], notice[4]);
        break;
      }
      case "frames": {
        sink.output()?.frames(notice[2], notice[3]);
        break;
      }
      case "remove": {
        sink.output()?.remove(notice[2], notice[3]);
        break;
      }
      case "durationChanged": {
        current.state = notice[2];
        sink.durationChanged(notice[3]);
        break;
      }
      case "initialized": {
        current.state = notice[2];
        sink.initialized(notice[3]);
        break;
      }
      case "changed": {
        current.state = notice[2];
        sink.changed();
        break;
      }
      case "failed": {
        current.state = notice[2];
        sink.failed(notice[3], notice[4]);
        break;
      }
      // No default
    }
  };
  const pending: Array<Notice> = [];
  const drain = (): void => {
    const notice = pending.shift();
    if (notice != null) apply(notice);
    if (pending.length > 0) setTimeout(drain, 0);
  };
  port.addEventListener("message", (event) => {
    pending.push(event.data as Notice);
    if (pending.length === 1) setTimeout(drain, 0);
  });
  port.start();
  return {
    attach: (sink) => {
      if (current.sink != null) return false;
      attachments.next += 1;
      current.sink = sink;
      current.id = attachments.next;
      port.postMessage(["attach", current.id]);
      return true;
    },
    detach: () => {
      port.postMessage(["detach", current.id]);
      current.sink = null;
      current.id = 0;
      current.state = CLOSED_STATE;
    },
    duration: () => current.state.duration,
    buffered: () => current.state.buffered,
    seekable: () => current.state.seekable,
    isEnded: () => current.state.isEnded,
    tracks: () => current.state.tracks,
    videoSizes: () => current.state.sizes,
  };
}

export function sourceHandle(source: object): MediaSourceHandle {
  let handle = owned.get(source);
  if (handle == null) {
    handle = new MediaSourceHandle(TOKEN, source);
    owned.set(source, handle);
  }
  return handle;
}

function slotOf(value: object): Slot {
  const slot = handles.get(value);
  if (slot == null) throw new TypeError("Illegal invocation");
  return slot;
}

registerHostType({
  name: "MediaSourceHandle",
  matches: (value) => handles.has(value),
  untransferred:
    "A MediaSourceHandle could not be cloned because it was not transferred.",
  detached: (index) =>
    `MediaSourceHandle at index ${index} is detached and cannot be transferred.`,
  isDetached: (value) => slotOf(value).isDetached,
  ports: (value) => {
    const slot = slotOf(value);
    if (slot.port == null) {
      const Channel: typeof MessageChannel = Reflect.get(
        globalThis,
        "MessageChannel",
      );
      const channel = new Channel();
      if (slot.source != null) serve(slot.source, channel.port1);
      slot.port = channel.port2;
    }
    return [slot.port];
  },
  transfer: (value) => {
    const slot = slotOf(value);
    slot.isDetached = true;
    slot.source = null;
    return [];
  },
  create: (_values, [port]) => {
    const handle = new MediaSourceHandle(TOKEN);
    if (port != null) linkHandle(handle, remote(port as MessagePort));
    return handle;
  },
});
