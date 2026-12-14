import type {
  AudioSessionState,
  AudioSessionType,
} from "./audio-session.native.ts";
import Native from "./audio-session.native.ts";
import { Event, EventTarget, withEventHandlers } from "./events.ts";
import { idl, illegal, slotted } from "./idl.ts";

type Media = Pick<
  HTMLMediaElement,
  "paused" | "muted" | "volume" | "isConnected" | "play" | "pause"
>;

type Slot = {
  type: AudioSessionType;
  appliedType: AudioSessionType;
  isTypeBeingApplied: boolean;
  state: AudioSessionState;
  audible: Set<Media>;
  interrupted: Set<Media>;
  isActivating: boolean;
};

const TYPES = new Set<string>([
  "auto",
  "playback",
  "transient",
  "transient-solo",
  "ambient",
  "play-and-record",
]);
const INTERNAL = Symbol("audio session");
const sessions = slotted<Slot>();
const installed: { session: AudioSession | null } = { session: null };

function isAudible(media: Media): boolean {
  return media.isConnected && !media.paused && !media.muted && media.volume > 0;
}

function notify(session: AudioSession, state: AudioSessionState): void {
  const slot = sessions.slot(session);
  const isChanged = slot.state !== state;
  slot.state = state;
  if (state === "inactive") slot.interrupted.clear();
  else if (state === "interrupted")
    for (const media of slot.audible) {
      slot.interrupted.add(media);
      media.pause();
    }
  else
    for (const media of slot.interrupted) {
      slot.interrupted.delete(media);
      void media.play().catch(() => {});
    }
  if (isChanged) session.dispatchEvent(new Event("statechange"));
}

function activate(slot: Slot): void {
  const isWantsActive = slot.audible.size > 0 || slot.interrupted.size > 0;
  if (isWantsActive === slot.isActivating) return;
  slot.isActivating = isWantsActive;
  if (Native.supported) Native.setActive(isWantsActive);
}

export class AudioSession extends EventTarget {
  declare onstatechange: ((event: Event) => void) | null;

  constructor(token?: symbol) {
    super();
    if (token !== INTERNAL) throw illegal();
    sessions.slots.set(this, {
      type: "auto",
      appliedType: "auto",
      isTypeBeingApplied: false,
      state: "inactive",
      audible: new Set(),
      interrupted: new Set(),
      isActivating: false,
    });
  }

  get type(): AudioSessionType {
    return sessions.slot(this).type;
  }

  set type(value: AudioSessionType) {
    const slot = sessions.slot(this);
    const type = value;
    if (!TYPES.has(type) || type === slot.type) return;
    slot.type = type;
    if (slot.isTypeBeingApplied) return;
    slot.isTypeBeingApplied = true;
    setTimeout(() => {
      slot.isTypeBeingApplied = false;
      if (slot.type === slot.appliedType) return;
      slot.appliedType = slot.type;
      if (Native.supported) Native.setType(slot.type);
    }, 0);
  }

  get state(): AudioSessionState {
    return sessions.slot(this).state;
  }
}

withEventHandlers(AudioSession, ["statechange"]);
idl(AudioSession);

export function audioSessionMediaChanged(media: object): void {
  const current = installed.session;
  if (current == null || !("paused" in media) || !("volume" in media)) return;
  const slot = sessions.slot(current);
  const element = media as Media;
  if (isAudible(element)) slot.audible.add(element);
  else {
    slot.audible.delete(element);
    if (slot.state !== "interrupted") slot.interrupted.delete(element);
  }
  activate(slot);
}

export function installAudioSession(): Record<string, unknown> {
  const session = new AudioSession(INTERNAL);
  installed.session = session;
  if (Native.supported)
    Native.on("state", ({ state }) => {
      notify(session, state);
    });
  return {
    get audioSession() {
      return session;
    },
  };
}

export const audioSessionInterfaces = { AudioSession };
