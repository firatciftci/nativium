import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Buffer } from "node:buffer";
import { createHash, generateKeyPairSync, verify } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { deflateRawSync } from "node:zlib";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Stores } from "#submit";
import { aabPackage, ipaInfo, submitAndroid, submitIos } from "#submit";

type Call = {
  method: string;
  url: string;
  headers: IncomingMessage["headers"];
  body: Buffer;
};
type Reply = { status?: number; body?: unknown };

const folder = mkdtempSync(path.join(tmpdir(), "nativium-submit-"));
const calls: Array<Call> = [];
const mock: { route: (call: Call) => Reply; origin: string } = {
  route: () => ({ status: 404 }),
  origin: "",
};
const server = createServer(
  (request: IncomingMessage, response: ServerResponse) => {
    const chunks: Array<Buffer> = [];
    request.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
    });
    request.on("end", () => {
      const call = {
        method: request.method ?? "",
        url: request.url ?? "",
        headers: request.headers,
        body: Buffer.concat(chunks),
      };
      calls.push(call);
      const reply = mock.route(call);
      response.writeHead(reply.status ?? 200, {
        "content-type": "application/json",
      });
      response.end(reply.body == null ? "" : JSON.stringify(reply.body));
    });
  },
);

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  mock.origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
  rmSync(folder, { recursive: true, force: true });
});

function stores(): Stores {
  return {
    appStoreConnect: `${mock.origin}/asc`,
    googlePlay: `${mock.origin}/play`,
    pollInterval: 0,
    pollLimit: 60_000,
  };
}

