import { Buffer } from "node:buffer";
import { createHash, sign } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { inflateRawSync } from "node:zlib";

export type Stores = {
  appStoreConnect: string;
  googlePlay: string;
  pollInterval: number;
  pollLimit: number;
};

export const STORES: Stores = {
  appStoreConnect: "https://api.appstoreconnect.apple.com",
  googlePlay: "https://androidpublisher.googleapis.com",
  pollInterval: 15_000,
  pollLimit: 30 * 60_000,
};

type Log = (line: string) => void;

function base64url(data: string | Uint8Array): string {
  return Buffer.from(data).toString("base64url");
}

function jwt(
  algorithm: "ES256" | "RS256",
  key: string,
  header: Record<string, string>,
  claims: Record<string, string | number>,
): string {
  const body = `${base64url(JSON.stringify({ alg: algorithm, typ: "JWT", ...header }))}.${base64url(JSON.stringify(claims))}`;
  const signature = sign(
    "sha256",
    Buffer.from(body),
    algorithm === "ES256" ? { key, dsaEncoding: "ieee-p1363" } : key,
  );
  return `${body}.${base64url(signature)}`;
}

function zipEntry(archive: Buffer, pattern: RegExp): Buffer {
  let end = archive.length - 22;
  while (end >= 0 && archive.readUInt32LE(end) !== 0x06_05_4b_50) end -= 1;
  if (end < 0) throw new Error("the file isn't a ZIP archive");
  let entry = archive.readUInt32LE(end + 16);
  for (let index = 0; index < archive.readUInt16LE(end + 10); index++) {
    const nameLength = archive.readUInt16LE(entry + 28);
    const name = archive.toString("utf8", entry + 46, entry + 46 + nameLength);
    if (pattern.test(name)) {
      const local = archive.readUInt32LE(entry + 42);
      const start =
        local +
        30 +
        archive.readUInt16LE(local + 26) +
        archive.readUInt16LE(local + 28);
      const data = archive.subarray(
        start,
        start + archive.readUInt32LE(entry + 20),
      );
      return archive.readUInt16LE(entry + 10) === 0
        ? data
        : inflateRawSync(data);
    }
    entry +=
      46 +
      nameLength +
      archive.readUInt16LE(entry + 30) +
      archive.readUInt16LE(entry + 32);
  }
  throw new Error(`the archive has no ${String(pattern)}`);
}

type PlistValue =
  | string
  | number
  | boolean
  | null
  | Array<PlistValue>
  | { [key: string]: PlistValue };

function binaryPlist(data: Buffer): PlistValue {
  const trailer = data.length - 32;
  const offsetSize = data[trailer + 6] ?? 1;
  const refSize = data[trailer + 7] ?? 1;
  const table = Number(data.readBigUInt64BE(trailer + 24));
  const read = (at: number, size: number): number => data.readUIntBE(at, size);
  const object = (ref: number): PlistValue => {
    const at = read(table + ref * offsetSize, offsetSize);
    const marker = data[at] ?? 0;
    const kind = marker >> 4;
    let count = marker & 0xf;
    let start = at + 1;
    if (count === 0xf && kind >= 4) {
      const size = 1 << ((data[start] ?? 0) & 0xf);
      count = read(start + 1, size);
      start += 1 + size;
    }
    switch (kind) {
      case 0: {
        return marker === 0x09 ? true : marker === 0x08 ? false : null;
      }
      case 1: {
        return read(start, 1 << count);
      }
      case 5: {
        return data.toString("latin1", start, start + count);
      }
      case 6: {
        return Buffer.from(data.subarray(start, start + count * 2))
          .swap16()
          .toString("utf16le");
      }
      case 0xa: {
        const items: Array<PlistValue> = [];
        for (let index = 0; index < count; index++)
          items.push(object(read(start + index * refSize, refSize)));
        return items;
      }
      case 0xd: {
        const entries: Record<string, PlistValue> = {};
        for (let index = 0; index < count; index++)
          entries[String(object(read(start + index * refSize, refSize)))] =
            object(read(start + (count + index) * refSize, refSize));
        return entries;
      }
      default: {
        return null;
      }
    }
  };
  return object(Number(data.readBigUInt64BE(trailer + 16)));
}

export function ipaInfo(file: string): {
  id: string;
  version: string;
  build: string;
} {
  const data = zipEntry(
    readFileSync(file),
    /^Payload\/[^/]+\.app\/Info\.plist$/,
  );
  const text = data.toString("utf8");
  const value = (key: string): string => {
    const found: unknown = text.startsWith("bplist00")
      ? Reflect.get(binaryPlist(data) as object, key)
      : new RegExp(
          String.raw`<key>${key}</key>\s*<string>([^<]*)</string>`,
        ).exec(text)?.[1];
    if (typeof found !== "string")
      throw new TypeError(`the app's Info.plist has no ${key}`);
    return found;
  };
  return {
    id: value("CFBundleIdentifier"),
    version: value("CFBundleShortVersionString"),
    build: value("CFBundleVersion"),
  };
}

