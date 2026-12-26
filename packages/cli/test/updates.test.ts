import type { Server } from "node:http";
import { binding } from "@nativium/core/internal/binding";
import { byCodeUnit } from "@nativium/core/internal/output";
import { Buffer } from "node:buffer";
import { spawnSync } from "node:child_process";
import { sign } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { afterAll, expect, it, vi } from "vitest";
import type { Shell } from "#build";
import type { Linked } from "#link";
import type { BundleManifest, Updates } from "#updates";
import { androidNeeds, androidProject, appManifest } from "#android";
import { bundleApp, describeBundle, update } from "#build";
import { host } from "#hosts";
import { iosNeeds, iosProject } from "#ios";
import { link } from "#link";
import {
  BUNDLE_MANIFEST,
  checkSequence,
  checkSize,
  needsOf,
  publicKeyOf,
  publishUpdate,
  signerOf,
  updatesOf,
} from "#updates";
import { newKey, updateKeys } from "./update-key.ts";

const { updatesRun } = binding as { updatesRun: (request: string) => string };

const ROOT = fileURLToPath(
  new URL("fixtures/capabilities/updates", import.meta.url),
);
const CLI = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const KEYS = updateKeys();
const out = mkdtempSync(path.join(tmpdir(), "sn-updates-"));
const app = await bundleApp(ROOT, {
  outDir: path.join(out, "build"),
  hasBytecode: false,
  platform: "ios",
  sequence: 100,
});
describeBundle(app, "ios");
const updates = app.updates ?? { url: "", publicKeys: [], channel: "" };

afterAll(() => {
  rmSync(out, { recursive: true, force: true });
});

function manifestOf(directory: string): BundleManifest {
  return JSON.parse(
    readFileSync(path.join(directory, BUNDLE_MANIFEST), "utf8"),
  ) as BundleManifest;
}

type Answer = {
  error?: { name: string; message: string };
  manifest: string;
  signature: string;
  files: Array<{ path: string; hash: string }>;
  id: string;
} | null;

function installs(
  change: Partial<BundleManifest>,
  { key = KEYS[0], root }: { key?: string; root: string },
): Answer {
  const bundle = path.join(root, "bundle");
  const served = path.join(root, "served");
  mkdirSync(bundle, { recursive: true });
  writeFileSync(path.join(bundle, "main.hbc"), "updated");
  const manifest = {
    ...manifestOf(app.bundle),
    sequence: 200,
    files: {},
    ...change,
  };
  writeFileSync(path.join(bundle, BUNDLE_MANIFEST), JSON.stringify(manifest));
  publishUpdate(
    bundle,
    { ...updates, publicKeys: [publicKeyOf(key)] },
    key,
    served,
  );
  const ask = (op: string, more: Record<string, unknown>): Answer =>
    JSON.parse(
      updatesRun(
        JSON.stringify({
          op,
          root: path.join(root, "phone"),
          embedded: readFileSync(
            path.join(app.bundle, BUNDLE_MANIFEST),
            "utf8",
          ),
          keys: updates.publicKeys,
          ...more,
        }),
      ),
    ) as Answer;
  const opened = ask("open", {
    envelope: readFileSync(
      path.join(served, `${manifest.platform}.json`),
      "utf8",
    ),
  });
  if (opened == null) throw new Error("the envelope didn't open");
  const update = {
    manifest: opened.manifest,
    key: signerOf(opened, updates.publicKeys),
  };
  const plan = ask("accept", update);
  if (plan == null || plan.error != null) return plan;
  for (const file of plan.files)
    copyFileSync(path.join(served, "files", file.hash), file.path);
  return ask("finish", update);
}

function phone(): { root: string } {
  return { root: mkdtempSync(path.join(out, "phone-")) };
}

it("describes the bundle it builds with each file's hash and size and what the app needs", () => {
  const manifest = manifestOf(app.bundle);
  expect(manifest).toMatchObject({
    app: app.id,
    platform: "ios",
    channel: "production",
    sequence: 100,
  });
  expect(manifest.needs).toEqual(
    expect.arrayContaining([
      expect.stringMatching(/^engine:[0-9a-f]{64}$/),
      "bytecode:none",
    ]),
  );
  const files = Object.keys(manifest.files);
  expect(files.length).toBeGreaterThan(0);
  expect(files).not.toContain("main.js");
  expect(files).not.toContain(BUNDLE_MANIFEST);
  expect(
    readFileSync(path.join(app.bundle, "main.js"), "utf8").trimEnd(),
  ).toMatch(/globalThis\[Symbol\.for\("nativium\.started"\)\]\?\.\(\);$/);
  expect(updates.url).toBe("http://localhost:8765/");
  expect(updates.publicKeys).toEqual(KEYS.map((key) => publicKeyOf(key)));
  expect(appManifest(app)).toContain('android:name="dev.nativium.updates"');
});

