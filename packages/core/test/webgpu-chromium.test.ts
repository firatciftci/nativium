import { render } from "@nativium/svelte/headless";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { afterAll, afterEach, describe, expect, inject, it } from "vitest";
import type { Headless } from "@nativium/core/headless";
import { installWindow } from "#dom/window";
import { headlessWebGPU } from "#headless-gl";
import * as webgpu from "#web/parts/webgpu";
import Canvas from "./fixtures/canvas/Canvas.svelte";

installWindow();
for (const name of ["GPUValidationError", "GPUPipelineError"] as const)
  Reflect.set(globalThis, name, webgpu[name]);

const { args, context: PHONE, meta: PHONE_META } = inject("phone");
const ORIGIN = "https://app.test/";
const MEDIA = path.resolve(
  import.meta.dirname,
  "../../../apps/lab/public/media",
);
const server = await chromium.launchServer({
  args: [
    ...args,
    "--enable-unsafe-webgpu",
    "--use-webgpu-adapter=swiftshader",
    "--use-angle=swiftshader",
  ],
});
const browser = await chromium.connect(server.wsEndpoint());
const page = await browser.newPage(PHONE);
await page.route(`${ORIGIN}**`, async (route) =>
  route.fulfill(
    route.request().url().endsWith(".webm")
      ? {
          body: readFileSync(path.join(MEDIA, "clip.webm")),
          contentType: "video/webm",
        }
      : {
          body: `<!doctype html><html><head>${PHONE_META}</head><body></body></html>`,
          contentType: "text/html",
        },
  ),
);
await page.goto(ORIGIN);

const session: { app: Headless | null } = { app: null };

afterEach(async () => {
  await session.app?.destroy();
  session.app = null;
});

afterAll(async () => {
  await server.kill();
});

async function workerCompute(): Promise<unknown> {
  const scope = globalThis as unknown as {
    navigator: { gpu?: GPU };
    WorkerNavigator: { prototype: object };
  };
  const gpu = scope.navigator.gpu;
  const adapter = await gpu?.requestAdapter();
  const device = await adapter?.requestDevice();
  if (gpu == null || device == null) return null;
  const module = device.createShaderModule({
    code: `@group(0) @binding(0) var<storage, read_write> data: array<u32>;
@compute @workgroup_size(4) fn main(@builtin(global_invocation_id) id: vec3u) { data[id.x] = id.x * 3u + 2u; }`,
  });
  const pipeline = device.createComputePipeline({
    layout: "auto",
    compute: { module },
  });
  const storage = device.createBuffer({ size: 16, usage: 0x80 | 0x4 });
  const read = device.createBuffer({ size: 16, usage: 0x1 | 0x8 });
  const encoder = device.createCommandEncoder();
  const pass = encoder.beginComputePass();
  pass.setPipeline(pipeline);
  pass.setBindGroup(
    0,
    device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: storage } }],
    }),
  );
  pass.dispatchWorkgroups(1);
  pass.end();
  encoder.copyBufferToBuffer(storage, read);
  device.queue.submit([encoder.finish()]);
  await read.mapAsync(1);
  const values = [...new Uint32Array(read.getMappedRange())];
  read.unmap();
  return {
    values,
    tag: Object.prototype.toString.call(gpu),
    own: Object.hasOwn(scope.navigator, "gpu"),
    inherited: "gpu" in scope.WorkerNavigator.prototype,
    same: gpu === scope.navigator.gpu,
  };
}