function protoFields(
  data: Uint8Array,
): Array<{ field: number; bytes: Uint8Array }> {
  const fields: Array<{ field: number; bytes: Uint8Array }> = [];
  let at = 0;
  const varint = (): number => {
    let value = 0;
    let shift = 0;
    for (;;) {
      const byte = data[at++] ?? 0;
      value += (byte & 0x7f) * 2 ** shift;
      shift += 7;
      if (byte < 0x80) return value;
    }
  };
  while (at < data.length) {
    const tag = varint();
    const wire = tag & 7;
    switch (wire) {
      case 0: {
        varint();
        break;
      }
      case 1: {
        at += 8;
        break;
      }
      case 5: {
        at += 4;
        break;
      }
      case 2: {
        const length = varint();
        fields.push({
          field: Math.floor(tag / 8),
          bytes: data.subarray(at, at + length),
        });
        at += length;

        break;
      }
      default: {
        throw new Error("the bundle's manifest isn't a protocol buffer");
      }
    }
  }
  return fields;
}

function utf8(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString();
}

export function aabPackage(file: string): string {
  const manifest = zipEntry(
    readFileSync(file),
    /^base\/manifest\/AndroidManifest\.xml$/,
  );
  for (const { field, bytes } of protoFields(manifest)) {
    if (field !== 1) continue;
    for (const attribute of protoFields(bytes)) {
      if (attribute.field !== 4) continue;
      const parts = protoFields(attribute.bytes);
      const name = parts.find((part) => part.field === 2);
      const value = parts.find((part) => part.field === 3);
      if (name != null && value != null && utf8(name.bytes) === "package")
        return utf8(value.bytes);
    }
  }
  throw new Error("the bundle's manifest has no package name");
}

async function request(
  url: string,
  init: RequestInit,
  store: string,
): Promise<unknown> {
  const response = await fetch(url, init);
  const text = await response.text();
  const body: unknown = text === "" ? null : JSON.parse(text);
  if (response.ok) return body;
  const errors = Reflect.get(new Object(body), "errors") as
    | Array<{ detail?: string; title?: string }>
    | undefined;
  const error = Reflect.get(new Object(body), "error") as
    | { message?: string }
    | undefined;
  const detail =
    errors?.map((item) => item.detail ?? item.title).join("; ") ??
    error?.message ??
    text;
  throw new Error(`the ${store} API answered ${response.status}: ${detail}`);
}

type Resource<Attributes> = { id: string; attributes: Attributes };
type UploadOperation = {
  method: string;
  url: string;
  offset: number;
  length: number;
  requestHeaders: Array<{ name: string; value: string }>;
};
type UploadState = {
  state: string;
  errors?: Array<{ code?: string; description?: string }>;
};

export async function submitIos(
  file: string,
  { key, issuer }: { key: string; issuer: string },
  log: Log,
  stores: Stores = STORES,
): Promise<void> {
  const keyId = /^AuthKey_([A-Z0-9]+)\.p8$/.exec(path.basename(key))?.[1];
  if (keyId == null)
    throw new Error(
      "--key takes the App Store Connect API key file as App Store Connect names it, AuthKey_<key ID>.p8",
    );
  const info = ipaInfo(file);
  const now = Math.floor(Date.now() / 1000);
  const token = jwt(
    "ES256",
    readFileSync(key, "utf8"),
    { kid: keyId },
    { iss: issuer, iat: now, exp: now + 1200, aud: "appstoreconnect-v1" },
  );
  const api = async <T>(
    method: string,
    route: string,
    body?: unknown,
  ): Promise<T> =>
    (await request(
      `${stores.appStoreConnect}${route}`,
      {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        ...(body != null && { body: JSON.stringify(body) }),
      },
      "App Store Connect",
    )) as T;
  const apps = await api<{ data: Array<Resource<{ bundleId: string }>> }>(
    "GET",
    `/v1/apps?filter[bundleId]=${encodeURIComponent(info.id)}&fields[apps]=bundleId`,
  );
  const app = apps.data.find((item) => item.attributes.bundleId === info.id);
  if (app == null)
    throw new Error(
      `no app in App Store Connect has the bundle ID ${info.id}; add it under Apps first`,
    );
  const upload = await api<{ data: Resource<UploadState> }>(
    "POST",
    "/v1/buildUploads",
    {
      data: {
        type: "buildUploads",
        attributes: {
          cfBundleShortVersionString: info.version,
          cfBundleVersion: info.build,
          platform: "IOS",
        },
        relationships: { app: { data: { type: "apps", id: app.id } } },
      },
    },
  );
  const ipa = readFileSync(file);
  const reserved = await api<{
    data: Resource<{ uploadOperations: Array<UploadOperation> }>;
  }>("POST", "/v1/buildUploadFiles", {
    data: {
      type: "buildUploadFiles",
      attributes: {
        fileName: path.basename(file),
        fileSize: ipa.length,
        uti: "com.apple.ipa",
        assetType: "ASSET",
      },
      relationships: {
        buildUpload: { data: { type: "buildUploads", id: upload.data.id } },
      },
    },
  });
  log(
    `Uploading ${path.basename(file)} (${info.id} ${info.version} build ${info.build})`,
  );
  for (const operation of reserved.data.attributes.uploadOperations) {
    const response = await fetch(operation.url, {
      method: operation.method,
      headers: Object.fromEntries(
        operation.requestHeaders.map((header) => [header.name, header.value]),
      ),
      body: ipa.subarray(operation.offset, operation.offset + operation.length),
    });
    if (!response.ok)
      throw new Error(
        `the upload server of App Store Connect answered ${response.status} for bytes ${operation.offset} to ${operation.offset + operation.length}`,
      );
  }
  await api("PATCH", `/v1/buildUploadFiles/${reserved.data.id}`, {
    data: {
      type: "buildUploadFiles",
      id: reserved.data.id,
      attributes: {
        uploaded: true,
        sourceFileChecksums: {
          file: {
            hash: createHash("md5").update(ipa).digest("hex"),
            algorithm: "MD5",
          },
        },
      },
    },
  });
  log("Uploaded; App Store Connect is processing the build");
  const deadline = Date.now() + stores.pollLimit;
  for (;;) {
    const { data } = await api<{ data: Resource<{ state: UploadState }> }>(
      "GET",
      `/v1/buildUploads/${upload.data.id}`,
    );
    const { state } = data.attributes;
    if (state.state === "COMPLETE") {
      log(
        `App Store Connect processed ${info.version} build ${info.build}; it shows in TestFlight`,
      );
      return;
    }
    if (state.state === "FAILED")
      throw new Error(
        `the build failed in App Store Connect: ${(state.errors ?? []).map((error) => error.description ?? error.code).join("; ")}`,
      );
    if (Date.now() > deadline) {
      log(
        "App Store Connect is still processing the build; it emails the account holder when it's done",
      );
      return;
    }
    await delay(stores.pollInterval);
  }
}