function zip(entries: Record<string, Buffer>): Buffer {
  const locals: Array<Buffer> = [];
  const centrals: Array<Buffer> = [];
  let offset = 0;
  for (const [name, data] of Object.entries(entries)) {
    const packed = deflateRawSync(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04_03_4b_50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(Buffer.byteLength(name), 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02_01_4b_50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(Buffer.byteLength(name), 28);
    central.writeUInt32LE(offset, 42);
    const header = Buffer.concat([local, Buffer.from(name)]);
    locals.push(header, packed);
    centrals.push(central, Buffer.from(name));
    offset += header.length + packed.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06_05_4b_50, 0);
  end.writeUInt16LE(Object.keys(entries).length, 8);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

function binaryPlist(values: Record<string, string>): Buffer {
  const strings = [...Object.keys(values), ...Object.values(values)];
  const objects = [
    Buffer.from([
      0xd0 | (strings.length / 2),
      ...strings.map((_, index) => index + 1),
    ]),
    ...strings.map((text) =>
      Buffer.concat([
        Buffer.from(
          text.length < 15 ? [0x50 | text.length] : [0x5f, 0x10, text.length],
        ),
        Buffer.from(text, "latin1"),
      ]),
    ),
  ];
  const offsets: Array<number> = [];
  let at = 8;
  for (const object of objects) {
    offsets.push(at);
    at += object.length;
  }
  const trailer = Buffer.alloc(32);
  trailer[6] = 1;
  trailer[7] = 1;
  trailer.writeBigUInt64BE(BigInt(objects.length), 8);
  trailer.writeBigUInt64BE(0n, 16);
  trailer.writeBigUInt64BE(BigInt(at), 24);
  return Buffer.concat([
    Buffer.from("bplist00"),
    ...objects,
    Buffer.from(offsets),
    trailer,
  ]);
}

function proto(field: number, ...parts: Array<Buffer | string>): Buffer {
  const body = Buffer.concat(parts.map((part) => Buffer.from(part)));
  return Buffer.concat([Buffer.from([(field << 3) | 2, body.length]), body]);
}

function payload(token: string): Record<string, unknown> {
  const [, body = ""] = token.split(".", 2);
  return JSON.parse(Buffer.from(body, "base64url").toString()) as Record<
    string,
    unknown
  >;
}

it("reads the bundle ID and versions from an .ipa and the package from an .aab", () => {
  const ipa = path.join(folder, "Todos.ipa");
  writeFileSync(
    ipa,
    zip({
      "Payload/Todos.app/Todos": Buffer.from("binary"),
      "Payload/Todos.app/Info.plist": binaryPlist({
        CFBundleIdentifier: "com.example.todos",
        CFBundleShortVersionString: "1.2.0",
        CFBundleVersion: "1002000",
      }),
    }),
  );
  expect(ipaInfo(ipa)).toEqual({
    id: "com.example.todos",
    version: "1.2.0",
    build: "1002000",
  });
  const xml = path.join(folder, "Xml.ipa");
  writeFileSync(
    xml,
    zip({
      "Payload/Xml.app/Info.plist": Buffer.from(
        '<?xml version="1.0"?><plist><dict><key>CFBundleIdentifier</key><string>com.example.xml</string><key>CFBundleShortVersionString</key><string>2.0</string><key>CFBundleVersion</key><string>7</string></dict></plist>',
      ),
    }),
  );
  expect(ipaInfo(xml)).toEqual({
    id: "com.example.xml",
    version: "2.0",
    build: "7",
  });
  const aab = path.join(folder, "Todos.aab");
  writeFileSync(
    aab,
    zip({
      "base/dex/classes.dex": Buffer.from("dex"),
      "base/manifest/AndroidManifest.xml": proto(
        1,
        proto(3, "manifest"),
        proto(
          4,
          proto(1, "http://schemas.android.com/apk/res/android"),
          proto(2, "versionCode"),
          proto(3, "1002000"),
        ),
        proto(4, proto(2, "package"), proto(3, "com.example.todos")),
      ),
    }),
  );
  expect(aabPackage(aab)).toBe("com.example.todos");
});

it("uploads an .ipa through App Store Connect's build upload API", async () => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", {
    namedCurve: "P-256",
  });
  const key = path.join(folder, "AuthKey_ABC123DEF4.p8");
  writeFileSync(key, privateKey.export({ type: "pkcs8", format: "pem" }));
  const ipa = path.join(folder, "Todos.ipa");
  const bytes = zip({
    "Payload/Todos.app/Info.plist": binaryPlist({
      CFBundleIdentifier: "com.example.todos",
      CFBundleShortVersionString: "1.2.0",
      CFBundleVersion: "1002000",
    }),
    "Payload/Todos.app/Todos": Buffer.alloc(3000, 7),
  });
  writeFileSync(ipa, bytes);
  const half = Math.floor(bytes.length / 2);
  let polls = 0;
  calls.length = 0;
  mock.route = (call) => {
    if (call.url.startsWith("/asc/v1/apps?"))
      return {
        body: {
          data: [
            {
              type: "apps",
              id: "6740000001",
              attributes: { bundleId: "com.example.todos" },
            },
          ],
        },
      };
    if (call.method === "POST" && call.url === "/asc/v1/buildUploads")
      return {
        status: 201,
        body: {
          data: {
            type: "buildUploads",
            id: "upload-1",
            attributes: { state: { state: "AWAITING_UPLOAD" } },
          },
        },
      };
    if (call.method === "POST" && call.url === "/asc/v1/buildUploadFiles")
      return {
        status: 201,
        body: {
          data: {
            type: "buildUploadFiles",
            id: "file-1",
            attributes: {
              fileName: "Todos.ipa",
              fileSize: bytes.length,
              uti: "com.apple.ipa",
              assetType: "ASSET",
              uploadOperations: [
                {
                  method: "PUT",
                  url: `${mock.origin}/part/1`,
                  offset: 0,
                  length: half,
                  requestHeaders: [
                    { name: "Content-Type", value: "application/octet-stream" },
                  ],
                },
                {
                  method: "PUT",
                  url: `${mock.origin}/part/2`,
                  offset: half,
                  length: bytes.length - half,
                  requestHeaders: [
                    { name: "Content-Type", value: "application/octet-stream" },
                  ],
                },
              ],
            },
          },
        },
      };
    if (call.url.startsWith("/part/")) return {};
    if (
      call.method === "PATCH" &&
      call.url === "/asc/v1/buildUploadFiles/file-1"
    )
      return {
        body: {
          data: {
            type: "buildUploadFiles",
            id: "file-1",
            attributes: { uploaded: true },
          },
        },
      };
    if (call.method === "GET" && call.url === "/asc/v1/buildUploads/upload-1") {
      polls += 1;
      return {
        body: {
          data: {
            type: "buildUploads",
            id: "upload-1",
            attributes: {
              state: { state: polls < 2 ? "PROCESSING" : "COMPLETE" },
            },
          },
        },
      };
    }
    return {
      status: 404,
      body: { errors: [{ status: "404", title: "not found" }] },
    };
  };
  const lines: Array<string> = [];
  await submitIos(
    ipa,
    { key, issuer: "69a6de70-0000-47e3-e053-5b8c7c11a4d1" },
    (line) => {
      lines.push(line);
    },
    stores(),
  );
  expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
    "GET /asc/v1/apps?filter[bundleId]=com.example.todos&fields[apps]=bundleId",
    "POST /asc/v1/buildUploads",
    "POST /asc/v1/buildUploadFiles",
    "PUT /part/1",
    "PUT /part/2",
    "PATCH /asc/v1/buildUploadFiles/file-1",
    "GET /asc/v1/buildUploads/upload-1",
    "GET /asc/v1/buildUploads/upload-1",
  ]);
  const [first] = calls;
  const token = String(first?.headers.authorization).replace("Bearer ", "");
  const [header = "", body = "", signature = ""] = token.split(".", 3);
  expect(JSON.parse(Buffer.from(header, "base64url").toString())).toEqual({
    alg: "ES256",
    typ: "JWT",
    kid: "ABC123DEF4",
  });
  expect(payload(token)).toMatchObject({
    iss: "69a6de70-0000-47e3-e053-5b8c7c11a4d1",
    aud: "appstoreconnect-v1",
  });
  expect(
    verify(
      "sha256",
      Buffer.from(`${header}.${body}`),
      { key: publicKey, dsaEncoding: "ieee-p1363" },
      Buffer.from(signature, "base64url"),
    ),
  ).toBe(true);
  expect(JSON.parse(calls[1]?.body.toString() ?? "")).toEqual({
    data: {
      type: "buildUploads",
      attributes: {
        cfBundleShortVersionString: "1.2.0",
        cfBundleVersion: "1002000",
        platform: "IOS",
      },
      relationships: { app: { data: { type: "apps", id: "6740000001" } } },
    },
  });
  expect(JSON.parse(calls[2]?.body.toString() ?? "")).toMatchObject({
    data: {
      attributes: {
        fileName: "Todos.ipa",
        fileSize: bytes.length,
        uti: "com.apple.ipa",
        assetType: "ASSET",
      },
    },
  });
  expect(
    Buffer.concat([
      calls[3]?.body ?? Buffer.alloc(0),
      calls[4]?.body ?? Buffer.alloc(0),
    ]).equals(bytes),
  ).toBe(true);
  expect(calls[3]?.headers.authorization).toBeUndefined();
  expect(JSON.parse(calls[5]?.body.toString() ?? "")).toEqual({
    data: {
      type: "buildUploadFiles",
      id: "file-1",
      attributes: {
        uploaded: true,
        sourceFileChecksums: {
          file: {
            hash: createHash("md5").update(bytes).digest("hex"),
            algorithm: "MD5",
          },
        },
      },
    },
  });
  expect(lines.at(-1)).toContain("TestFlight");

  mock.route = (call) =>
    call.url.startsWith("/asc/v1/apps?")
      ? { body: { data: [] } }
      : { status: 500 };
  await expect(
    submitIos(ipa, { key, issuer: "x" }, () => {}, stores()),
  ).rejects.toThrow(
    "no app in App Store Connect has the bundle ID com.example.todos",
  );
  mock.route = () => ({
    status: 401,
    body: {
      errors: [
        {
          status: "401",
          code: "NOT_AUTHORIZED",
          title: "Authentication credentials are missing or invalid.",
          detail:
            "Provide a properly configured and signed bearer token, and make sure that it has not expired.",
        },
      ],
    },
  });
  await expect(
    submitIos(ipa, { key, issuer: "x" }, () => {}, stores()),
  ).rejects.toThrow(
    "the App Store Connect API answered 401: Provide a properly configured and signed bearer token",
  );
  await expect(
    submitIos(
      ipa,
      { key: path.join(folder, "key.p8"), issuer: "x" },
      () => {},
      stores(),
    ),
  ).rejects.toThrow("AuthKey_<key ID>.p8");
});

