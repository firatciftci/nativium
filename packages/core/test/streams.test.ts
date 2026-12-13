import { Buffer } from "node:buffer";
import { expect, it } from "vitest";
import { ReadableStream, WritableStream } from "web-streams-polyfill";
import { codec, codecPush } from "#headless-codec";
import {
  CompressionStream,
  DecompressionStream,
  TextDecoderStream,
  TextEncoderStream,
} from "#web/streams";

type Pair<I, O> = {
  writable: {
    getWriter: () => {
      write: (chunk: I) => Promise<void>;
      close: () => Promise<void>;
    };
  };
  readable: {
    getReader: () => {
      read: () => Promise<{ done: boolean; value?: O | undefined }>;
    };
  };
};

async function run<I, O>(
  pair: Pair<I, O>,
  chunks: Array<I>,
): Promise<Array<O> | string> {
  const writer = pair.writable.getWriter();
  const reader = pair.readable.getReader();
  const out: Array<O> = [];
  const writing = (async () => {
    for (const chunk of chunks) await writer.write(chunk);
    await writer.close();
  })();
  const reading = (async () => {
    for (let next = await reader.read(); !next.done; next = await reader.read())
      if (next.value !== undefined) out.push(next.value);
  })();
  const [written, read] = await Promise.allSettled([writing, reading]);
  if (written.status === "rejected" || read.status === "rejected") {
    const reason: unknown =
      read.status === "rejected"
        ? read.reason
        : written.status === "rejected"
          ? written.reason
          : undefined;
    return reason instanceof TypeError
      ? `TypeError: ${reason.message}`
      : "error";
  }
  return out;
}

function numbers(
  result: Array<Uint8Array> | string,
): Array<Array<number>> | string {
  return typeof result === "string"
    ? result
    : result.map((chunk) => [...chunk]);
}

function bytes(...values: Array<number>): Uint8Array<ArrayBuffer> {
  return new Uint8Array(values);
}

it("decodes like the platform's TextDecoderStream", async () => {
  const euro = [...new TextEncoder().encode("€")];
  const cases: Array<
    [string, TextDecoderOptions, Array<Uint8Array<ArrayBuffer>>]
  > = [
    ["utf8", {}, [bytes(0xef, 0xbb), bytes(0xbf, 0x61), bytes(euro[0] ?? 0)]],
    ["utf8", { ignoreBOM: true }, [bytes(0xef, 0xbb, 0xbf, 0x62)]],
    ["utf8", {}, [bytes(0xf0, 0x9f), bytes(0x98), bytes(0x80, 0x0a)]],
    ["utf8", { fatal: true }, [bytes(0x61), bytes(0xff)]],
    ["utf8", { fatal: true }, [bytes(0x61, euro[0] ?? 0)]],
    ["utf-16le", {}, [bytes(0x61), bytes(0x00, 0x62, 0x00)]],
    ["utf8", {}, [new Uint8Array(0), bytes(0x63)]],
  ];
  for (const [label, options, chunks] of cases) {
    const ours = new TextDecoderStream(label, options);
    const platform = new globalThis.TextDecoderStream(label, options);
    expect([ours.encoding, ours.fatal, ours.ignoreBOM]).toEqual([
      platform.encoding,
      platform.fatal,
      platform.ignoreBOM,
    ]);
    expect(await run<Uint8Array<ArrayBuffer>, string>(ours, chunks)).toEqual(
      await run<Uint8Array<ArrayBuffer>, string>(platform, chunks),
    );
  }
  expect(() => new TextDecoderStream("nope")).toThrow(RangeError);
});

it("encodes like the platform's TextEncoderStream", async () => {
  const cases: Array<Array<string>> = [
    ["a", "é", "😀"],
    ["x\u{D83D}", "\u{DE00}y"],
    ["\u{D83D}", "", "\u{DE00}"],
    ["\u{D83D}", "z"],
    ["lone \u{DE00}", "end \u{D83D}"],
    [""],
  ];
  for (const chunks of cases) {
    const ours = new TextEncoderStream();
    const platform = new globalThis.TextEncoderStream();
    expect(ours.encoding).toBe(platform.encoding);
    expect(numbers(await run<string, Uint8Array>(ours, chunks))).toEqual(
      numbers(await run<string, Uint8Array>(platform, chunks)),
    );
  }
});