function linked(name: string, result: string): Linked {
  const root = mkdtempSync(path.join(out, "linked-"));
  const files = {
    "package.json": JSON.stringify({ name }),
    "src/clock.native.ts": `import { defineModule } from "@nativium/core/native";\nexport interface Clock { now(): ${result} }\nexport default defineModule<Clock>("Clock", { ios: "ClockModule", android: "ClockModule" });\n`,
    "ios/.keep": "",
    "android/.keep": "",
  };
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  return link(root, {
    config: { native: { android: { namespace: "dev.example" } } },
    capabilities: { families: {}, linked: [], specs: [] },
  });
}

function settingsOf(
  shell: Partial<Shell>,
  platform: "ios" | "android",
): Array<string> {
  const built = { ...app, ...shell };
  return platform === "ios"
    ? iosNeeds(built, iosProject(built, host("ios"), "/project"))
    : androidNeeds(built, androidProject(built));
}

it("needs the native code, API families, and permissions that the app links", () => {
  const base = linked("todos", "number");
  const of = (it: Linked, platform: "ios" | "android" = "ios"): Array<string> =>
    needsOf(app.bundle, it, settingsOf({ linked: it }, platform));
  const needs = of(base);
  expect(of(linked("todos", "number"))).toEqual(needs);
  expect(of(linked("todos", "string"))).not.toEqual(needs);
  expect(of(linked("tasks", "number"))).not.toEqual(needs);
  const more: Linked = {
    ...base,
    families: ["webrtc"],
    ios: {
      ...base.ios,
      info: { NSCameraUsageDescription: "Scan a code", CFBundleName: "Todos" },
      entitlements: { "aps-environment": "production" },
    },
    android: {
      ...base.android,
      manifest: {
        permissions: [
          "android.permission.CAMERA",
          { name: "android.permission.READ_CONTACTS", maxSdkVersion: 36 },
        ],
      },
      blockedPermissions: ["android.permission.READ_CONTACTS"],
    },
  };
  expect(of(more).filter((need) => !needs.includes(need))).toEqual([
    "entitlement:aps-environment",
    "family:webrtc",
    "purpose:NSCameraUsageDescription",
  ]);
  expect(of(more, "android").filter((need) => !needs.includes(need))).toEqual([
    "family:webrtc",
    "permission:android.permission.CAMERA",
  ]);
});

it("publishes one signed file that an app installs", () => {
  const target = path.join(out, "update");
  const manifest = publishUpdate(app.bundle, updates, KEYS[1], target);
  const envelope = JSON.parse(
    readFileSync(path.join(target, "ios.json"), "utf8"),
  ) as { format: number; manifest: string; signature: string };
  expect(envelope.format).toBe(1);
  expect(JSON.parse(envelope.manifest)).toEqual(manifest);
  expect(existsSync(path.join(target, "manifest.sig"))).toBe(false);
  expect(signerOf(envelope, updates.publicKeys)).toBe(1);
  const spaced = envelope.manifest.replace("{", "{ ");
  expect(signerOf({ ...envelope, manifest: spaced }, updates.publicKeys)).toBe(
    -1,
  );
  const bare = sign("sha256", Buffer.from(envelope.manifest), KEYS[1]);
  expect(
    signerOf(
      { ...envelope, signature: bare.toString("base64") },
      updates.publicKeys,
    ),
  ).toBe(-1);
  for (const [file, { hash, size }] of Object.entries(manifest.files)) {
    const bytes = readFileSync(path.join(target, "files", hash));
    expect(bytes.byteLength).toBe(size);
    expect(bytes).toEqual(readFileSync(path.join(app.bundle, file)));
  }
  const root = phone();
  expect(installs({}, root)?.id).toMatch(/^[0-9a-f]{64}$/);
  expect(installs({ sequence: 199 }, root)).toBeNull();
  expect(installs({ sequence: 201 }, root)?.id).toMatch(/^[0-9a-f]{64}$/);
});

