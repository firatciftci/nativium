import type { HostEnv } from "#host";
import { host } from "#host";

type Feature = { name?: unknown; value?: unknown };

const FEATURES: Record<
  string,
  { key: "dark" | "reducedMotion"; query: string; on: string; off: string }
> = {
  "prefers-color-scheme": {
    key: "dark",
    query: "(prefers-color-scheme: dark)",
    on: "dark",
    off: "light",
  },
  "prefers-reduced-motion": {
    key: "reducedMotion",
    query: "(prefers-reduced-motion: reduce)",
    on: "reduce",
    off: "no-preference",
  },
};

export class Emulation {
  private readonly original = new Map<"dark" | "reducedMotion", boolean>();

  command(method: string, params: Record<string, unknown>): object | undefined {
    if (method !== "setEmulatedMedia") return undefined;
    const native = host();
    if (native.setEnv == null) return {};
    const requested = new Map<string, string>();
    const features = Array.isArray(params.features)
      ? (params.features as Array<Feature>)
      : [];
    for (const { name, value } of features)
      if (typeof name === "string" && typeof value === "string")
        requested.set(name, value);
    const env: HostEnv = {};
    for (const [name, { key, query, on, off }] of Object.entries(FEATURES)) {
      const value = requested.get(name) ?? "";
      const original = this.original.get(key);
      if (value === on || value === off) {
        this.original.set(key, original ?? matchMedia(query).matches);
        env[key] = value === on;
      } else if (original != null) {
        env[key] = original;
        this.original.delete(key);
      }
    }
    if (Object.keys(env).length > 0) native.setEnv(env);
    return {};
  }
}