it("pipes NDJSON through transform and writable streams", async () => {
  const encoder = new TextEncoder();
  const source = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const part of ['{"a":', "1}\n{", '"b":2}\n'])
        controller.enqueue(encoder.encode(part));
      controller.close();
    },
  });
  const lines: Array<unknown> = [];
  let buffer = "";
  await source.pipeThrough(new TextDecoderStream()).pipeTo(
    new WritableStream<string>({
      write(text) {
        buffer += text;
        const parts = buffer.split("\n");
        buffer = parts.pop() ?? "";
        for (const line of parts) lines.push(JSON.parse(line));
      },
    }),
  );
  expect(lines).toEqual([{ a: 1 }, { b: 2 }]);
});

async function coded(
  stream: CompressionStream | DecompressionStream,
  chunks: Array<Uint8Array<ArrayBuffer>>,
): Promise<Array<Array<number>> | string> {
  return numbers(await run<BufferSource, Uint8Array>(stream, chunks));
}

it("compresses and decompresses like Chromium", async () => {
  Object.assign(globalThis, { __nativium: { codec, codecPush } });
  const hello = new TextEncoder().encode("hello");
  expect(await coded(new CompressionStream("gzip"), [hello])).toEqual([
    [31, 139, 8, 0, 0, 0, 0, 0, 0, 19],
    [203, 72, 205, 201, 201, 7, 0, 134, 166, 16, 54, 5, 0, 0, 0],
  ]);
  expect(await coded(new CompressionStream("deflate"), [hello])).toEqual([
    [120, 156],
    [203, 72, 205, 201, 201, 7, 0, 6, 44, 2, 21],
  ]);
  expect(await coded(new CompressionStream("gzip"), [])).toEqual([
    [31, 139, 8, 0, 0, 0, 0, 0, 0, 19, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  ]);
  expect(await coded(new DecompressionStream("gzip"), [bytes(1, 2, 3)])).toBe(
    "TypeError: The compressed data was not valid: incorrect header check.",
  );
  expect(
    await coded(new DecompressionStream("deflate"), [bytes(120, 156, 203, 72)]),
  ).toBe("TypeError: Compressed input was truncated.");
  expect(
    await coded(new DecompressionStream("deflate-raw"), [bytes(3, 0, 9)]),
  ).toBe("TypeError: Junk found after end of compressed data.");
  expect(
    await coded(new DecompressionStream("gzip"), [
      bytes(31, 139),
      bytes(8, 0, 0, 0, 0, 0, 0, 3, 203, 72, 205, 201, 201, 7, 0),
      bytes(134, 166, 16, 54, 5, 0, 0, 0),
    ]),
  ).toEqual([[104, 101, 108, 108, 111]]);
  const text = new TextEncoder().encode("streams ".repeat(10_000));
  for (const format of ["gzip", "deflate", "deflate-raw"] as const) {
    const platform = await run<BufferSource, Uint8Array>(
      new globalThis.CompressionStream(format),
      [text],
    );
    if (typeof platform === "string") throw new TypeError(platform);
    const out = await run<BufferSource, Uint8Array>(
      new DecompressionStream(format),
      platform.map((chunk) => new Uint8Array(chunk)),
    );
    if (typeof out === "string") throw new TypeError(out);
    expect(out.map((chunk) => chunk.byteLength)).toEqual([65_536, 14_464]);
    expect(new TextDecoder().decode(Buffer.concat(out))).toBe(
      "streams ".repeat(10_000),
    );
  }
  expect(() => new CompressionStream("brotli" as CompressionFormat)).toThrow(
    "Failed to construct 'CompressionStream': Unsupported compression format: 'brotli'",
  );
  const stream = new CompressionStream("gzip");
  const writer: WritableStreamDefaultWriter<unknown> =
    stream.writable.getWriter();
  const reading = stream.readable.getReader().read();
  await expect(writer.write("text")).rejects.toThrow(
    "The provided value is not of type '(ArrayBuffer or ArrayBufferView)'.",
  );
  await expect(reading).rejects.toThrow(TypeError);
});