it("reports the errors of a build that App Store Connect fails", async () => {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const key = path.join(folder, "AuthKey_FAIL000001.p8");
  writeFileSync(key, privateKey.export({ type: "pkcs8", format: "pem" }));
  mock.route = (call) => {
    if (call.url.startsWith("/asc/v1/apps?"))
      return {
        body: {
          data: [{ id: "1", attributes: { bundleId: "com.example.todos" } }],
        },
      };
    if (call.url === "/asc/v1/buildUploads")
      return { status: 201, body: { data: { id: "u", attributes: {} } } };
    if (call.url === "/asc/v1/buildUploadFiles")
      return {
        status: 201,
        body: { data: { id: "f", attributes: { uploadOperations: [] } } },
      };
    if (call.method === "GET" && call.url === "/asc/v1/buildUploads/u")
      return {
        body: {
          data: {
            id: "u",
            attributes: {
              state: {
                state: "FAILED",
                errors: [
                  {
                    code: "90062",
                    description:
                      "The value for key CFBundleShortVersionString [1.2.0] must contain a higher version than that of the previously approved version [1.2.0].",
                  },
                ],
              },
            },
          },
        },
      };
    return {};
  };
  await expect(
    submitIos(
      path.join(folder, "Todos.ipa"),
      { key, issuer: "x" },
      () => {},
      stores(),
    ),
  ).rejects.toThrow(
    "the build failed in App Store Connect: The value for key CFBundleShortVersionString [1.2.0]",
  );
});

