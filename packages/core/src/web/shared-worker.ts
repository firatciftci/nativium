import type { MessagePort } from "./messaging.ts";
import {
  dispatch,
  ErrorEvent,
  Event,
  EventTarget,
  trust,
  withEventHandlers,
} from "./events.ts";
import { idl, slotted } from "./idl.ts";
import {
  connectShared,
  MessageChannel,
  SHARED_WORKER,
  whenSharedCloses,
  Worker,
  workerScriptURL,
} from "./messaging.ts";

type Instance = {
  worker: Worker;
  type: string;
  objects: Set<WeakRef<SharedWorker>>;
};

const PREFIX = "Failed to construct 'SharedWorker': ";
const instances = new Map<string, Instance>();
const ports = slotted<MessagePort>();

function fail(target: SharedWorker, event: Event): void {
  trust(event);
  dispatch(target, event);
}

function copy(event: Event): Event {
  if (event instanceof ErrorEvent)
    return new ErrorEvent("error", {
      cancelable: true,
      message: event.message,
      filename: event.filename,
      lineno: event.lineno,
      colno: event.colno,
    });
  return new Event("error", { cancelable: true });
}

function start(
  key: string,
  href: string,
  name: string,
  type: string,
): Instance {
  const worker = new Worker(href, { name, type, [SHARED_WORKER]: href });
  const instance: Instance = { worker, type, objects: new Set() };
  worker.addEventListener("error", (event) => {
    event.preventDefault();
    for (const reference of instance.objects) {
      const target = reference.deref();
      if (target == null) instance.objects.delete(reference);
      else fail(target, copy(event));
    }
  });
  whenSharedCloses(worker, () => {
    if (instances.get(key) === instance) instances.delete(key);
  });
  instances.set(key, instance);
  return instance;
}

export class SharedWorker extends EventTarget {
  declare onerror: ((event: Event) => void) | null;

  constructor(url: unknown, options?: unknown) {
    super();
    if (arguments.length === 0)
      throw new TypeError(`${PREFIX}1 argument required, but only 0 present.`);
    const init =
      typeof options === "object" && options != null
        ? (options as { name?: unknown; type?: unknown })
        : { name: options };
    const name = init.name === undefined ? "" : String(init.name);
    const type = init.type === undefined ? "classic" : String(init.type);
    if (type !== "classic" && type !== "module")
      throw new TypeError(
        `${PREFIX}Failed to read the 'type' property from 'WorkerOptions': The provided value '${type}' is not a valid enum value of type WorkerType.`,
      );
    const href = workerScriptURL(url, "SharedWorker", PREFIX);
    const key = `${href}\n${name}`;
    const channel = new MessageChannel();
    ports.slots.set(this, channel.port1);
    const found = instances.get(key);
    if (found != null && found.type !== type) {
      setTimeout(() => {
        fail(this, new Event("error", { cancelable: true }));
      }, 0);
      return;
    }
    const instance = found ?? start(key, href, name, type);
    instance.objects.add(new WeakRef(this));
    connectShared(instance.worker, channel.port2);
  }

  get port(): MessagePort {
    return ports.slot(this);
  }
}

withEventHandlers(SharedWorker, ["error"]);
idl(SharedWorker);
