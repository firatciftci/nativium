<script lang="ts">
  import type { Attachment } from "svelte/attachments";
  import {
    BarController,
    BarElement,
    CategoryScale,
    Chart,
    Legend,
    LinearScale,
    LineController,
    LineElement,
    PointElement,
    Tooltip,
  } from "chart.js";
  import SignaturePad from "signature_pad";
  import Button from "#lib/components/ui/button.svelte";

  Chart.register(
    BarController,
    BarElement,
    CategoryScale,
    Legend,
    LinearScale,
    LineController,
    LineElement,
    PointElement,
    Tooltip,
  );

  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun"];

  let chart: Chart | null = null;
  let pad: SignaturePad | null = null;
  let strokes = $state(0);
  let image = $state("");
  let webgl = $state("pending");
  let webgpu = $state("pending");

  const VERTEX = `#version 300 es
in vec2 position;
in vec3 color;
out vec3 tint;
void main() {
  tint = color;
  gl_Position = vec4(position, 0.0, 1.0);
}`;
  const FRAGMENT = `#version 300 es
precision mediump float;
in vec3 tint;
out vec4 result;
void main() {
  result = vec4(tint, 1.0);
}`;

  function compile(
    gl: WebGL2RenderingContext,
    type: number,
    source: string,
  ): WebGLShader | null {
    const shader = gl.createShader(type);
    if (shader == null) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    return shader;
  }

  const triangle: Attachment<HTMLCanvasElement> = (canvas) => {
    canvas.width = 160;
    canvas.height = 120;
    const gl = canvas.getContext("webgl2");
    if (gl == null) {
      webgl = "no WebGL 2";
      return;
    }
    const program = gl.createProgram();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, VERTEX],
      [gl.FRAGMENT_SHADER, FRAGMENT],
    ] as const) {
      const shader = compile(gl, type, source);
      if (shader != null) gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([
        0, 0.8, 1, 0, 0, -0.8, -0.8, 0, 1, 0, 0.8, -0.8, 0, 0, 1,
      ]),
      gl.STATIC_DRAW,
    );
    const position = gl.getAttribLocation(program, "position");
    const color = gl.getAttribLocation(program, "color");
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(color);
    gl.vertexAttribPointer(color, 3, gl.FLOAT, false, 20, 8);
    gl.clearColor(0.1, 0.1, 0.2, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const pixel = new Uint8Array(4);
    gl.readPixels(80, 50, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    const linked = gl.getProgramParameter(program, gl.LINK_STATUS) === true;
    webgl = `${linked ? "linked" : "unlinked"} ${pixel.join(",")}`;
  };

  const SHADER = `struct Out {
  @builtin(position) position: vec4f,
  @location(0) color: vec3f,
}
@vertex fn vs(@builtin(vertex_index) i: u32) -> Out {
  let points = array(vec2f(0, 0.8), vec2f(-0.8, -0.8), vec2f(0.8, -0.8));
  let colors = array(vec3f(1, 0, 0), vec3f(0, 1, 0), vec3f(0, 0, 1));
  return Out(vec4f(points[i], 0, 1), colors[i]);
}
@fragment fn fs(input: Out) -> @location(0) vec4f {
  return vec4f(input.color, 1);
}`;

  async function render(canvas: HTMLCanvasElement): Promise<string> {
    const adapter = await navigator.gpu.requestAdapter();
    const context = canvas.getContext("webgpu") as GPUCanvasContext | null;
    if (adapter == null || context == null) return "no WebGPU";
    const device = await adapter.requestDevice();
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device, format, usage: 0x10 | 0x1 });
    const module = device.createShaderModule({ code: SHADER });
    const pipeline = device.createRenderPipeline({
      layout: "auto",
      vertex: { module },
      fragment: { module, targets: [{ format }] },
    });
    const texture = context.getCurrentTexture();
    const readback = device.createBuffer({ size: 4, usage: 0x8 | 0x1 });
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: texture.createView(),
          loadOp: "clear",
          storeOp: "store",
          clearValue: { r: 0.1, g: 0.1, b: 0.2, a: 1 },
        },
      ],
    });
    pass.setPipeline(pipeline);
    pass.draw(3);
    pass.end();
    encoder.copyTextureToBuffer(
      { texture, origin: { x: 80, y: 69 } },
      { buffer: readback, bytesPerRow: 256 },
      { width: 1, height: 1 },
    );
    device.queue.submit([encoder.finish()]);
    await readback.mapAsync(1);
    const [first = 0, green = 0, third = 0, alpha = 0] = new Uint8Array(
      readback.getMappedRange(),
    );
    const [red, blue] =
      format === "bgra8unorm" ? [third, first] : [first, third];
    return `rendered ${[red, green, blue, alpha].join(",")}`;
  }

  const gpuTriangle: Attachment<HTMLCanvasElement> = (canvas) => {
    canvas.width = 160;
    canvas.height = 120;
    render(canvas).then(
      (result) => {
        webgpu = result;
      },
      (error: unknown) => {
        webgpu = String(error);
      },
    );
  };

  function series(): Array<number> {
    return MONTHS.map(() => Math.round(20 + Math.random() * 80));
  }

  const plot: Attachment<HTMLCanvasElement> = (canvas) => {
    chart = new Chart(canvas, {
      type: "bar",
      data: {
        labels: MONTHS,
        datasets: [
          {
            type: "bar",
            label: "Visits",
            data: series(),
            backgroundColor: "#6366f1",
          },
          {
            type: "line",
            label: "Signups",
            data: series(),
            borderColor: "#f97316",
            tension: 0.4,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 600 },
      },
    });
    return () => {
      chart?.destroy();
      chart = null;
    };
  };

  const draw: Attachment<HTMLCanvasElement> = (canvas) => {
    const ratio = Math.max(window.devicePixelRatio, 1);
    canvas.width = canvas.offsetWidth * ratio;
    canvas.height = canvas.offsetHeight * ratio;
    canvas.getContext("2d")?.scale(ratio, ratio);
    pad = new SignaturePad(canvas, { penColor: "#1e293b" });
    pad.addEventListener("endStroke", () => {
      strokes = pad?.toData().length ?? 0;
    });
    return () => {
      pad?.off();
      pad = null;
    };
  };

  function shuffle(): void {
    if (chart == null) return;
    for (const dataset of chart.data.datasets) dataset.data = series();
    chart.update();
  }

  function clear(): void {
    pad?.clear();
    strokes = 0;
    image = "";
  }

  function save(): void {
    image = pad?.toDataURL() ?? "";
  }
</script>

<section
  class="graphics flex flex-col gap-3 rounded-lg border border-border p-4"
>
  <h2 class="font-medium">Canvas</h2>
  <div class="h-56">
    <canvas class="graphics-chart" {@attach plot}></canvas>
  </div>
  <Button variant="outline" onclick={shuffle}>Shuffle the data</Button>
  <canvas
    class="graphics-pad h-40 w-full rounded-md border border-border bg-white"
    {@attach draw}
  ></canvas>
  <div class="flex items-center gap-2">
    <Button variant="outline" onclick={clear}>Clear</Button>
    <Button variant="outline" onclick={save}>Save as PNG</Button>
    <span class="graphics-strokes text-sm text-muted-foreground"
      >{strokes} strokes</span
    >
  </div>
  <canvas
    class="graphics-webgl h-30 w-40 self-start rounded-md"
    {@attach triangle}
  ></canvas>
  <span class="graphics-webgl-status text-sm text-muted-foreground"
    >{webgl}</span
  >
  <canvas
    class="graphics-webgpu h-30 w-40 self-start rounded-md"
    {@attach gpuTriangle}
  ></canvas>
  <span class="graphics-webgpu-status text-sm text-muted-foreground"
    >{webgpu}</span
  >
  {#if image !== ""}
    <img
      class="saved h-20 self-start rounded-md border border-border"
      src={image}
      alt="Saved drawing"
    />
  {/if}
</section>