export async function submitAndroid(
  file: string,
  { key }: { key: string },
  log: Log,
  stores: Stores = STORES,
): Promise<void> {
  const account = JSON.parse(readFileSync(key, "utf8")) as {
    client_email?: string;
    private_key?: string;
    token_uri?: string;
  };
  if (account.client_email == null || account.private_key == null)
    throw new Error(
      "--key takes the JSON key of a Google Cloud service account that has access to the app in Play Console",
    );
  const packageName = aabPackage(file);
  const tokenUri = account.token_uri ?? "https://oauth2.googleapis.com/token";
  const now = Math.floor(Date.now() / 1000);
  const { access_token: accessToken } = (await request(
    tokenUri,
    {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: jwt(
          "RS256",
          account.private_key,
          {},
          {
            iss: account.client_email,
            scope: "https://www.googleapis.com/auth/androidpublisher",
            aud: tokenUri,
            iat: now,
            exp: now + 3600,
          },
        ),
      }),
    },
    "Google OAuth",
  )) as { access_token: string };
  const edits = `/androidpublisher/v3/applications/${packageName}/edits`;
  const api = async <T>(
    method: string,
    route: string,
    init: { body?: BodyInit; type?: string } = {},
  ): Promise<T> =>
    (await request(
      `${stores.googlePlay}${route}`,
      {
        method,
        headers: {
          authorization: `Bearer ${accessToken}`,
          ...(init.type != null && { "content-type": init.type }),
        },
        ...(init.body != null && { body: init.body }),
      },
      "Google Play",
    )) as T;
  const edit = await api<{ id: string }>("POST", edits);
  log(`Uploading ${path.basename(file)} (${packageName})`);
  const { versionCode } = await api<{ versionCode: number }>(
    "POST",
    `/upload${edits}/${edit.id}/bundles?uploadType=media`,
    { body: readFileSync(file), type: "application/octet-stream" },
  );
  const release = async (status: string): Promise<unknown> =>
    api("PUT", `${edits}/${edit.id}/tracks/internal`, {
      body: JSON.stringify({
        track: "internal",
        releases: [{ versionCodes: [String(versionCode)], status }],
      }),
      type: "application/json",
    });
  let status = "completed";
  try {
    await release(status);
  } catch (error) {
    if (!String(error).includes("draft app")) throw error;
    status = "draft";
    await release(status);
  }
  await api("POST", `${edits}/${edit.id}:commit`);
  log(
    status === "draft"
      ? `Google Play holds version code ${versionCode} as a draft on the internal track, because the app has never been published; roll it out in Play Console`
      : `Google Play released version code ${versionCode} on the internal track`,
  );
}

export function artifact(root: string, platform: "ios" | "android"): string {
  const folder = path.join(
    root,
    "dist",
    platform,
    ...(platform === "ios" ? ["device"] : []),
  );
  const extension = platform === "ios" ? ".ipa" : ".aab";
  const found = existsSync(folder)
    ? readdirSync(folder).filter((name) => name.endsWith(extension))
    : [];
  if (found.length !== 1)
    throw new Error(
      found.length === 0
        ? `no ${extension} in ${path.relative(root, folder)}; run nativium build ${platform}${platform === "ios" ? " --team <id>" : ""} first`
        : `${path.relative(root, folder)} has several ${extension} files; name one`,
    );
  return path.join(folder, found[0] ?? "");
}
