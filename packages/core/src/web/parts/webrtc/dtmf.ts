import {
  dispatch,
  DOMException,
  Event,
  EventTarget,
  missingArguments,
  trust,
  withEventHandlers,
} from "#web/events";
import { idl } from "#web/idl";
import { dictionary } from "./convert.ts";

const TOKEN = Symbol("dtmf");
const TONES = /^[\d#*,A-D]*$/i;

export type DtmfControl = {
  canInsert: () => boolean;
  insert: (tone: string, duration: number, gap: number) => boolean;
};

type DtmfSlot = {
  control: DtmfControl;
  buffer: string;
  duration: number;
  gap: number;
  isScheduled: boolean;
};

const dtmfSlots = new WeakMap<object, DtmfSlot>();
const toneSlots = new WeakMap<object, string>();

function slotOf(self: object): DtmfSlot {
  const found = dtmfSlots.get(self);
  if (found == null) throw new TypeError("Illegal invocation");
  return found;
}

function unsignedLong(value: unknown, fallback: number): number {
  if (value === undefined) return fallback;
  const number = Number(value);
  return Number.isFinite(number) ? Math.trunc(number) >>> 0 : 0;
}

export class RTCDTMFToneChangeEvent extends Event {
  constructor(type: unknown, init?: unknown) {
    if (arguments.length === 0)
      throw missingArguments("RTCDTMFToneChangeEvent", 1, 0);
    const dict = dictionary(
      init,
      "RTCDTMFToneChangeEventInit",
      "Failed to construct 'RTCDTMFToneChangeEvent': ",
    );
    String(type);
    super("tonechange", dict);
    toneSlots.set(this, dict.tone === undefined ? "" : String(dict.tone));
  }

  get tone(): string {
    const found = toneSlots.get(this);
    if (found == null) throw new TypeError("Illegal invocation");
    return found;
  }
}
idl(RTCDTMFToneChangeEvent);

function toneChange(sender: RTCDTMFSender, tone: string): void {
  const event = new RTCDTMFToneChangeEvent("tonechange", { tone });
  trust(event);
  dispatch(sender, event);
}

function playout(sender: RTCDTMFSender): void {
  const slot = slotOf(sender);
  slot.isScheduled = false;
  if (slot.buffer === "") {
    toneChange(sender, "");
    return;
  }
  const tone = slot.buffer.charAt(0);
  slot.buffer = slot.buffer.slice(1);
  if (!slot.control.insert(tone, slot.duration, slot.gap)) return;
  slot.isScheduled = true;
  toneChange(sender, tone);
}

export class RTCDTMFSender extends EventTarget {
  constructor(token?: symbol, control?: DtmfControl) {
    if (token !== TOKEN || control == null)
      throw new TypeError(
        "Failed to construct 'RTCDTMFSender': Illegal constructor",
      );
    super();
    dtmfSlots.set(this, {
      control,
      buffer: "",
      duration: 100,
      gap: 70,
      isScheduled: false,
    });
  }

  get canInsertDTMF(): boolean {
    return slotOf(this).control.canInsert();
  }

  get toneBuffer(): string {
    return slotOf(this).buffer;
  }

  insertDTMF(tones: unknown, duration?: unknown, gap?: unknown): void {
    if (arguments.length === 0)
      throw missingArguments("RTCDTMFSender", 1, 0, "insertDTMF");
    const slot = slotOf(this);
    const text = String(tones);
    const prefix = "Failed to execute 'insertDTMF' on 'RTCDTMFSender': ";
    if (!slot.control.canInsert())
      throw new DOMException(
        `${prefix}The 'canInsertDTMF' attribute is false: this sender cannot send DTMF.`,
        "InvalidStateError",
      );
    if (!TONES.test(text))
      throw new DOMException(
        `${prefix}Illegal characters in InsertDTMF tone argument`,
        "InvalidCharacterError",
      );
    slot.duration = Math.min(Math.max(unsignedLong(duration, 100), 40), 6000);
    slot.gap = Math.min(Math.max(unsignedLong(gap, 70), 30), 6000);
    slot.buffer = text.toUpperCase();
    if (slot.buffer === "" || slot.isScheduled) return;
    slot.isScheduled = true;
    setTimeout(() => playout(this), 0);
  }
}
withEventHandlers(RTCDTMFSender, ["tonechange"]);
idl(RTCDTMFSender);

export function createDtmf(control: DtmfControl): RTCDTMFSender {
  return new RTCDTMFSender(TOKEN, control);
}

export function tonePlayed(sender: RTCDTMFSender, tone: string): void {
  if (tone !== "") return;
  const slot = slotOf(sender);
  setTimeout(playout, slot.gap, sender);
}