it("builds updates that an app with other native code, or another app, refuses", () => {
  const refusal = (change: Partial<BundleManifest>): string | undefined =>
    installs(change, phone())?.error?.name;
  expect(
    refusal({ needs: [...manifestOf(app.bundle).needs, "family:media"] }),
  ).toBe("NotSupportedError");
  expect(refusal({ app: "com.example.other" })).toBe("SecurityError");
  expect(refusal({ platform: "android" })).toBe("SecurityError");
  expect(refusal({ channel: "beta" })).toBe("SecurityError");
  expect(installs({}, { ...phone(), key: newKey() })?.error?.name).toBe(
    "SecurityError",
  );
});

it("refuses keys and files that no app could accept", () => {
  const target = path.join(out, "other");
  expect(() => publishUpdate(app.bundle, updates, newKey(), target)).toThrow(
    /doesn't match/,
  );
  expect(() => publishUpdate(app.bundle, null, KEYS[0], target)).toThrow(
    /no updates config/,
  );
  const [first = ""] = updates.publicKeys;
  const url = "https://updates.example.com";
  const named =
    (publicKeys: Array<string>): (() => Updates | null) =>
    () =>
      updatesOf({ url, publicKeys });
  expect(named([first])()?.channel).toBe("production");
  expect(named([])).toThrow(/has no key/);
  expect(named([first, "MFkw"])).toThrow(/publicKeys\[1\]/);
  expect(named([first, first])).toThrow(/repeats a key/);
  const manifest = manifestOf(app.bundle);
  const file = { hash: "", size: 200 * 1024 ** 2 };
  expect(() => {
    checkSize({ ...manifest, files: { a: { ...file, size: 2 * file.size } } });
  }).toThrow(/256 MiB/);
  expect(() => {
    checkSize({
      ...manifest,
      files: { a: file, b: file, c: file, d: file, e: file, f: file },
    });
  }).toThrow(/1 GiB/);
});

it("needs what a config hook adds to the project, and nothing it takes away", () => {
  const hooks: Shell["hooks"] = {
    ios: ({ plists }) => {
      plists[app.product] = {
        info: { NSContactsUsageDescription: "Finds your friends" },
        entitlements: { "com.apple.developer.healthkit": true },
      };
    },
    android: ({ manifest }) => {
      manifest.permissions = ["android.permission.NFC"];
    },
  };
  expect(settingsOf({ hooks }, "ios")).toEqual([
    "purpose:NSContactsUsageDescription",
    "entitlement:com.apple.developer.healthkit",
  ]);
  expect(settingsOf({ hooks }, "android")).toEqual([
    "permission:android.permission.NFC",
  ]);
  const { needs } = manifestOf(app.bundle);
  describeBundle({ ...app, hooks }, "ios");
  const changed = manifestOf(app.bundle).needs;
  describeBundle(app, "ios");
  expect(changed).toEqual(
    [
      ...needs.filter((need) => !/^(?:purpose|entitlement):/.test(need)),
      ...settingsOf({ hooks }, "ios"),
    ].toSorted(byCodeUnit),
  );
});

it("describes the same bundle on a computer that sorts in Lithuanian", async () => {
  const lithuanian = new Intl.Collator("lt");
  const compare = vi
    .spyOn(String.prototype, "localeCompare")
    .mockImplementation(function (this: string, other: string) {
      return lithuanian.compare(this, other);
    });
  try {
    expect("y".localeCompare("k")).toBeLessThan(0);
    const other = await bundleApp(ROOT, {
      outDir: path.join(out, "lithuanian"),
      hasBytecode: false,
      platform: "ios",
      sequence: 100,
    });
    describeBundle(other, "ios");
    const { created: _, ...manifest } = manifestOf(other.bundle);
    const { created: __, ...expected } = manifestOf(app.bundle);
    expect(JSON.stringify(manifest)).toBe(JSON.stringify(expected));
  } finally {
    compare.mockRestore();
  }
});

it("keeps the driver out of an update", () => {
  const { status, stderr } = spawnSync(
    process.execPath,
    [CLI, "update", "--key", "key.pem", "--driver"],
    { cwd: ROOT, encoding: "utf8" },
  );
  expect(status).not.toBe(0);
  expect(stderr).toContain("leave out --driver");
});