it("uploads an .aab to Google Play's internal track through an edit", async () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const key = path.join(folder, "play.json");
  writeFileSync(
    key,
    JSON.stringify({
      type: "service_account",
      client_email: "uploader@example.iam.gserviceaccount.com",
      private_key: privateKey.export({ type: "pkcs8", format: "pem" }),
      token_uri: `${mock.origin}/token`,
    }),
  );
  const bytes = zip({
    "base/manifest/AndroidManifest.xml": proto(
      1,
      proto(3, "manifest"),
      proto(4, proto(2, "package"), proto(3, "com.example.todos")),
    ),
  });
  const aab = path.join(folder, "Todos.aab");
  writeFileSync(aab, bytes);
  const edits =
    "/play/androidpublisher/v3/applications/com.example.todos/edits";
  const play =
    (isDraft: boolean) =>
    (call: Call): Reply => {
      if (call.url === "/token")
        return {
          body: {
            access_token: "ya29.token",
            expires_in: 3599,
            token_type: "Bearer",
          },
        };
      if (call.method === "POST" && call.url === edits)
        return { body: { id: "edit-1", expiryTimeSeconds: "1766000000" } };
      if (
        call.url ===
        `/play/upload/androidpublisher/v3/applications/com.example.todos/edits/edit-1/bundles?uploadType=media`
      )
        return { body: { versionCode: 1_002_000, sha1: "x", sha256: "y" } };
      if (
        call.method === "PUT" &&
        call.url === `${edits}/edit-1/tracks/internal`
      ) {
        const status = (
          JSON.parse(call.body.toString()) as {
            releases: Array<{ status: string }>;
          }
        ).releases[0]?.status;
        if (isDraft && status !== "draft")
          return {
            status: 400,
            body: {
              error: {
                code: 400,
                message:
                  "Only releases with status draft may be created on draft app.",
                status: "INVALID_ARGUMENT",
              },
            },
          };
        return { body: JSON.parse(call.body.toString()) };
      }
      if (call.method === "POST" && call.url === `${edits}/edit-1:commit`)
        return { body: { id: "edit-1" } };
      return {
        status: 404,
        body: { error: { code: 404, message: "not found" } },
      };
    };
  calls.length = 0;
  mock.route = play(false);
  const lines: Array<string> = [];
  await submitAndroid(
    aab,
    { key },
    (line) => {
      lines.push(line);
    },
    stores(),
  );
  expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
    "POST /token",
    `POST ${edits}`,
    `POST /play/upload/androidpublisher/v3/applications/com.example.todos/edits/edit-1/bundles?uploadType=media`,
    `PUT ${edits}/edit-1/tracks/internal`,
    `POST ${edits}/edit-1:commit`,
  ]);
  const form = new URLSearchParams(calls[0]?.body.toString());
  expect(form.get("grant_type")).toBe(
    "urn:ietf:params:oauth:grant-type:jwt-bearer",
  );
  const assertion = form.get("assertion") ?? "";
  const [header = "", body = "", signature = ""] = assertion.split(".", 3);
  expect(payload(assertion)).toMatchObject({
    iss: "uploader@example.iam.gserviceaccount.com",
    scope: "https://www.googleapis.com/auth/androidpublisher",
    aud: `${mock.origin}/token`,
  });
  expect(
    verify(
      "sha256",
      Buffer.from(`${header}.${body}`),
      publicKey,
      Buffer.from(signature, "base64url"),
    ),
  ).toBe(true);
  expect(calls[1]?.headers.authorization).toBe("Bearer ya29.token");
  expect(calls[2]?.headers["content-type"]).toBe("application/octet-stream");
  expect(calls[2]?.body.equals(bytes)).toBe(true);
  expect(JSON.parse(calls[3]?.body.toString() ?? "")).toEqual({
    track: "internal",
    releases: [{ versionCodes: ["1002000"], status: "completed" }],
  });
  expect(lines.at(-1)).toBe(
    "Google Play released version code 1002000 on the internal track",
  );

  calls.length = 0;
  mock.route = play(true);
  lines.length = 0;
  await submitAndroid(
    aab,
    { key },
    (line) => {
      lines.push(line);
    },
    stores(),
  );
  expect(calls.filter((call) => call.method === "PUT")).toHaveLength(2);
  expect(lines.at(-1)).toContain("as a draft");

  mock.route = (call) =>
    call.url === "/token"
      ? { body: { access_token: "t" } }
      : {
          status: 403,
          body: {
            error: {
              code: 403,
              message: "The caller does not have permission",
              status: "PERMISSION_DENIED",
            },
          },
        };
  await expect(submitAndroid(aab, { key }, () => {}, stores())).rejects.toThrow(
    "the Google Play API answered 403: The caller does not have permission",
  );
});
