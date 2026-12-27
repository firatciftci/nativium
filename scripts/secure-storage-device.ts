import { DEV_ACTIVITY } from "nativium/internal/hosts";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { devShell } from "#cli/build";
import { withToken } from "#core/dev/token";
import { adb } from "./adb.ts";
import { isEventually, listen, startDev, suiteExit, target } from "./device.ts";
import { simctl } from "./simctl.ts";

const root = path.resolve(import.meta.dirname, "..");
const { platform, name: device, udid = "", serial = "" } = target();
const isIos = platform === "ios";
const PIN = "1111";
const TOKEN = "planted-token";
const results: Array<[string, boolean]> = [];
const asked: Array<string> = [];
const server = createServer(({ url = "" }, response) => {
  if (!url.startsWith("/frame")) {
    asked.push(url);
    return;
  }
  response.setHeader("content-type", "text/html");
  response.end(
    '<script>top.location = new URL(location).searchParams.get("to")</script>',
  );
});

function check(name: string, got: unknown, expected: unknown): void {
  const isPassing = got === expected;
  results.push([name, isPassing]);
  process.stdout.write(
    `${isPassing ? "ok" : "FAILED"} ${name}${isPassing ? "" : ` (${String(got)}, not ${String(expected)})`}\n`,
  );
}

function appFolder(): string {
  const folder = mkdtempSync(
    path.join(root, "packages/core/test/fixtures/.dev-secure-"),
  );
  const files = {
    "main.ts":
      'import { secureStorage } from "@nativium/core/native";\n\nObject.assign(globalThis, { secureStorage });\n',
    "package.json": JSON.stringify({
      name: "secure",
      private: true,
      type: "module",
    }),
    "public/worker.js": "skipWaiting();\n",
    "vite.config.ts": `import { nativium } from "@nativium/vite";

const cookies = {
  name: "cookies",
  configureServer({ middlewares }) {
    middlewares.use("/cookies", (request, response) => {
      const site = request.headers["sec-fetch-site"];
      const rest = "; Path=/; Max-Age=3600";
      response.writeHead(204, {
        "set-cookie": ["own=planted-" + site + rest, "foreign=planted-foreign; Domain=victim.test" + rest],
      });
      response.end();
    });
  },
};

export default { plugins: [cookies, nativium({ entry: "/main.ts" })] };
`,
  };
  mkdirSync(path.join(folder, "public"));
  for (const [name, text] of Object.entries(files))
    writeFileSync(path.join(folder, name), text);
  mkdirSync(path.join(folder, "node_modules/@nativium"), { recursive: true });
  symlinkSync(
    path.join(root, "packages/core"),
    path.join(folder, "node_modules/@nativium/core"),
  );
  return folder;
}

function isExcluded(file: string, container: string): boolean {
  if (/^(?:Library\/Caches|tmp)\//.test(path.relative(container, file)))
    return true;
  for (let at = file; at !== container; at = path.dirname(at))
    if (
      execFileSync("xattr", [at], { encoding: "utf8" }).includes(
        "com_apple_backup_excludeItem",
      )
    )
      return true;
  return false;
}

function filesWith(text: string, folder: string): Array<string> {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => readFileSync(file).includes(text));
}

const RETAG = `
#include <Security/Security.h>
#include <stdlib.h>
__attribute__((constructor)) static void retag(void) {
  CFStringRef service = CFStringCreateWithCString(NULL, getenv("RETAG_SERVICE"), kCFStringEncodingUTF8);
  UInt8 tag = 2;
  CFDataRef generic = CFDataCreate(NULL, &tag, atoi(getenv("RETAG_LENGTH")));
  const void *keys[] = { kSecClass, kSecAttrService, kSecAttrAccount };
  const void *values[] = { kSecClassGenericPassword, service, CFSTR("token") };
  CFDictionaryRef query = CFDictionaryCreate(NULL, keys, values, 3, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
  const void *key[] = { kSecAttrGeneric };
  const void *value[] = { generic };
  CFDictionaryRef change = CFDictionaryCreate(NULL, key, value, 1, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
  if (SecItemUpdate(query, change) != errSecSuccess) abort();
}
`;

const app = appFolder();

function keychain(sql: string): string {
  const { devices } = JSON.parse(simctl(["list", "devices", "-j"])) as {
    devices: Record<string, Array<{ udid: string; dataPath: string }>>;
  };
  const data = Object.values(devices)
    .flat()
    .find((found) => found.udid === udid)?.dataPath;
  if (data == null) throw new Error(`no data folder for ${udid}`);
  const file = path.join(data, "Library/Keychains/keychain-2-debug.db");
  if (!existsSync(file)) throw new Error(`no keychain at ${file}`);
  return execFileSync("sqlite3", ["-bail", file], {
    input: `.timeout 5000\n${sql}\n`,
    encoding: "utf8",
  });
}