async function externalTextures(src: string): Promise<unknown> {
  const gpu = (navigator as Navigator & { gpu: GPU }).gpu;
  const adapter = await gpu.requestAdapter();
  const device = await adapter?.requestDevice();
  if (device == null) return null;
  const video = document.createElement("video");
  video.muted = true;
  video.src = src;
  await new Promise((resolve) => {
    video.addEventListener("seeked", resolve, { once: true });
    video.addEventListener(
      "loadedmetadata",
      () => {
        video.currentTime = 1;
      },
      { once: true },
    );
  });
  const caught = (run: () => unknown): unknown => {
    try {
      run();
      return "ok";
    } catch (error) {
      return [(error as Error).name, (error as Error).message];
    }
  };
  const errors = [
    caught(() =>
      device.importExternalTexture({
        source: document.createElement("canvas") as unknown as HTMLVideoElement,
      }),
    ),
    caught(() =>
      device.importExternalTexture({} as GPUExternalTextureDescriptor),
    ),
  ];
  const first = device.importExternalTexture({ source: video, label: "frame" });
  const second = device.importExternalTexture({ source: video });
  const module = device.createShaderModule({
    code: `@group(0) @binding(0) var frame: texture_external;
@group(0) @binding(1) var<storage, read_write> out: array<f32>;
@compute @workgroup_size(1) fn main() {
  let size = textureDimensions(frame);
  out[0] = f32(size.x);
  out[1] = f32(size.y);
  let points = array(vec2u(10u, 10u), vec2u(160u, 90u), vec2u(300u, 170u));
  for (var i = 0u; i < 3u; i++) {
    let color = textureLoad(frame, points[i]);
    out[2u + i * 4u] = color.r;
    out[3u + i * 4u] = color.g;
    out[4u + i * 4u] = color.b;
    out[5u + i * 4u] = color.a;
  }
}`,
  });
  const pipeline = device.createComputePipeline({
    layout: "auto",
    compute: { module },
  });
  const storage = device.createBuffer({ size: 64, usage: 0x80 | 0x4 });
  const read = device.createBuffer({ size: 64, usage: 0x1 | 0x8 });
  const layout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: 4, externalTexture: {} },
      { binding: 1, visibility: 4, buffer: { type: "storage" } },
    ],
  });
  device.pushErrorScope("validation");
  const group = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: first },
      { binding: 1, resource: { buffer: storage } },
    ],
  });
  device.createBindGroup({
    layout,
    entries: [
      { binding: 0, resource: second },
      { binding: 1, resource: { buffer: storage } },
    ],
  });
  const encoder = device.createCommandEncoder();
  const pass = encoder.beginComputePass();
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, group);
  pass.dispatchWorkgroups(1);
  pass.end();
  encoder.copyBufferToBuffer(storage, read);
  device.queue.submit([encoder.finish()]);
  const scope = await device.popErrorScope();
  await read.mapAsync(1);
  const values = [...new Float32Array(read.getMappedRange())];
  read.unmap();
  const canvas = document.createElement("canvas");
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const context = canvas.getContext("2d");
  context?.drawImage(video, 0, 0);
  const close = [
    [10, 10],
    [160, 90],
    [300, 170],
  ].map(([x = 0, y = 0], index) => {
    const pixel = context?.getImageData(x, y, 1, 1).data ?? [];
    return [0, 1, 2, 3].every(
      (channel) =>
        Math.abs(
          (values[2 + index * 4 + channel] ?? 0) * 255 - (pixel[channel] ?? 0),
        ) <= 3,
    );
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  device.pushErrorScope("validation");
  const late = device.createCommandEncoder();
  const latePass = late.beginComputePass();
  latePass.setPipeline(pipeline);
  latePass.setBindGroup(0, group);
  latePass.dispatchWorkgroups(1);
  latePass.end();
  device.queue.submit([late.finish()]);
  const expired = await device.popErrorScope();
  const third = device.importExternalTexture({ source: video });
  return {
    behavior: {
      errors,
      tag: Object.prototype.toString.call(first),
      label: [first.label, second.label],
      same: first === second,
      again: third === first,
    },
    pixels: {
      size: values.slice(0, 2),
      close,
      error: scope?.message ?? null,
      expired: expired?.constructor.name ?? null,
    },
  };
}

async function compare(scenario: () => Promise<unknown>): Promise<unknown> {
  session.app = render(Canvas);
  const expected: unknown = await page.evaluate(scenario);
  const actual: unknown = await scenario();
  expect(actual).toEqual(expected);
  return actual;
}

describe.skipIf(headlessWebGPU() == null)("webGPU against Chromium", () => {
  it("reports the same adapter, device, and limits", async () => {
    await compare(async () => {
      const gpu = (navigator as Navigator & { gpu: GPU }).gpu;
      const adapter = await gpu.requestAdapter();
      if (adapter == null) return null;
      const device = await adapter.requestDevice();
      const limits = (source: GPUSupportedLimits): Record<string, number> => {
        const values: Record<string, number> = {};
        for (const key in source)
          values[key] = Reflect.get(source, key) as number;
        return values;
      };
      const stable = (names: Iterable<string>): Array<string> =>
        [...names].filter((name) => !name.startsWith("chromium-")).sort();
      const queue = device.queue;
      return {
        tag: Object.prototype.toString.call(gpu),
        info: [
          adapter.info.vendor,
          adapter.info.architecture,
          adapter.info.isFallbackAdapter,
        ],
        adapterFeatures: stable(adapter.features),
        deviceFeatures: stable(device.features),
        adapterLimits: limits(adapter.limits),
        deviceLimits: limits(device.limits),
        wgsl: [...gpu.wgslLanguageFeatures]
          .filter((name) => name !== "fragment_depth")
          .sort(),
        queue: queue === device.queue,
        label: device.label,
        compatibility:
          (await gpu.requestAdapter({
            featureLevel: "compatibility",
          } as GPURequestAdapterOptions)) != null,
        unknownLevel: await gpu.requestAdapter({
          featureLevel: "nope",
        } as GPURequestAdapterOptions),
      };
    });
  });

  it("runs a compute shader and maps the result", async () => {
    await compare(async () => {
      const gpu = (navigator as Navigator & { gpu: GPU }).gpu;
      const adapter = await gpu.requestAdapter();
      const device = await adapter?.requestDevice();
      if (device == null) return null;
      const module = device.createShaderModule({
        code: `@group(0) @binding(0) var<storage, read_write> data: array<u32>;
override scale: u32 = 3u;
@compute @workgroup_size(4) fn main(@builtin(global_invocation_id) id: vec3u) { data[id.x] = id.x * scale + 1u; }`,
      });
      const pipeline = await device.createComputePipelineAsync({
        layout: "auto",
        compute: { module, constants: { scale: 5 } },
      });
      const storage = device.createBuffer({ size: 32, usage: 0x80 | 0x4 });
      const read = device.createBuffer({ size: 32, usage: 0x1 | 0x8 });
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(
        0,
        device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: [{ binding: 0, resource: { buffer: storage } }],
        }),
      );
      pass.dispatchWorkgroups(2);
      pass.end();
      encoder.copyBufferToBuffer(storage, read);
      device.queue.submit([encoder.finish()]);
      await device.queue.onSubmittedWorkDone();
      const states = [read.mapState];
      const mapped = read.mapAsync(1);
      states.push(read.mapState);
      await mapped;
      states.push(read.mapState);
      const range = read.getMappedRange(8, 16);
      const values = [...new Uint32Array(range)];
      read.unmap();
      return {
        values,
        states,
        detached: range.byteLength,
        after: read.mapState,
        usage: read.usage,
        size: read.size,
      };
    });
  });

  it("writes buffers and textures through the queue", async () => {
    await compare(async () => {
      const gpu = (navigator as Navigator & { gpu: GPU }).gpu;
      const adapter = await gpu.requestAdapter();
      const device = await adapter?.requestDevice();
      if (device == null) return null;
      const buffer = device.createBuffer({ size: 16, usage: 0x1 | 0x8 });
      device.queue.writeBuffer(
        buffer,
        4,
        new Uint16Array([1, 2, 3, 4, 5]),
        1,
        4,
      );
      const texture = device.createTexture({
        size: [2, 2],
        format: "rgba8unorm",
        usage: 0x2 | 0x1,
      });
      device.queue.writeTexture(
        { texture },
        new Uint8Array([...Array.from({ length: 16 }).keys()]),
        { bytesPerRow: 8 },
        { width: 2, height: 2 },
      );
      const out = device.createBuffer({ size: 512, usage: 0x1 | 0x8 });
      const encoder = device.createCommandEncoder();
      encoder.copyTextureToBuffer(
        { texture },
        { buffer: out, bytesPerRow: 256 },
        [2, 2],
      );
      device.queue.submit([encoder.finish()]);
      await Promise.all([buffer.mapAsync(1), out.mapAsync(1)]);
      const rows = new Uint8Array(out.getMappedRange());
      return {
        buffer: [...new Uint8Array(buffer.getMappedRange())],
        texture: [...rows.slice(0, 8), ...rows.slice(256, 264)],
        shape: [
          texture.width,
          texture.height,
          texture.depthOrArrayLayers,
          texture.format,
          texture.dimension,
          texture.mipLevelCount,
        ],
      };
    });
  });

  it("reports errors like Chromium", async () => {
    await compare(async () => {
      const gpu = (navigator as Navigator & { gpu: GPU }).gpu;
      const adapter = await gpu.requestAdapter();
      const device = await adapter?.requestDevice();
      if (adapter == null || device == null) return null;
      const caught = (run: () => unknown): unknown => {
        try {
          run();
          return "ok";
        } catch (error) {
          return [(error as Error).name, (error as Error).message];
        }
      };
      const rejected = async (
        run: () => Promise<unknown>,
      ): Promise<unknown> => {
        try {
          await run();
          return "ok";
        } catch (error) {
          return [(error as Error).name, (error as Error).message];
        }
      };
      const createBuffer = Reflect.get(device, "createBuffer") as (
        ...args: Array<unknown>
      ) => unknown;
      device.pushErrorScope("validation");
      device.createBuffer({ size: 4, usage: 0xff_ff });
      const scoped = await device.popErrorScope();
      device.pushErrorScope("out-of-memory");
      const nothing = await device.popErrorScope();
      const shader = device.createShaderModule({ code: "fn main( {" });
      const info = await shader.getCompilationInfo();
      const pipeline = await rejected(async () =>
        device.createComputePipelineAsync({
          layout: "auto",
          compute: { module: shader, entryPoint: "main" },
        }),
      );
      return {
        scoped: scoped?.constructor.name,
        nothing,
        messages: info.messages.map((message) => [
          message.type,
          message.lineNum,
          message.linePos,
        ]),
        pipeline: Array.isArray(pipeline)
          ? (pipeline as Array<unknown>)[0]
          : pipeline,
        limit: await rejected(async () =>
          adapter.requestDevice({
            requiredLimits: { maxTextureDimension1D: 1 << 20 },
          }),
        ),
        unknownLimit: await rejected(async () =>
          adapter.requestDevice({ requiredLimits: { nope: 1 } }),
        ),
        missing: caught(() => device.createBuffer({} as GPUBufferDescriptor)),
        badEnum: caught(() =>
          device.createTexture({
            size: [1],
            format: "nope" as GPUTextureFormat,
            usage: 1,
          }),
        ),
        badExtent: caught(() =>
          device.createTexture({ size: [], format: "rgba8unorm", usage: 1 }),
        ),
        arguments: caught(() => Reflect.apply(createBuffer, device, [])),
        illegal: caught(() => Reflect.apply(createBuffer, {}, [{}])),
        constructor: caught(() => Reflect.construct(GPUValidationError, [])),
        made: new GPUValidationError("x").message,
        unaligned: caught(() =>
          device.createBuffer({ size: 3, usage: 0x2, mappedAtCreation: true }),
        ),
        feature: await rejected(async () =>
          adapter.requestDevice({
            requiredFeatures: ["nope" as GPUFeatureName],
          }),
        ),
        used: (
          (await rejected(async () => adapter.requestDevice())) as Array<string>
        )[0],
        color: caught(() =>
          device
            .createCommandEncoder()
            .beginRenderPass({
              colorAttachments: [
                {
                  view: device
                    .createTexture({
                      size: [1, 1],
                      format: "rgba8unorm",
                      usage: 16,
                    })
                    .createView(),
                  loadOp: "clear",
                  storeOp: "store",
                  clearValue: [1, 2],
                },
              ],
            }),
        ),
        submit: caught(() => device.queue.submit([{} as GPUCommandBuffer])),
        layout: caught(() =>
          device.createBindGroup({
            layout: {} as GPUBindGroupLayout,
            entries: [],
          }),
        ),
        mapUsage: await rejected(async () =>
          device.createBuffer({ size: 16, usage: 0x1 }).mapAsync(2),
        ),
        aborted: await (async () => {
          const buffer = device.createBuffer({ size: 16, usage: 0x1 });
          const mapping = rejected(async () => buffer.mapAsync(1));
          buffer.unmap();
          return [await mapping, caught(() => buffer.getMappedRange())];
        })(),
      };
    });
  });

  it("fires uncaptured errors and loses destroyed devices", async () => {
    await compare(async () => {
      const gpu = (navigator as Navigator & { gpu: GPU }).gpu;
      const adapter = await gpu.requestAdapter();
      const device = await adapter?.requestDevice();
      if (device == null) return null;
      const events: Array<unknown> = [];
      device.addEventListener("uncapturederror", (event) => {
        const error = event.error;
        events.push([
          event.type,
          event.isTrusted,
          event.cancelable,
          error.constructor.name,
          Object.prototype.toString.call(event),
        ]);
        event.preventDefault();
      });
      device.createBuffer({ size: 4, usage: 0xff_ff });
      device.destroy();
      const lost = await device.lost;
      return {
        events,
        lost: [lost.reason, Object.prototype.toString.call(lost)],
        handler: device.onuncapturederror,
      };
    });
  });

  it("runs a compute shader in a dedicated worker", async () => {
    session.app = render(Canvas);
    const source = `gpuWorker: ${workerCompute.toString()}`;
    const expected: unknown = await page.evaluate(async (text) => {
      const script = `self.onmessage = async () => { self.postMessage(await ({ ${text} }).gpuWorker()); };`;
      const worker = new Worker(
        URL.createObjectURL(new Blob([script], { type: "text/javascript" })),
      );
      const result = new Promise((resolve) => {
        worker.addEventListener("message", (event) => {
          resolve(event.data);
        });
      });
      worker.postMessage(null);
      return result;
    }, source);
    const worker = new Worker(
      new URL("fixtures/workers/probe.ts", import.meta.url),
      { type: "module" },
    );
    const actual = await new Promise((resolve) => {
      worker.addEventListener("message", (event) => {
        resolve(event.data);
      });
      worker.postMessage({ name: "gpuWorker", source });
    });
    worker.terminate();
    expect(actual).toEqual(expected);
  });

  it("imports video frames as external textures", async () => {
    session.app = render(Canvas);
    const expected = (await page.evaluate(
      externalTextures,
      `${ORIGIN}clip.webm`,
    )) as { behavior: unknown } | null;
    const actual = (await externalTextures(
      pathToFileURL(path.join(MEDIA, "clip.webm")).href,
    )) as { behavior: unknown; pixels: unknown } | null;
    expect(actual?.behavior).toEqual(expected?.behavior);
    expect(actual?.pixels).toEqual({
      size: [320, 180],
      close: [true, true, true],
      error: null,
      expired: "GPUValidationError",
    });
  });

  it("passes immediate data to shaders", async () => {
    await compare(async () => {
      const gpu = (navigator as Navigator & { gpu: GPU }).gpu;
      const adapter = await gpu.requestAdapter();
      const device = await adapter?.requestDevice();
      if (device == null) return null;
      const limit = (device.limits as unknown as Record<string, number>)
        .maxImmediateSize;
      const module = device.createShaderModule({
        code: `requires immediate_address_space;
struct Values { a: u32, b: u32, c: u32 }
var<immediate> values: Values;
@group(0) @binding(0) var<storage, read_write> data: array<u32>;
@compute @workgroup_size(1) fn main() { data[0] = values.a; data[1] = values.b; data[2] = values.c; }`,
      });
      const pipeline = device.createComputePipeline({
        layout: "auto",
        compute: { module },
      });
      const storage = device.createBuffer({ size: 16, usage: 0x80 | 0x4 });
      const read = device.createBuffer({ size: 16, usage: 0x1 | 0x8 });
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass() as GPUComputePassEncoder & {
        setImmediates: (...args: Array<unknown>) => void;
      };
      pass.setPipeline(pipeline);
      pass.setBindGroup(
        0,
        device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: [{ binding: 0, resource: { buffer: storage } }],
        }),
      );
      const caught = (run: () => void): unknown => {
        try {
          run();
          return "ok";
        } catch (error) {
          return [(error as Error).name, (error as Error).message];
        }
      };
      const errors = [
        caught(() => pass.setImmediates(0, new Uint32Array([1, 2, 3]), 2, 2)),
        caught(() => pass.setImmediates(0, new Uint8Array(3))),
        caught(() => pass.setImmediates(0, new Uint16Array(4), 1, 2)),
        caught(() => pass.setImmediates(0, new Uint32Array(1), 0, -1)),
        caught(() => pass.setImmediates(0, new Uint32Array(3), 4)),
        caught(() => pass.setImmediates(0, new Uint32Array(3), 3)),
        caught(() => pass.setImmediates(0, new ArrayBuffer(8), 4)),
      ];
      pass.setImmediates(0, new Uint32Array([7, 8, 9, 10]), 0, 2);
      pass.setImmediates(8, new Uint32Array([5, 11]), 1);
      pass.dispatchWorkgroups(1);
      pass.end();
      encoder.copyBufferToBuffer(storage, read);
      device.pushErrorScope("validation");
      device.queue.submit([encoder.finish()]);
      const scope = await device.popErrorScope();
      await read.mapAsync(1);
      const values = [...new Uint32Array(read.getMappedRange())];
      read.unmap();
      return {
        limit,
        errors,
        values,
        error: scope?.message ?? null,
        has: "setImmediates" in pass,
        language: navigator.gpu.wgslLanguageFeatures.has(
          "immediate_address_space",
        ),
      };
    });
  });

  it("copies external images into textures", async () => {
    await compare(async () => {
      const gpu = (navigator as Navigator & { gpu: GPU }).gpu;
      const adapter = await gpu.requestAdapter();
      const device = await adapter?.requestDevice();
      if (device == null) return null;
      const data = new Uint8ClampedArray(4 * 4 * 4);
      for (let index = 0; index < 16; index++)
        data.set(
          [
            index * 16,
            255 - index * 16,
            index * 7,
            index % 2 === 0 ? 255 : 128,
          ],
          index * 4,
        );
      const image = new ImageData(data, 4, 4);
      const canvas = document.createElement("canvas");
      canvas.width = 3;
      canvas.height = 2;
      const context = canvas.getContext("2d")!;
      context.fillStyle = "rgb(10, 200, 30)";
      context.fillRect(0, 0, 3, 2);
      context.fillStyle = "rgba(250, 0, 0, 0.5)";
      context.fillRect(0, 0, 1, 1);
      const read = async (
        texture: GPUTexture,
        bytes: number,
      ): Promise<Array<number>> => {
        const buffer = device.createBuffer({
          size: 256 * 4,
          usage: 0x00_01 | 0x00_08,
        });
        const encoder = device.createCommandEncoder();
        encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow: 256 }, [
          texture.width,
          texture.height,
        ]);
        device.queue.submit([encoder.finish()]);
        await buffer.mapAsync(1);
        const out: Array<number> = [];
        const view = new Uint8Array(buffer.getMappedRange());
        for (let row = 0; row < texture.height; row++)
          out.push(...view.slice(row * 256, row * 256 + texture.width * bytes));
        buffer.unmap();
        return out;
      };
      const make = (
        format: GPUTextureFormat,
        usage = 0x01 | 0x02 | 0x04 | 0x10,
      ) => device.createTexture({ size: [4, 4], format, usage });
      const caught = (run: () => void): unknown => {
        try {
          run();
          return "ok";
        } catch (error) {
          return [(error as Error).name, (error as Error).message];
        }
      };
      const results: Record<string, unknown> = {};
      const plain = make("rgba8unorm");
      device.queue.copyExternalImageToTexture(
        { source: image },
        { texture: plain },
        [4, 4],
      );
      results.plain = await read(plain, 4);
      const flipped = make("rgba8unorm");
      device.queue.copyExternalImageToTexture(
        { source: image, origin: [1, 1], flipY: true },
        { texture: flipped, origin: [1, 0], premultipliedAlpha: true },
        [2, 3],
      );
      results.flipped = await read(flipped, 4);
      const swizzled = make("bgra8unorm");
      device.queue.copyExternalImageToTexture(
        { source: canvas },
        { texture: swizzled },
        [3, 2],
      );
      results.canvas = await read(swizzled, 4);
      const half = make("rgba16float");
      device.queue.copyExternalImageToTexture(
        { source: image, origin: { x: 2 } },
        { texture: half },
        { width: 2, height: 1 },
      );
      results.half = await read(half, 8);
      results.outside = caught(() =>
        device.queue.copyExternalImageToTexture(
          { source: image, origin: [3, 0] },
          { texture: plain },
          [2, 1],
        ),
      );
      results.badSource = caught(() =>
        device.queue.copyExternalImageToTexture(
          { source: {} as ImageData },
          { texture: plain },
          [1, 1],
        ),
      );
      results.badDestination = caught(() =>
        device.queue.copyExternalImageToTexture(
          { source: image },
          { texture: {} as GPUTexture },
          [1, 1],
        ),
      );
      results.missing = caught(() =>
        device.queue.copyExternalImageToTexture(
          {} as GPUCopyExternalImageSourceInfo,
          { texture: plain },
          [1, 1],
        ),
      );
      device.pushErrorScope("validation");
      device.queue.copyExternalImageToTexture(
        { source: image },
        { texture: make("rgba8unorm", 0x02) },
        [1, 1],
      );
      device.queue.copyExternalImageToTexture(
        { source: image },
        { texture: make("rgba8uint") },
        [1, 1],
      );
      const first = await device.popErrorScope();
      results.usage = first?.constructor.name ?? null;
      device.pushErrorScope("validation");
      device.queue.copyExternalImageToTexture(
        { source: image },
        { texture: make("rgba8uint") },
        [1, 1],
      );
      const second = await device.popErrorScope();
      results.format = second?.constructor.name ?? null;
      return results;
    });
  });

  it("renders to a canvas", async () => {
    await compare(async () => {
      const gpu = (navigator as Navigator & { gpu: GPU }).gpu;
      const adapter = await gpu.requestAdapter();
      const device = await adapter?.requestDevice();
      if (device == null) return null;
      const results: Array<unknown> = [];
      for (const format of ["rgba8unorm", "bgra8unorm", "rgba16float"] as const)
        for (const alphaMode of ["premultiplied", "opaque"] as const) {
          const canvas = document.createElement("canvas");
          canvas.width = 4;
          canvas.height = 4;
          document.body.append(canvas);
          const context = canvas.getContext(
            "webgpu",
          ) as GPUCanvasContext | null;
          if (context == null) return null;
          context.configure({ device, format, alphaMode });
          const module = device.createShaderModule({
            code: `@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  var p = array(vec2f(-1, -1), vec2f(1, -1), vec2f(-1, 1));
  return vec4f(p[i], 0, 1);
}
@fragment fn fs() -> @location(0) vec4f { return vec4f(0.25, 0.5, 0, 0.5); }`,
          });
          const pipeline = device.createRenderPipeline({
            layout: "auto",
            vertex: { module },
            fragment: { module, targets: [{ format }] },
          });
          const texture = context.getCurrentTexture();
          const encoder = device.createCommandEncoder();
          const pass = encoder.beginRenderPass({
            colorAttachments: [
              {
                view: texture.createView(),
                loadOp: "clear",
                storeOp: "store",
                clearValue: { r: 1, g: 0, b: 0.75, a: 1 },
              },
            ],
          });
          pass.setPipeline(pipeline);
          pass.draw(3);
          pass.end();
          device.queue.submit([encoder.finish()]);
          const configuration = context.getConfiguration();
          const image = new Image();
          image.src = canvas.toDataURL();
          await new Promise((resolve) => {
            image.addEventListener("load", resolve);
          });
          const check = document.createElement("canvas");
          check.width = 4;
          check.height = 4;
          const twoD = check.getContext("2d");
          twoD?.drawImage(image, 0, 0);
          const pixels = [...(twoD?.getImageData(0, 0, 4, 4).data ?? [])];
          results.push({
            format,
            alphaMode,
            same: canvas.getContext("webgpu") === context,
            other: canvas.getContext("2d"),
            usage: texture.usage,
            textureFormat: texture.format,
            size: [texture.width, texture.height],
            configuration: configuration && {
              format: configuration.format,
              alphaMode: configuration.alphaMode,
              usage: configuration.usage,
            },
            corners: [pixels.slice(0, 4), pixels.slice(-4)],
            unconfigured: (() => {
              context.unconfigure();
              try {
                context.getCurrentTexture();
                return "ok";
              } catch (error) {
                return (error as Error).name;
              }
            })(),
          });
        }
      return results;
    });
  });
});
