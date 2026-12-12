import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import type { GLHost } from "./web/parts/webgl/context.ts";
import type { WebGPUHost } from "./web/parts/webgpu/wire.ts";
import { platform } from "./platform.ts";

const SWIFTSHADER = 4;
const LIBRARIES: Record<string, [string, string]> = {
  darwin: ["libEGL.dylib", "libGLESv2.dylib"],
  linux: ["libEGL.so", "libGLESv2.so"],
  win32: ["libEGL.dll", "libGLESv2.dll"],
};

const DAWN: Record<string, string> = {
  darwin: "libwebgpu_dawn.dylib",
  linux: "libwebgpu_dawn.so",
  win32: "webgpu_dawn.dll",
};

type Addon = GLHost &
  WebGPUHost & {
    init: (egl: string, gles: string, platform: number) => boolean;
    webgpuLoad: (path: string) => boolean;
  };

const loaded: {
  host: GLHost | null | undefined;
  webgpu: WebGPUHost | null | undefined;
} = { host: undefined, webgpu: undefined };

function addon(): Addon {
  return createRequire(import.meta.url)(
    `@sveltenative/core-${platform}/sveltenative-gpu.node`,
  ) as Addon;
}

export function gpuFolder(): string {
  return path.join(os.homedir(), ".cache", "sveltenative", "gpu", platform);
}

export function headlessGL(): GLHost | null {
  if (loaded.host !== undefined) return loaded.host;
  loaded.host = null;
  const names = LIBRARIES[platform.split("-", 1)[0] ?? ""];
  if (names == null) return null;
  const [egl, gles] = names.map((name) => path.join(gpuFolder(), name));
  if (egl == null || gles == null || !existsSync(egl) || !existsSync(gles))
    return null;
  const gl = addon();
  if (!gl.init(egl, gles, SWIFTSHADER)) return null;
  loaded.host = gl;
  return gl;
}

export function dawnFolder(): string {
  return path.join(
    os.homedir(),
    ".cache",
    "sveltenative",
    "gpu-dawn",
    platform,
  );
}

export function headlessWebGPU(): WebGPUHost | null {
  if (loaded.webgpu !== undefined) return loaded.webgpu;
  loaded.webgpu = null;
  const name = DAWN[platform.split("-", 1)[0] ?? ""];
  if (name == null) return null;
  const library = path.join(dawnFolder(), name);
  if (!existsSync(library)) return null;
  const dawn = addon();
  if (!dawn.webgpuLoad(library)) return null;
  loaded.webgpu = dawn;
  return dawn;
}