function notify(...args: Array<string>): void {
  simctl(["spawn", udid, "notifyutil", ...args]);
}

try {
  const dev = await startDev(app, {
    launch: [platform],
    on: device,
    ready: "globalThis.secureStorage != null",
  });
  try {
    const { id } = await devShell(app, platform);

    const evaluate = async (code: string): Promise<unknown> =>
      dev.drive("eval", [code], device);

    const settled = async (code: string): Promise<unknown> =>
      evaluate(`${code}.then((value) => value ?? null, (error) => error.name)`);

    const set = async (value: string, isProtected = false): Promise<unknown> =>
      settled(
        `secureStorage.set("token", "${value}", { requireAuthentication: ${isProtected} })`,
      );

    const get = async (): Promise<unknown> =>
      settled('secureStorage.get("token")');

    const failing = async (
      write: () => Promise<unknown>,
      events: Array<"INSERT" | "UPDATE" | "DELETE">,
      protection = "%",
    ): Promise<unknown> => {
      if (isIos)
        keychain(
          [
            "CREATE TABLE planted (id INTEGER PRIMARY KEY AUTOINCREMENT);",
            "INSERT INTO planted VALUES (9223372036854775807);",
            ...events.map((event) => {
              const row = event === "DELETE" ? "OLD" : "NEW";
              return `CREATE TRIGGER planted_${event} BEFORE ${event} ON genp WHEN ${row}.agrp LIKE '%${id}%' AND ${row}.pdmn LIKE '${protection}' BEGIN INSERT INTO planted VALUES (NULL); END;`;
            }),
          ].join("\n"),
        );
      else adb(serial, ["shell", "run-as", id, "chmod", "500", "shared_prefs"]);
      try {
        return await write();
      } finally {
        if (isIos)
          keychain(
            [
              ...events.map((event) => `DROP TRIGGER planted_${event};`),
              "DROP TABLE planted;",
            ].join("\n"),
          );
        else
          adb(serial, ["shell", "run-as", id, "chmod", "771", "shared_prefs"]);
      }
    };

    const items = (protection: "akpu" | "ck" | "cku"): number =>
      Number(
        keychain(
          `SELECT count(*) FROM genp WHERE agrp LIKE '%${id}%' AND pdmn = '${protection}';`,
        ),
      );
    const slots = (): number => items("akpu");

    const failed = isIos ? "OperationError" : "UnknownError";

    const shell = (...args: Array<string>): string =>
      adb(serial, ["shell", ...args]);
    const files = (command: string): string =>
      shell("run-as", id, "sh", "-c", `'${command}'`);
    const launch = (): void => {
      shell(
        "am",
        "start",
        "-n",
        `${id}/${DEV_ACTIVITY}`,
        "--es",
        "nativiumServer",
        withToken(dev.url),
        "--es",
        "nativiumDevice",
        device,
      );
    };
    const isReady = async (): Promise<unknown> =>
      evaluate("globalThis.isOld == null && globalThis.secureStorage != null");
    const retag = async (isKnown: boolean): Promise<void> => {
      const service = `${String(await evaluate("location.origin"))} secret`;
      await evaluate("globalThis.isOld = true");
      if (isIos) {
        const source = path.join(app, "retag.c");
        const library = path.join(app, "retag.dylib");
        writeFileSync(source, RETAG);
        execFileSync("xcrun", [
          "--sdk",
          "iphonesimulator",
          "clang",
          "-dynamiclib",
          "-target",
          "arm64-apple-ios26.0-simulator",
          "-framework",
          "Security",
          "-framework",
          "CoreFoundation",
          "-o",
          library,
          source,
        ]);
        simctl(["terminate", udid, id]);
        const planted = {
          SIMCTL_CHILD_DYLD_INSERT_LIBRARIES: library,
          SIMCTL_CHILD_RETAG_SERVICE: service,
          SIMCTL_CHILD_RETAG_LENGTH: isKnown ? "0" : "1",
        };
        Object.assign(process.env, planted);
        try {
          simctl(["launch", udid, id, "-nativiumServer", withToken(dev.url)]);
        } finally {
          for (const name of Object.keys(planted))
            Reflect.deleteProperty(process.env, name);
        }
      } else {
        shell("am", "force-stop", id);
        files(
          `sed -i "s/>${isKnown ? "z" : "p"}:/>${isKnown ? "p" : "z"}:/" shared_prefs/nativium-secure.xml`,
        );
        launch();
      }
      if (!(await isEventually(async () => (await isReady()) === true)))
        throw new Error("the app didn't come back");
    };
    const FOLDERS = ["Cookies", "HTTPStorages", "WebKit"];
    const TRANSPORT = "com.android.localtransport/.LocalTransport";

    await settled('secureStorage.delete("token")');
    const movable = isIos ? items("ck") : 0;
    await set("backed up");
    await evaluate(
      'globalThis.isOld = true; localStorage.setItem("kept", "yes"); document.cookie = "session=planted-cookie; max-age=3600"; document.cookie',
    );
    const port = await listen(server);
    if (!isIos) adb(serial, ["reverse", `tcp:${port}`, `tcp:${port}`]);
    check(
      "a background fetch starts",
      await settled(
        `navigator.serviceWorker.register("/worker.js").then(() => navigator.serviceWorker.ready).then((worker) => worker.backgroundFetch.fetch("pending", new Request("http://localhost:${port}/pending", { headers: { authorization: "Bearer ${TOKEN}" } }))).then((fetch) => fetch.id)`,
      ),
      "pending",
    );
    await isEventually(() => asked.length > 0, 60_000);
    check("the background fetch is sent", asked.length, 1);
    await delay(2000);
    if (isIos) {
      const containers = ["data", `group.${id}`].map((name) =>
        simctl(["get_app_container", udid, id, name]).trim(),
      );
      const kept = containers.flatMap((container) =>
        filesWith(TOKEN, container).map((file) => ({ file, container })),
      );
      check("the phone keeps the pending request", kept.length > 0, true);
      check(
        "its headers are left out of a backup",
        kept
          .filter(({ file, container }) => !isExcluded(file, container))
          .map(({ file }) => file)
          .join(","),
        "",
      );
      const [data = ""] = containers;
      const library = path.join(data, "Library");
      check(
        "the cookie is on the disk",
        await isEventually(async () => {
          await delay(1000);
          return filesWith("planted-cookie", library).length > 0;
        }, 90_000),
        true,
      );
      check(
        "no file outside the excluded folders holds the cookie",
        filesWith("planted-cookie", library)
          .filter((file) => !isExcluded(file, data))
          .map((file) => path.relative(library, file))
          .join(","),
        "",
      );
      check(
        "every cookie folder is left out of a backup",
        FOLDERS.filter(
          (folder) =>
            existsSync(path.join(library, folder)) &&
            isExcluded(path.join(library, folder), data),
        ).join(","),
        FOLDERS.join(","),
      );
      await evaluate(
        `(() => { const frame = document.createElement("iframe"); const host = location.hostname === "localhost" ? "127.0.0.1" : "localhost"; frame.src = "http://" + host + ":${port}/frame?to=" + encodeURIComponent(location.origin + "/cookies"); document.body.append(frame); })()`,
      );
      check(
        "a load that another site started stores the answer's cookie",
        await isEventually(async () => {
          await delay(1000);
          return filesWith("planted-cross-site", library).length > 0;
        }, 90_000),
        true,
      );
      check(
        "it doesn't store a cookie for another domain",
        filesWith("planted-foreign", library).length,
        0,
      );
      check(
        "the engine's folder is left out of a backup",
        containers
          .filter((container) =>
            existsSync(path.join(container, "Library/Nativium", id, "Engine")),
          )
          .map((container) =>
            isExcluded(path.join(container, "Library/Nativium", id), container),
          )
          .join(","),
        "true",
      );
      check("a secure value can't move to another phone", items("ck"), movable);
    } else {
      const old = /Selected transport .* \(formerly (.+)\)/.exec(
        shell("bmgr", "transport", TRANSPORT),
      )?.[1];
      const wasEnabled = shell("bmgr", "enabled").includes("enabled");
      shell("bmgr", "enable", "true");
      try {
        await delay(2000);
        check(
          "the app is backed up",
          shell("bmgr", "backupnow", id).includes(`${id} with result: Success`),
          true,
        );
        shell("pm", "clear", id);
        check(
          "the backup is restored",
          shell("bmgr", "restore", "1", id).includes("restoreFinished: 0"),
          true,
        );
        launch();
        await isEventually(async () => (await isReady()) === true);
        check(
          "a restored app has its storage",
          await evaluate('localStorage.getItem("kept")'),
          "yes",
        );
        check("a restored app has no secure values", await get(), null);
        check(
          "a restored app has no request headers",
          files(`grep -rl ${TOKEN} . || true`).trim(),
          "",
        );
        await delay(5000);
        check("a restored app sends no request again", asked.length, 1);
        check(
          "a restored app has no cookies",
          await evaluate("document.cookie"),
          "",
        );
      } finally {
        if (old != null) shell("bmgr", "transport", old);
        shell("bmgr", "enable", String(wasEnabled));
      }
    }

    await settled('secureStorage.delete("token")');
    check(
      "a first write that fails rejects",
      await failing(async () => set("never"), ["INSERT", "UPDATE"]),
      failed,
    );
    check("a first write that failed stores nothing", await get(), null);
    await set("first");
    check("a write is read back", await get(), "first");
    check(
      "a write over a value rejects when it fails",
      await failing(async () => set("second"), ["INSERT", "UPDATE"]),
      failed,
    );
    check(
      "the value before a failed write is still there",
      await get(),
      "first",
    );
    await set("second");
    check("a later write replaces the value", await get(), "second");

    await retag(false);
    check(
      "a value a newer version saved isn't read",
      await get(),
      "NotSupportedError",
    );
    check(
      "a value a newer version saved isn't replaced",
      await set("third"),
      "NotSupportedError",
    );
    await retag(true);
    check("the newer version still has the value", await get(), "second");
    await retag(false);
    check(
      "a value a newer version saved can be deleted",
      await settled('secureStorage.delete("token")'),
      null,
    );
    check("the deleted value is gone", await get(), null);
    await set("second");

    check(
      "a delete that fails rejects",
      await failing(
        async () => settled('secureStorage.delete("token")'),
        ["DELETE"],
      ),
      failed,
    );
    check("a delete that failed keeps the value", await get(), "second");

    const startRead = async (): Promise<unknown> =>
      evaluate(
        'globalThis.read = null; void secureStorage.get("token").then((value) => { globalThis.read = [value]; }, (error) => { globalThis.read = [error.name]; }); true',
      );
    const isRead = async (): Promise<boolean> =>
      (await evaluate("globalThis.read != null")) === true;
    const endRead = async (): Promise<unknown> => {
      await isEventually(async () => {
        await delay(1000);
        if (await isRead()) return true;
        if (isIos) notify("-p", "com.apple.BiometricKit_Sim.pearl.match");
        else adb(serial, ["emu", "finger", "touch", "1"]);
        return false;
      }, 30_000);
      return evaluate("globalThis.read?.[0] ?? null");
    };
    const read = async (): Promise<unknown> => {
      await startRead();
      return endRead();
    };

    if (isIos) {
      const enroll = (isEnrolled: boolean): void =>
        notify(
          "-s",
          "com.apple.BiometricKit.enrollmentChanged",
          isEnrolled ? "1" : "0",
          "-p",
          "com.apple.BiometricKit.enrollmentChanged",
        );
      enroll(true);
      await delay(1000);
      check(
        "a protected write over a plain value rejects when the value can't be added",
        await failing(async () => set("never", true), ["INSERT"], "akpu"),
        failed,
      );
      check(
        "a protected write over a plain value rejects when the switch fails",
        await failing(async () => set("never", true), ["UPDATE"], "cku"),
        failed,
      );
      check(
        "the plain value before the failed writes is still there",
        await get(),
        "second",
      );
      check("the failed writes leave no protected value", slots(), 0);
      check(
        "a protected write replaces a plain value",
        await set("third", true),
        null,
      );
      check("a protected value is read back", await read(), "third");
      check(
        "a protected write over a protected value rejects when the switch fails",
        await failing(async () => set("never", true), ["UPDATE"], "cku"),
        failed,
      );
      check(
        "a plain write over a protected value rejects when it fails",
        await failing(async () => set("never"), ["INSERT", "UPDATE"]),
        failed,
      );
      check(
        "the protected value before the failed writes is still there",
        await read(),
        "third",
      );
      check(
        "a protected write succeeds when only removing the old value fails",
        await failing(async () => set("fourth", true), ["DELETE"], "akpu"),
        null,
      );
      check("the old protected value is left behind", slots(), 2);
      check("the new protected value is read back", await read(), "fourth");
      check("a read removes the old protected value", slots(), 1);
      check(
        "a plain write succeeds when only removing the protected value fails",
        await failing(async () => set("fifth"), ["DELETE"], "akpu"),
        null,
      );
      check("the plain value counts", await get(), "fifth");
      await set("sixth");
      check("a later plain write replaces it", await get(), "sixth");
      check("a plain write leaves no protected value", slots(), 0);
      await set("seventh", true);
      await startRead();
      await delay(2000);
      check("a protected read waits for the face", await isRead(), false);
      await set("eighth");
      check(
        "a read returns the value set during its prompt",
        await endRead(),
        "eighth",
      );
      await set("ninth", true);
      await settled('secureStorage.delete("token")');
      check("a deleted protected value is gone", await read(), null);
      check("a delete leaves no protected value", slots(), 0);
      await set("tenth", true);
      check(
        "a delete succeeds when only removing the protected value fails",
        await failing(
          async () => settled('secureStorage.delete("token")'),
          ["DELETE"],
          "akpu",
        ),
        null,
      );
      check("the protected value is left behind", slots(), 1);
      check("a value whose delete left it behind is gone", await get(), null);
      check("the read removes what the delete left behind", slots(), 0);
      const others = items("cku");
      await set("eleventh", true);
      keychain(`DELETE FROM genp WHERE agrp LIKE '%${id}%' AND pdmn = 'akpu';`);
      check(
        "a protected value the keychain dropped is gone",
        await read(),
        null,
      );
      check("the read removes the item that named it", items("cku"), others);
      await set("twelfth", true);
      enroll(false);
      await delay(1000);
      check(
        "a protected value is gone once no face is enrolled",
        await read(),
        null,
      );
      check("the read removes it from the keychain", slots(), 0);
    } else {
      const enroll = async (): Promise<void> => {
        const isEnrolled = (): boolean =>
          shell("dumpsys", "fingerprint").includes('"count":1');
        let screen = "";
        shell("am", "start", "-a", "android.settings.FINGERPRINT_ENROLL");
        const isDone = await isEventually(async () => {
          await delay(1000);
          if (isEnrolled()) return true;
          screen = adb(serial, ["exec-out", "uiautomator dump /dev/tty"]);
          const button =
            /text="(?:Next|I agree|Agree|More|Continue|Start)"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/i.exec(
              screen,
            );
          if (screen.includes("password_entry"))
            shell("input", "text", PIN, "&&", "input", "keyevent", "66");
          else if (button != null) {
            const [left = 0, top = 0, right = 0, bottom = 0] = button
              .slice(1)
              .map(Number);
            shell(
              "input",
              "tap",
              String((left + right) / 2),
              String((top + bottom) / 2),
            );
          } else adb(serial, ["emu", "finger", "touch", "1"]);
          return false;
        }, 90_000);
        if (!isDone) throw new Error(`no finger was enrolled:\n${screen}`);
        shell("input", "keyevent", "KEYCODE_HOME");
        launch();
        await delay(2000);
      };
      shell("locksettings", "set-pin", PIN);
      try {
        await enroll();
        check(
          "a protected write replaces a plain value",
          await set("third", true),
          null,
        );
        check("a protected value is read back", await read(), "third");
        await evaluate("globalThis.isOld = true");
        shell("am", "force-stop", id);
        files('sed -i "s/>a:..../>a:AAAA/" shared_prefs/nativium-secure.xml');
        launch();
        await isEventually(async () => (await isReady()) === true);
        await startRead();
        await delay(3000);
        check(
          "a protected value sealed under another key is gone, with no prompt",
          await evaluate("globalThis.read?.[0] === null"),
          true,
        );
        check(
          "the read removes it",
          files("cat shared_prefs/nativium-secure.xml").includes(">a:"),
          false,
        );
      } finally {
        shell("locksettings", "clear", "--old", PIN);
      }
    }
    await settled('secureStorage.delete("token")');
    check("a deleted value is gone", await get(), null);
    check(
      "writes that aren't awaited keep their order",
      await evaluate(
        `(async () => {
          const large = "a".repeat(200_000);
          let wrong = 0;
          for (let round = 0; round < 50; round++) {
            void secureStorage.set("order", large);
            void secureStorage.set("order", "newer");
            if ((await secureStorage.get("order")) !== "newer") wrong++;
            void secureStorage.set("order", large);
            await secureStorage.delete("order");
            if ((await secureStorage.get("order")) !== null) wrong++;
          }
          return wrong;
        })()`,
      ),
      0,
    );
  } finally {
    await dev.close();
    server.close();
    server.closeAllConnections();
  }
} finally {
  rmSync(app, { recursive: true, force: true });
}
process.exitCode = suiteExit(results);
