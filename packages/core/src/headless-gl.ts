import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import type { GLHost } from "./web/parts/webgl/context.ts";
import type { WebGPUHost } from "./web/parts/webgpu/wire.ts";
import type { WebRTCHost } from "./web/parts/webrtc/wire.ts";
import { trackBinding } from "./headless-tracks.ts";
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
  WebGPUHost &
  Omit<WebRTCHost, "webrtcLoad" | "webrtcPoll"> & {
    init: (egl: string, gles: string, platform: number) => boolean;
    webgpuLoad: (path: string) => boolean;
    webrtcLoad: (path: string, deliver: () => void, tracks: number) => number;
    webrtcPoll: (channel: number, out: ArrayBuffer) => number;
  };

const loaded: {
  host: GLHost | null | undefined;
  webgpu: WebGPUHost | null | undefined;
  webrtc: WebRTCHost | null | undefined;
} = { host: undefined, webgpu: undefined, webrtc: undefined };

function addon(): Addon {
  return createRequire(import.meta.url)(
    `@nativium/core-${platform}/nativium-gpu.node`,
  ) as Addon;
}

export function gpuFolder(): string {
  return path.join(os.homedir(), ".cache", "nativium", "gpu", platform);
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
  return path.join(os.homedir(), ".cache", "nativium", "gpu-dawn", platform);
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

export function headlessWebRTC(): WebRTCHost | null {
  if (loaded.webrtc !== undefined) return loaded.webrtc;
  loaded.webrtc = null;
  if (!platform.startsWith("darwin")) return null;
  const library = path.join(
    path.dirname(
      createRequire(import.meta.url).resolve(
        `@nativium/core-${platform}/nativium-gpu.node`,
      ),
    ),
    "libnativium_webrtc.dylib",
  );
  if (!existsSync(library)) return null;
  const native = addon();
  const attached = { channel: 0 };
  loaded.webrtc = {
    webrtcLoad: (deliver) => {
      if (attached.channel === 0)
        attached.channel = native.webrtcLoad(
          library,
          deliver,
          trackBinding.tracksTable(),
        );
      return attached.channel;
    },
    webrtcCall: (op, args, out, data, offset, length) =>
      native.webrtcCall(op, args, out, data, offset, length),
    webrtcPoll: (out) => native.webrtcPoll(attached.channel, out),
    webrtcRelease: (id) => native.webrtcRelease(id),
  };
  return loaded.webrtc;
}
