import type {
  ReadableStream,
  TransformStream,
  TransformStreamDefaultController,
  WritableStream,
} from "web-streams-polyfill";
import type { Host } from "#host";
import { bytesOfView, isBufferSource } from "./form-data.ts";
import { idl, slotted } from "./idl.ts";
import { part } from "./parts.ts";

const decoders = slotted<{
  decoder: TextDecoder;
  transform: TransformStream<AllowSharedBufferSource, string>;
}>();

export class TextDecoderStream {
  constructor(label = "utf8", options: TextDecoderOptions = {}) {
    const decoder = new TextDecoder(label, options);
    decoders.slots.set(this, {
      decoder,
      transform: new (part("streams").TransformStream)({
        transform(chunk, controller) {
          const text = decoder.decode(chunk, { stream: true });
          if (text !== "") controller.enqueue(text);
        },
        flush(controller) {
          const text = decoder.decode();
          if (text !== "") controller.enqueue(text);
        },
      }),
    });
  }

  get encoding(): string {
    return decoders.slot(this).decoder.encoding;
  }

  get fatal(): boolean {
    return decoders.slot(this).decoder.fatal;
  }

  get ignoreBOM(): boolean {
    return decoders.slot(this).decoder.ignoreBOM;
  }

  get readable(): ReadableStream<string> {
    return decoders.slot(this).transform.readable;
  }

  get writable(): WritableStream<AllowSharedBufferSource> {
    return decoders.slot(this).transform.writable;
  }
}

idl(TextDecoderStream);

const encoder = new TextEncoder();
const encoders = slotted<TransformStream<string, Uint8Array>>();

export class TextEncoderStream {
  constructor() {
    let pending = "";
    encoders.slots.set(
      this,
      new (part("streams").TransformStream)({
        transform(chunk, controller) {
          let text = pending + chunk;
          pending = "";
          const last = text.codePointAt(text.length - 1) ?? 0;
          if (last >= 0xd8_00 && last <= 0xdb_ff) {
            pending = text.slice(-1);
            text = text.slice(0, -1);
          }
          if (text !== "") controller.enqueue(encoder.encode(text));
        },
        flush(controller) {
          if (pending !== "") controller.enqueue(encoder.encode("�"));
        },
      }),
    );
  }

  get encoding(): string {
    encoders.slot(this);
    return encoder.encoding;
  }

  get readable(): ReadableStream<Uint8Array> {
    return encoders.slot(this).readable;
  }

  get writable(): WritableStream<string> {
    return encoders.slot(this).writable;
  }
}

idl(TextEncoderStream);

const FORMATS = ["gzip", "deflate", "deflate-raw"];
const CHUNK = 65_536;
const codecs = slotted<TransformStream<BufferSource, Uint8Array>>();

function codecTransform(
  name: string,
  format: unknown,
  isDecoder: boolean,
): TransformStream<BufferSource, Uint8Array> {
  const index = FORMATS.indexOf(String(format));
  if (index === -1)
    throw new TypeError(
      `Failed to construct '${name}': Unsupported compression format: '${String(format)}'`,
    );
  const host = (globalThis as typeof globalThis & { __nativium?: Host })
    .__nativium;
  if (host?.codec == null || host.codecPush == null)
    throw new TypeError(`Failed to construct '${name}': Illegal constructor`);
  const { codecPush } = host;
  const handle = host.codec(index, isDecoder);
  const push = (
    bytes: Uint8Array,
    isFinal: boolean,
    controller: TransformStreamDefaultController<Uint8Array>,
  ): void => {
    let out: ArrayBuffer;
    try {
      out = codecPush(handle, bytes, isFinal);
    } catch (error) {
      throw new TypeError(
        error instanceof Error ? error.message : String(error),
      );
    }
    if (out.byteLength <= CHUNK) {
      if (out.byteLength > 0) controller.enqueue(new Uint8Array(out));
      return;
    }
    for (let at = 0; at < out.byteLength; at += CHUNK)
      controller.enqueue(new Uint8Array(out.slice(at, at + CHUNK)));
  };
  return new (part("streams").TransformStream)({
    transform(chunk, controller) {
      if (!isBufferSource(chunk))
        throw new TypeError(
          "The provided value is not of type '(ArrayBuffer or ArrayBufferView)'.",
        );
      push(bytesOfView(chunk), false, controller);
    },
    flush(controller) {
      push(new Uint8Array(0), true, controller);
    },
  });
}

export class CompressionStream {
  constructor(format: CompressionFormat) {
    if (arguments.length === 0)
      throw new TypeError(
        "Failed to construct 'CompressionStream': 1 argument required, but only 0 present.",
      );
    codecs.slots.set(this, codecTransform("CompressionStream", format, false));
  }

  get readable(): ReadableStream<Uint8Array> {
    return codecs.slot(this).readable;
  }

  get writable(): WritableStream<BufferSource> {
    return codecs.slot(this).writable;
  }
}

idl(CompressionStream);

export class DecompressionStream {
  constructor(format: CompressionFormat) {
    if (arguments.length === 0)
      throw new TypeError(
        "Failed to construct 'DecompressionStream': 1 argument required, but only 0 present.",
      );
    codecs.slots.set(this, codecTransform("DecompressionStream", format, true));
  }

  get readable(): ReadableStream<Uint8Array> {
    return codecs.slot(this).readable;
  }

  get writable(): WritableStream<BufferSource> {
    return codecs.slot(this).writable;
  }
}

idl(DecompressionStream);
