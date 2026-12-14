import { render } from "@nativium/svelte/headless";
import process from "node:process";
import { chromium } from "playwright-core";
import { afterAll, afterEach, describe, expect, inject, it } from "vitest";
import type { Headless } from "@nativium/core/headless";
import { installWindow } from "#dom/window";
import { headlessGL } from "#headless-gl";
import * as webgl from "#web/parts/webgl";
import Canvas from "./fixtures/canvas/Canvas.svelte";

installWindow();
Reflect.set(globalThis, "WebGLContextEvent", webgl.WebGLContextEvent);

const { context: PHONE, meta: PHONE_META } = inject("phone");
const ORIGIN = "https://app.test/";
const browser = await chromium.connect(inject("chromium"));
const page = await browser.newPage(PHONE);
await page.route(`${ORIGIN}**`, async (route) =>
  route.fulfill({
    body: `<!doctype html><html><head>${PHONE_META}</head><body></body></html>`,
    contentType: "text/html",
  }),
);
await page.goto(ORIGIN);

const session: { app: Headless | null } = { app: null };

afterEach(async () => {
  await session.app?.destroy();
  session.app = null;
});

afterAll(async () => {
  await browser.close();
});

type Scenario = (version: string) => unknown;

async function compare(scenario: Scenario, version: string): Promise<unknown> {
  session.app = render(Canvas);
  const expected: unknown = await page.evaluate(scenario, version);
  const actual: unknown = await scenario(version);
  expect(actual).toEqual(expected);
  return actual;
}

const VERSIONS = ["webgl", "webgl2"];

const hasAngle = process.platform === "darwin" || headlessGL() != null;

