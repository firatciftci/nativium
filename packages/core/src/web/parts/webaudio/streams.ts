import type { MediaStreamTrack } from "#web/parts/mediastream";
import { missingArguments } from "#web/events";
import { idl, illegal } from "#web/idl";
import { mediaTaps } from "#web/media-tap";
import { hostTrack, MediaStream, trackFromHost } from "#web/parts/mediastream";
import {
  constructing,
  invalidState,
  notSupported,
  required,
} from "./convert.ts";
import { audioHost } from "./host.ts";
import { AudioNode, nodeId, optionsFor } from "./node.ts";
import { contextSlot, TOKEN } from "./slots.ts";

const sources = new WeakMap<object, MediaStream>();
const destinations = new WeakMap<object, MediaStream>();

function onlineContext(
  context: unknown,
  owner: string,
  count: number,
  needed: number,
): object {
  if (count < needed) throw missingArguments(owner, needed, count);
  const slot = contextSlot(context);
  if (slot == null || slot.isOffline)
    throw new TypeError(
      `${constructing(owner)}parameter 1 is not of type 'AudioContext'.`,
    );
  return context as object;
}

function firstAudioTrack(stream: MediaStream): MediaStreamTrack | undefined {
  return stream
    .getAudioTracks()
    .toSorted((a, b) => (a.id < b.id ? -1 : Number(a.id > b.id)))[0];
}

export class MediaStreamAudioSourceNode extends AudioNode {
  constructor(context: unknown, options?: unknown) {
    const owner = "MediaStreamAudioSourceNode";
    const found = onlineContext(context, owner, arguments.length, 2);
    const where = constructing(owner);
    const given = optionsFor(options, owner, "MediaStreamAudioSourceOptions");
    const stream = required(
      given,
      "mediaStream",
      where,
      "MediaStreamAudioSourceOptions",
    );
    if (!(stream instanceof MediaStream))
      throw new TypeError(
        `${where}Failed to read the 'mediaStream' property from 'MediaStreamAudioSourceOptions': Failed to convert value to 'MediaStream'.`,
      );
    const track = firstAudioTrack(stream);
    if (track == null)
      throw invalidState(`${where}MediaStream has no audio track`);
    super(TOKEN, {
      context: found,
      name: owner,
      kind: "streamSource",
      native: { track: hostTrack(track) },
      inputs: 0,
      outputs: 1,
      channelCount: 2,
      channelCountMode: "max",
      channelInterpretation: "speakers",
      options: given,
    });
    sources.set(this, stream);
    contextSlot(found)?.keep.add(this);
  }

  get mediaStream(): MediaStream {
    const found = sources.get(this);
    if (found == null) throw illegal();
    return found;
  }
}
idl(MediaStreamAudioSourceNode);

export class MediaStreamAudioDestinationNode extends AudioNode {
  constructor(context: unknown, options?: unknown) {
    const owner = "MediaStreamAudioDestinationNode";
    const found = onlineContext(context, owner, arguments.length, 1);
    const given = optionsFor(options, owner, "AudioNodeOptions");
    super(TOKEN, {
      context: found,
      name: owner,
      kind: "streamDestination",
      native: {},
      inputs: 1,
      outputs: 0,
      channelCount: 2,
      channelCountMode: "explicit",
      channelInterpretation: "speakers",
      options: given,
      check: (attribute, value, where) => {
        if (attribute === "count" && typeof value === "number" && value === 0)
          throw notSupported(
            `${where}The channel count provided (0) is outside the range [1, 32].`,
          );
      },
    });
    const deviceId = `WebAudio-${crypto.randomUUID()}`;
    const track = trackFromHost(audioHost().call(nodeId(this), "track", []), {
      label: "MediaStreamAudioDestinationNode",
      settings: () => ({ deviceId, latency: 0.01, sampleSize: 16 }),
      capabilities: () => ({
        autoGainControl: [false],
        deviceId,
        echoCancellation: [false],
        noiseSuppression: [false],
        sampleSize: { max: 16, min: 16 },
        voiceIsolation: [false],
      }),
    });
    destinations.set(this, new MediaStream([track]));
    contextSlot(found)?.keep.add(this);
  }

  get stream(): MediaStream {
    const found = destinations.get(this);
    if (found == null) throw illegal();
    return found;
  }
}
idl(MediaStreamAudioDestinationNode);

const elements = new WeakMap<object, object>();
const connected = new WeakSet<object>();

export function checkElement(element: unknown, where: string): void {
  if (connected.has(element as object))
    throw invalidState(
      `${where}HTMLMediaElement already connected previously to a different MediaElementSourceNode.`,
    );
}

function elementTrack(element: unknown, where: string): number {
  checkElement(element, where);
  connected.add(element as object);
  return mediaTaps.tap(element);
}

export class MediaElementAudioSourceNode extends AudioNode {
  constructor(context: unknown, options?: unknown) {
    const owner = "MediaElementAudioSourceNode";
    const found = onlineContext(context, owner, arguments.length, 2);
    const where = constructing(owner);
    const given = optionsFor(options, owner, "MediaElementAudioSourceOptions");
    const element = required(
      given,
      "mediaElement",
      where,
      "MediaElementAudioSourceOptions",
    );
    if (!mediaTaps.isMedia(element))
      throw new TypeError(
        `${where}Failed to read the 'mediaElement' property from 'MediaElementAudioSourceOptions': Failed to convert value to 'HTMLMediaElement'.`,
      );
    super(TOKEN, {
      context: found,
      name: owner,
      kind: "streamSource",
      native: { track: elementTrack(element, where) },
      inputs: 0,
      outputs: 1,
      channelCount: 2,
      channelCountMode: "max",
      channelInterpretation: "speakers",
      options: given,
    });
    elements.set(this, element as object);
    contextSlot(found)?.keep.add(this);
  }

  get mediaElement(): object {
    const found = elements.get(this);
    if (found == null) throw illegal();
    return found;
  }
}
idl(MediaElementAudioSourceNode);