function published(
  folder: string,
  platform: "ios" | "android",
): BundleManifest {
  const { manifest } = JSON.parse(
    readFileSync(path.join(folder, `${platform}.json`), "utf8"),
  ) as { manifest: string };
  return JSON.parse(manifest) as BundleManifest;
}

it("builds an update for each platform from what that platform's store build has", async () => {
  const outDir = path.join(out, "both");
  const options = { hasBytecode: false, outDir, sequence: "300" };
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const folder = await update(ROOT, KEYS[0], {
    ...options,
    platform: undefined,
  });
  for (const platform of ["ios", "android"] as const) {
    const store = await bundleApp(ROOT, {
      outDir: path.join(out, `store-${platform}`),
      hasBytecode: false,
      platform,
    });
    describeBundle(store, platform);
    const manifest = published(folder, platform);
    expect(manifest).toMatchObject({ platform, sequence: 300 });
    expect(manifest.needs).toEqual(manifestOf(store.bundle).needs);
    expect(manifest.files).toEqual(manifestOf(store.bundle).files);
    expect(manifest.needs.includes("family:webrtc")).toBe(
      platform === "android",
    );
    for (const { hash } of Object.values(manifest.files))
      expect(existsSync(path.join(folder, "files", hash))).toBe(true);
  }
  const files = (["ios", "android"] as const).map((platform) =>
    Object.keys(published(folder, platform).files),
  );
  expect(files[0]).not.toContain("intl/android.gaps");
  expect(files[1]).not.toContain("intl/ios.gaps");
  await update(ROOT, KEYS[0], { ...options, platform: "android" });
  expect(new Set(readdirSync(folder))).toEqual(
    new Set(["android.json", "files"]),
  );
  await expect(
    update(ROOT, KEYS[0], { ...options, platform: "web" }),
  ).rejects.toThrow("usage: nativium update [ios|android] --key <file>");
  warn.mockRestore();
}, 120_000);

async function serving(
  answer: { status: number; date: number; age?: number; body?: string },
  run: (url: string) => Promise<void>,
): Promise<void> {
  const server: Server = createServer((_, response) => {
    response.writeHead(answer.status, {
      date: new Date(answer.date * 1000).toUTCString(),
      age: String(answer.age ?? 0),
    });
    response.end(answer.body);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  const port = typeof address === "object" ? address?.port : null;
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    server.close();
  }
}

it("stops at a number that would shut out later updates or never install", async () => {
  const now = 1_800_000_000;
  const day = 86_400;
  const check = async (
    url: string,
    sequence: number,
    {
      isSet = false,
      signer = 0,
    }: { isSet?: boolean; signer?: number | null } = {},
  ): Promise<void> =>
    checkSequence(
      { ...updates, url },
      { app: app.id, platform: "ios", sequence },
      { isSet, signer },
    );

  await serving({ status: 404, date: now }, async (url) => {
    await check(url, now);
    await expect(check(url, now + day + 60)).rejects.toThrow(/day ahead/);
    await check(url, now + day + 60, { isSet: true });
  });

  const target = path.join(out, "published");
  publishUpdate(app.bundle, updates, KEYS[0], target);
  const body = readFileSync(path.join(target, "ios.json"), "utf8");
  await serving({ status: 200, date: now, body }, async (url) => {
    await expect(check(url, 100, { isSet: true })).rejects.toThrow(
      /has the number 100/,
    );
    await expect(check(url, 99, { signer: null })).rejects.toThrow(/never/);
    await check(url, 101, { isSet: true });
    await check(url, 50, { isSet: true, signer: 1 });
  });
  await serving(
    { status: 200, date: now - 3 * day, age: 3 * day },
    async (url) => check(url, now),
  );
  publishUpdate(app.bundle, updates, KEYS[1], target);
  const later = readFileSync(path.join(target, "ios.json"), "utf8");
  await serving({ status: 200, date: now, body: later }, async (url) => {
    await expect(check(url, 101, { isSet: true })).rejects.toThrow(
      /no longer accepts publicKeys\[0\]/,
    );
    await check(url, 101, { isSet: true, signer: 1 });
    await check(url, 101, { isSet: true, signer: null });
  });

  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  await serving({ status: 503, date: now }, async (url) => {
    await expect(check(url, now)).rejects.toThrow(/didn't answer/);
    expect(warn).not.toHaveBeenCalled();
    await check(url, now, { isSet: true });
    await check(url, now, { signer: null });
    expect(warn).toHaveBeenCalledTimes(2);
  });
  warn.mockRestore();
});
