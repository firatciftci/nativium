import type { LaunchFile, LaunchRecord } from "#web/launch.native";
import { launchedFileHandle } from "#web/file-system";
import Native from "#web/launch.native";
import { post } from "#web/load";
import { whenActivated } from "#web/prerender";
import { missingArguments, report } from "./events.ts";
import { File, FormData } from "./form-data.ts";
import { idl, slotted } from "./idl.ts";

type ShareTarget = {
  action: string;
  method: "GET" | "POST";
  enctype: string;
  params: { title?: string; text?: string; url?: string };
  files: Array<{ name: string; accept: Array<string> }>;
};

type Params = { targetURL: string | null; files: ReadonlyArray<unknown> };
type Consumer = (params: LaunchParams) => unknown;

const TOKEN = Symbol("launch");
const params = slotted<Params>();
const queues = slotted<{ consumer: Consumer | null }>();
const pending: Array<LaunchParams> = [];
const state: {
  queue: LaunchQueue | null;
  off: (() => void) | null;
  taken: Promise<Array<LaunchRecord>>;
} = { queue: null, off: null, taken: Promise.resolve([]) };

export class LaunchParams {
  constructor(token?: symbol, values?: Params) {
    if (token !== TOKEN || values == null)
      throw new TypeError(
        "Failed to construct 'LaunchParams': Illegal constructor",
      );
    params.slots.set(this, values);
  }

  get targetURL(): string | null {
    return params.slot(this).targetURL;
  }

  get files(): ReadonlyArray<unknown> {
    return params.slot(this).files;
  }
}

function deliver(consumer: Consumer, launched: LaunchParams): void {
  try {
    consumer(launched);
  } catch (error) {
    report(error);
  }
}

export class LaunchQueue {
  constructor(token?: symbol) {
    if (token !== TOKEN)
      throw new TypeError(
        "Failed to construct 'LaunchQueue': Illegal constructor",
      );
    queues.slots.set(this, { consumer: null });
  }

  setConsumer(this: LaunchQueue, ...args: Array<unknown>): void {
    if (args.length === 0)
      throw missingArguments("LaunchQueue", 1, 0, "setConsumer");
    const [consumer] = args;
    if (typeof consumer !== "function")
      throw new TypeError(
        "Failed to execute 'setConsumer' on 'LaunchQueue': parameter 1 is not of type 'Function'.",
      );
    const queue = queues.slot(this);
    queue.consumer = consumer as Consumer;
    for (const launched of pending.splice(0)) deliver(queue.consumer, launched);
  }
}

idl(LaunchParams);
idl(LaunchQueue);
Object.defineProperty(
  Reflect.get(LaunchQueue.prototype, "setConsumer"),
  "length",
  { value: 1 },
);

function launchQueue(): LaunchQueue {
  state.queue ??= new LaunchQueue(TOKEN);
  return state.queue;
}

function enqueue(launched: LaunchParams): void {
  const consumer = queues.slot(launchQueue()).consumer;
  if (consumer == null) pending.push(launched);
  else deliver(consumer, launched);
}

function isAccepted(accept: string, file: LaunchFile): boolean {
  const type = file.type.toLowerCase();
  if (accept.startsWith(".")) return file.name.toLowerCase().endsWith(accept);
  if (accept === "*/*") return true;
  if (accept.endsWith("/*")) return type.startsWith(accept.slice(0, -1));
  return accept === type;
}

async function fileOf(file: LaunchFile): Promise<File> {
  const read = await launchedFileHandle(file.path).getFile();
  return new File([await read.arrayBuffer()], file.name, { type: file.type });
}

function fieldFor(target: ShareTarget, file: LaunchFile): string | null {
  const entry = target.files.find((candidate) =>
    candidate.accept.some((accept) => isAccepted(accept, file)),
  );
  return entry?.name ?? null;
}

function sharedText(
  record: LaunchRecord,
  target: ShareTarget,
): Array<[string, File]> {
  const field = fieldFor(target, { path: "", name: "", type: "text/plain" });
  if (field == null) return [];
  return [
    [field, new File([record.text], "shared.txt", { type: "text/plain" })],
  ];
}

async function shareBody(
  record: LaunchRecord,
  target: ShareTarget,
): Promise<FormData | URLSearchParams> {
  const fields: Array<[string, string | File]> = [];
  const { title, text } = target.params;
  if (title != null && record.title !== "") fields.push([title, record.title]);
  if (text != null && record.text !== "") fields.push([text, record.text]);
  if (target.enctype !== "multipart/form-data")
    return new URLSearchParams(fields as Array<[string, string]>);
  if (text == null && record.text !== "")
    fields.push(...sharedText(record, target));
  let fallback = text != null && record.text === "" ? text : null;
  for (const file of record.files) {
    const field = fieldFor(target, file);
    if (field != null) fields.push([field, await fileOf(file)]);
    else if (fallback != null && file.type === "text/plain") {
      const contents = await fileOf(file);
      fields.push([fallback, await contents.text()]);
      fallback = null;
    }
  }
  const data = new FormData();
  for (const [name, value] of fields) data.append(name, value);
  return data;
}

async function postShare(
  record: LaunchRecord,
  target: ShareTarget,
): Promise<void> {
  const sent = await post(
    new URL(target.action, location.href),
    (await shareBody(record, target)) as BodyInit,
    null,
  );
  if (sent != null && sent.url.href !== location.href)
    location.replace(sent.url.href);
}

async function launched(
  record: LaunchRecord,
  isFocused = false,
): Promise<void> {
  try {
    const target = record.isShare
      ? (JSON.parse(record.target) as ShareTarget)
      : null;
    if (target?.method === "POST") {
      await postShare(record, target);
      return;
    }
    if (target == null || isFocused)
      enqueue(
        new LaunchParams(TOKEN, {
          targetURL: record.url,
          files: Object.freeze(
            record.files.map((file) => launchedFileHandle(file.path)),
          ),
        }),
      );
  } catch (error) {
    report(error);
  }
}

export async function didLaunchAt(href: string): Promise<boolean> {
  const records = await state.taken;
  const record = records.at(-1);
  const url = record?.isLink === true ? URL.parse(record.url) : null;
  if (url == null) return false;
  url.username = "";
  url.password = "";
  return url.href === href;
}

export function installLaunch(): Record<string, unknown> {
  state.queue = null;
  state.off?.();
  state.off = null;
  state.taken = Promise.resolve([]);
  pending.length = 0;
  Object.defineProperty(globalThis, "launchQueue", {
    get: launchQueue,
    enumerable: true,
    configurable: true,
  });
  if ((top as unknown) === globalThis && Native.supported)
    whenActivated(() => {
      state.off = Native.on("focused", (record) => {
        void launched(record, true);
      });
      state.taken = Native.take();
      void state.taken
        .then(async (records) => {
          for (const record of records) await launched(record);
        })
        .catch(report);
    });
  return { LaunchParams, LaunchQueue };
}