describe.skipIf(!hasAngle)("webGL against Chromium", () => {
  it.each(VERSIONS)(
    "reports the same %s identity and limits",
    async (version) => {
      await compare((type) => {
        const canvas = document.createElement("canvas");
        canvas.width = 30;
        canvas.height = 20;
        const gl = canvas.getContext(type) as WebGLRenderingContext;
        const names = [
          "VERSION",
          "VENDOR",
          "RENDERER",
          "SHADING_LANGUAGE_VERSION",
          "MAX_TEXTURE_SIZE",
          "MAX_VERTEX_ATTRIBS",
          "MAX_TEXTURE_IMAGE_UNITS",
          "VIEWPORT",
          "SCISSOR_BOX",
          "ALIASED_LINE_WIDTH_RANGE",
          "COLOR_WRITEMASK",
          "COLOR_CLEAR_VALUE",
          "RED_BITS",
          "ALPHA_BITS",
          "DEPTH_BITS",
          "STENCIL_BITS",
          "SAMPLES",
          "DEPTH_TEST",
          "BLEND",
          "FRAMEBUFFER_BINDING",
          "ARRAY_BUFFER_BINDING",
          "UNPACK_FLIP_Y_WEBGL",
          "UNPACK_COLORSPACE_CONVERSION_WEBGL",
        ] as const;
        const parameters: Record<string, unknown> = {};
        for (const name of names) {
          const value: unknown = gl.getParameter(gl[name]);
          parameters[name] = ArrayBuffer.isView(value)
            ? [value.constructor.name, ...(value as Float32Array)]
            : value;
        }
        return {
          type: Object.prototype.toString.call(gl),
          attributes: gl.getContextAttributes(),
          size: [gl.drawingBufferWidth, gl.drawingBufferHeight],
          same: canvas.getContext(type) === gl,
          other: canvas.getContext(type === "webgl" ? "webgl2" : "webgl"),
          twoD: canvas.getContext("2d"),
          extensions: gl.getSupportedExtensions(),
          tags: (gl.getSupportedExtensions() ?? []).map((name) =>
            Object.prototype.toString.call(gl.getExtension(name)),
          ),
          parameters,
          error: gl.getError(),
        };
      }, version);
    },
  );

  it.each(VERSIONS)(
    "clears, scissors, and reads pixels in %s",
    async (version) => {
      await compare((type) => {
        const canvas = document.createElement("canvas");
        canvas.width = 8;
        canvas.height = 8;
        const gl = canvas.getContext(type, {
          antialias: false,
        }) as WebGLRenderingContext;
        gl.clearColor(1, 0, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(2, 2, 4, 4);
        gl.clearColor(0, 0.5, 1, 0.5);
        gl.clear(gl.COLOR_BUFFER_BIT);
        const pixels = new Uint8Array(8 * 8 * 4);
        gl.readPixels(0, 0, 8, 8, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        const wrong = new Float32Array(4);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, wrong);
        return {
          pixels: [...pixels],
          wrongType: gl.getError(),
          after: gl.getError(),
        };
      }, version);
    },
  );

  it.each(VERSIONS)(
    "compiles, links, and draws a triangle in %s",
    async (version) => {
      await compare((type) => {
        const canvas = document.createElement("canvas");
        canvas.width = 16;
        canvas.height = 16;
        const gl = canvas.getContext(type, {
          antialias: false,
        }) as WebGLRenderingContext;
        const shader = (kind: number, source: string): WebGLShader => {
          const made = gl.createShader(kind)!;
          gl.shaderSource(made, source);
          gl.compileShader(made);
          return made;
        };
        const vertex = shader(
          gl.VERTEX_SHADER,
          "attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }",
        );
        const fragment = shader(
          gl.FRAGMENT_SHADER,
          "precision mediump float; uniform vec4 c; void main() { gl_FragColor = c; }",
        );
        const broken = shader(
          gl.FRAGMENT_SHADER,
          "void main() { gl_FragColor = nope; }",
        );
        const program = gl.createProgram();
        gl.attachShader(program, vertex);
        gl.attachShader(program, fragment);
        gl.linkProgram(program);
        gl.useProgram(program);
        const buffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(
          gl.ARRAY_BUFFER,
          new Float32Array([-1, -1, 1, -1, -1, 1]),
          gl.STATIC_DRAW,
        );
        const where = gl.getAttribLocation(program, "p");
        gl.enableVertexAttribArray(where);
        gl.vertexAttribPointer(where, 2, gl.FLOAT, false, 0, 0);
        const color = gl.getUniformLocation(program, "c");
        gl.uniform4fv(color, [0, 1, 0, 1]);
        gl.clearColor(0, 0, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        const pixels = new Uint8Array(16 * 16 * 4);
        gl.readPixels(0, 0, 16, 16, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        const active = gl.getActiveUniform(program, 0);
        const attrib = gl.getActiveAttrib(program, 0);
        return {
          compiled: gl.getShaderParameter(vertex, gl.COMPILE_STATUS) as unknown,
          linked: gl.getProgramParameter(program, gl.LINK_STATUS) as unknown,
          brokenStatus: gl.getShaderParameter(
            broken,
            gl.COMPILE_STATUS,
          ) as unknown,
          brokenLog: gl.getShaderInfoLog(broken),
          source: gl.getShaderSource(vertex),
          uniform: [active?.name, active?.size, active?.type],
          attribute: [attrib?.name, attrib?.size, attrib?.type],
          value: [...(gl.getUniform(program, color!) as Float32Array)],
          attached: gl.getAttachedShaders(program)?.length,
          binding:
            gl.getVertexAttrib(where, gl.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING) ===
            buffer,
          pointer: gl.getVertexAttribOffset(
            where,
            gl.VERTEX_ATTRIB_ARRAY_POINTER,
          ),
          current: gl.getParameter(gl.CURRENT_PROGRAM) === program,
          pixels: [...pixels],
          error: gl.getError(),
        };
      }, version);
    },
  );

  it.each(VERSIONS)(
    "validates objects and enums like Chromium in %s",
    async (version) => {
      await compare((type) => {
        const canvas = document.createElement("canvas");
        const gl = canvas.getContext(type) as WebGLRenderingContext;
        const other = document
          .createElement("canvas")
          .getContext(type) as WebGLRenderingContext;
        const errors: Array<number> = [];
        const record = (): void => {
          errors.push(gl.getError());
        };
        gl.bindBuffer(0x12_34, null);
        record();
        const foreign = other.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, foreign);
        record();
        const buffer = gl.createBuffer();
        gl.deleteBuffer(buffer);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        record();
        const texture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.bindTexture(gl.TEXTURE_CUBE_MAP, texture);
        record();
        gl.getParameter(0x99_99);
        record();
        gl.enable(0x99_99);
        record();
        const thrown: Array<string> = [];
        for (const run of [
          () => gl.bindBuffer(gl.ARRAY_BUFFER, {}),
          () => (gl.clear as () => void)(),
          () => gl.uniform1f({}, 1),
        ])
          try {
            run();
          } catch (error) {
            thrown.push(
              `${(error as Error).name}: ${(error as Error).message}`,
            );
          }
        return {
          errors,
          thrown,
          isBuffer: [
            gl.isBuffer(buffer),
            gl.isBuffer(gl.createBuffer()),
            gl.isTexture(texture),
          ],
          bound: gl.getParameter(gl.TEXTURE_BINDING_2D) === texture,
        };
      }, version);
    },
  );

  it.each(VERSIONS)(
    "uploads textures and renders to framebuffers in %s",
    async (version) => {
      await compare((type) => {
        const canvas = document.createElement("canvas");
        const gl = canvas.getContext(type) as WebGLRenderingContext;
        const texture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        const data = new Uint8Array([
          255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 0, 255,
        ]);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          2,
          2,
          0,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          data,
        );
        const image = new ImageData(
          new Uint8ClampedArray([10, 20, 30, 128, 40, 50, 60, 255]),
          2,
          1,
        );
        const second = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, second);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          image,
        );
        const framebuffer = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
        const results: Record<string, unknown> = {};
        for (const [name, target] of [
          ["flipped", texture],
          ["image", second],
        ] as const) {
          gl.framebufferTexture2D(
            gl.FRAMEBUFFER,
            gl.COLOR_ATTACHMENT0,
            gl.TEXTURE_2D,
            target,
            0,
          );
          results[`${name}Status`] = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
          const out = new Uint8Array(name === "image" ? 8 : 16);
          gl.readPixels(
            0,
            0,
            2,
            name === "image" ? 1 : 2,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            out,
          );
          results[name] = [...out];
        }
        gl.clearColor(0, 0, 1, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        const cleared = new Uint8Array(4);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, cleared);
        results.cleared = [...cleared];
        results.attachment =
          gl.getFramebufferAttachmentParameter(
            gl.FRAMEBUFFER,
            gl.COLOR_ATTACHMENT0,
            gl.FRAMEBUFFER_ATTACHMENT_OBJECT_NAME,
          ) === second;
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        const back = new Uint8Array(4);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, back);
        results.back = [...back];
        results.error = gl.getError();
        return results;
      }, version);
    },
  );

  it.each(VERSIONS)("applies %s depthRange and clearDepth", async (version) => {
    await compare((type) => {
      const canvas = document.createElement("canvas");
      canvas.width = 4;
      canvas.height = 4;
      const gl = canvas.getContext(type, {
        antialias: false,
        depth: true,
      }) as WebGLRenderingContext;
      const compile = (kind: number, source: string): WebGLShader => {
        const shader = gl.createShader(kind)!;
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        return shader;
      };
      const program = gl.createProgram();
      gl.attachShader(
        program,
        compile(
          gl.VERTEX_SHADER,
          "attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }",
        ),
      );
      gl.attachShader(
        program,
        compile(
          gl.FRAGMENT_SHADER,
          "precision mediump float; uniform vec4 c; void main() { gl_FragColor = c; }",
        ),
      );
      gl.linkProgram(program);
      gl.useProgram(program);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
        gl.STATIC_DRAW,
      );
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      const color = gl.getUniformLocation(program, "c");
      const pixel = new Uint8Array(4);
      const results: Record<string, unknown> = {};
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.depthRange(0.1, 0.1);
      gl.uniform4f(color, 1, 0, 0, 1);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.depthRange(0.9, 0.9);
      gl.uniform4f(color, 0, 0, 1, 1);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.readPixels(1, 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      results.nearer = [...pixel];
      results.range = [...(gl.getParameter(gl.DEPTH_RANGE) as Float32Array)];
      gl.depthRange(0.8, 0.2);
      results.reversed = [
        gl.getError(),
        [...(gl.getParameter(gl.DEPTH_RANGE) as Float32Array)],
      ];
      gl.depthRange(-1, 2);
      results.clamped = [...(gl.getParameter(gl.DEPTH_RANGE) as Float32Array)];
      gl.clearDepth(3);
      results.clearClamped = gl.getParameter(gl.DEPTH_CLEAR_VALUE);
      gl.clearDepth(0.25);
      results.clear = gl.getParameter(gl.DEPTH_CLEAR_VALUE);
      gl.depthRange(0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.depthFunc(gl.LESS);
      gl.uniform4f(color, 0, 1, 0, 1);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.readPixels(1, 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      results.behindClear = [...pixel];
      results.error = gl.getError();
      return results;
    }, version);
  });

  it("runs WebGL 2 vertex arrays, uniform blocks, pixel buffers, and queries", async () => {
    await compare(async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 4;
      canvas.height = 4;
      const gl = canvas.getContext("webgl2")!;
      const program = gl.createProgram();
      const sources = [
        [
          gl.VERTEX_SHADER,
          "#version 300 es\nin vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }",
        ],
        [
          gl.FRAGMENT_SHADER,
          "#version 300 es\nprecision highp float; uniform Colors { vec4 color; }; out vec4 o; void main() { o = color; }",
        ],
      ] as const;
      for (const [kind, source] of sources) {
        const made = gl.createShader(kind)!;
        gl.shaderSource(made, source);
        gl.compileShader(made);
        gl.attachShader(program, made);
      }
      gl.linkProgram(program);
      gl.useProgram(program);
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 3, -1, -1, 3]),
        gl.STATIC_DRAW,
      );
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      const block = gl.getUniformBlockIndex(program, "Colors");
      const ubo = gl.createBuffer();
      gl.bindBuffer(gl.UNIFORM_BUFFER, ubo);
      gl.bufferData(
        gl.UNIFORM_BUFFER,
        new Float32Array([1, 0.5, 0.25, 1]),
        gl.DYNAMIC_DRAW,
      );
      gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, ubo);
      gl.uniformBlockBinding(program, block, 0);
      const query = gl.createQuery();
      gl.beginQuery(gl.ANY_SAMPLES_PASSED, query);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.endQuery(gl.ANY_SAMPLES_PASSED);
      const pack = gl.createBuffer();
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pack);
      gl.bufferData(gl.PIXEL_PACK_BUFFER, 64, gl.STREAM_READ);
      gl.readPixels(0, 0, 4, 4, gl.RGBA, gl.UNSIGNED_BYTE, 0);
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)!;
      gl.finish();
      const early = {
        status: gl.getSyncParameter(sync, gl.SYNC_STATUS) as unknown,
        wait: gl.clientWaitSync(sync, 0, 0),
        available: gl.getQueryParameter(
          query,
          gl.QUERY_RESULT_AVAILABLE,
        ) as unknown,
      };
      const out = new Uint8Array(64);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, out);
      await new Promise((resolve) => setTimeout(resolve, 0));
      const late = {
        status: gl.getSyncParameter(sync, gl.SYNC_STATUS) as unknown,
        wait: gl.clientWaitSync(sync, 0, 0),
        available: gl.getQueryParameter(
          query,
          gl.QUERY_RESULT_AVAILABLE,
        ) as unknown,
        result: gl.getQueryParameter(query, gl.QUERY_RESULT) as unknown,
      };
      return {
        late,
        block,
        blockName: gl.getActiveUniformBlockName(program, block),
        blockSize: gl.getActiveUniformBlockParameter(
          program,
          block,
          gl.UNIFORM_BLOCK_DATA_SIZE,
        ) as unknown,
        indexed: gl.getIndexedParameter(gl.UNIFORM_BUFFER_BINDING, 0) === ubo,
        vaoBound: gl.getParameter(gl.VERTEX_ARRAY_BINDING) === vao,
        isVertexArray: gl.isVertexArray(vao),
        pixels: [...out],
        early,
        isQuery: gl.isQuery(query),
        current: gl.getQuery(gl.ANY_SAMPLES_PASSED, gl.CURRENT_QUERY),
        drawBuffer: gl.getParameter(gl.DRAW_BUFFER0) as unknown,
        readBuffer: gl.getParameter(gl.READ_BUFFER) as unknown,
        error: gl.getError(),
      };
    }, "webgl2");
  });

  it("reads integer framebuffers with Chromium's implementation format", async () => {
    await compare(() => {
      const gl = document.createElement("canvas").getContext("webgl2")!;
      const formats: Array<[string, number, number, number, number]> = [
        ["R8UI", gl.R8UI, gl.RED_INTEGER, gl.UNSIGNED_BYTE, gl.UNSIGNED_INT],
        ["R16UI", gl.R16UI, gl.RED_INTEGER, gl.UNSIGNED_SHORT, gl.UNSIGNED_INT],
        ["R16I", gl.R16I, gl.RED_INTEGER, gl.SHORT, gl.INT],
        [
          "RG16UI",
          gl.RG16UI,
          gl.RG_INTEGER,
          gl.UNSIGNED_SHORT,
          gl.UNSIGNED_INT,
        ],
        ["RGBA8I", gl.RGBA8I, gl.RGBA_INTEGER, gl.BYTE, gl.INT],
        ["R32UI", gl.R32UI, gl.RED_INTEGER, gl.UNSIGNED_INT, gl.UNSIGNED_INT],
      ];
      return formats.map(([name, internal, format, type, wide]) => {
        const framebuffer = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
        const texture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, internal, 2, 2, 0, format, type, null);
        gl.framebufferTexture2D(
          gl.FRAMEBUFFER,
          gl.COLOR_ATTACHMENT0,
          gl.TEXTURE_2D,
          texture,
          0,
        );
        if (wide === gl.INT) gl.clearBufferiv(gl.COLOR, 0, [-7, 2, 3, 4]);
        else gl.clearBufferuiv(gl.COLOR, 0, [201, 2, 3, 4]);
        const implFormat = gl.getParameter(
          gl.IMPLEMENTATION_COLOR_READ_FORMAT,
        ) as number;
        const implType = gl.getParameter(
          gl.IMPLEMENTATION_COLOR_READ_TYPE,
        ) as number;
        const arrays = new Map<
          number,
          new (length: number) => ArrayBufferView & ArrayLike<number>
        >([
          [gl.UNSIGNED_BYTE, Uint8Array],
          [gl.BYTE, Int8Array],
          [gl.UNSIGNED_SHORT, Uint16Array],
          [gl.SHORT, Int16Array],
          [gl.UNSIGNED_INT, Uint32Array],
          [gl.INT, Int32Array],
        ]);
        const View = arrays.get(implType) ?? Uint32Array;
        const pixels = new View(16);
        gl.readPixels(0, 0, 2, 2, implFormat, implType, pixels);
        const implError = gl.getError();
        gl.readPixels(0, 0, 1, 1, format, type, new Uint16Array(4));
        const narrow = gl.getError();
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.deleteFramebuffer(framebuffer);
        gl.deleteTexture(texture);
        return [name, implType, implError, narrow, pixels[0], pixels[1]];
      });
    }, "webgl2");
  });

  it("loses and restores a context with events", async () => {
    await compare(async () => {
      const canvas = document.createElement("canvas");
      const gl = canvas.getContext("webgl")!;
      const lose = gl.getExtension("WEBGL_lose_context")!;
      const events: Array<string> = [];
      const lostEvent = new Promise<void>((resolve) => {
        canvas.addEventListener("webglcontextlost", (event) => {
          events.push(
            `${event.type}:${event instanceof WebGLContextEvent}:${event.cancelable}:${event.isTrusted}`,
          );
          event.preventDefault();
          resolve();
        });
      });
      const restored = new Promise<void>((resolve) => {
        canvas.addEventListener("webglcontextrestored", (event) => {
          events.push(event.type);
          resolve();
        });
      });
      const buffer = gl.createBuffer();
      const program = gl.createProgram();
      lose.loseContext();
      const lost = {
        isLost: gl.isContextLost(),
        errors: [gl.getError(), gl.getError()],
        attributes: gl.getContextAttributes(),
        create: Object.prototype.toString.call(gl.createBuffer()),
        location: gl.getAttribLocation(program, "x"),
        extensions: gl.getSupportedExtensions(),
        size: [gl.drawingBufferWidth, gl.drawingBufferHeight],
      };
      events.push("sync");
      await lostEvent;
      await new Promise((resolve) => setTimeout(resolve, 0));
      lose.restoreContext();
      await restored;
      return {
        lost,
        events,
        restored: gl.isContextLost(),
        oldBuffer: gl.isBuffer(buffer),
        error: gl.getError(),
      };
    }, "webgl");
  });

  it("composites into the canvas for drawImage and toDataURL", async () => {
    await compare(async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 4;
      canvas.height = 4;
      document.body.append(canvas);
      const gl = canvas.getContext("webgl", { preserveDrawingBuffer: true })!;
      gl.clearColor(0, 1, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      const copy = document.createElement("canvas");
      copy.width = 4;
      copy.height = 4;
      const ctx = copy.getContext("2d")!;
      ctx.drawImage(canvas, 0, 0);
      const before = [...ctx.getImageData(0, 0, 1, 1).data];
      await new Promise((resolve) =>
        requestAnimationFrame(() => setTimeout(resolve, 20)),
      );
      const pixel = new Uint8Array(4);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      canvas.remove();
      return {
        before,
        preserved: [...pixel],
        url: canvas.toDataURL().startsWith("data:image/png;base64,"),
      };
    }, "webgl");
  });

  it("reports Safari's version strings and extensions on iOS", () => {
    session.app = render(Canvas);
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2")!;
    Reflect.set(globalThis, "__nativium", { platform: "ios" });
    try {
      expect(gl.getParameter(gl.VERSION)).toBe("WebGL 2.0");
      expect(gl.getParameter(gl.SHADING_LANGUAGE_VERSION)).toBe(
        "WebGL GLSL ES 3.00",
      );
      expect(gl.getSupportedExtensions()).not.toContain(
        "WEBGL_shader_pixel_local_storage",
      );
    } finally {
      Reflect.deleteProperty(globalThis, "__nativium");
    }
  });

  it("keeps Safari's own extensions out of Chrome's list", () => {
    session.app = render(Canvas);
    const gl = document.createElement("canvas").getContext("webgl2")!;
    const supported = gl.getSupportedExtensions() ?? [];
    for (const name of [
      "EXT_render_snorm",
      "EXT_texture_norm16",
      "KHR_parallel_shader_compile",
      "WEBGL_blend_func_extended",
      "WEBGL_provoking_vertex",
    ])
      expect(supported).not.toContain(name);
  });
});
