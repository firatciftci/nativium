import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { GATE_CREDENTIAL, isPlanted, SETTINGS } from "./shared.ts";

const PORT = 5299;
const TAILNET_PORT = 8444;
const LABEL = "dev.nativium.scheduler";
const WORKERS = { muktedir: { slots: 3, dims: "" } };
const WORKER_LABEL = "dev.nativium.worker";
const SSH = [
  "-o",
  "ConnectTimeout=10",
  "-o",
  "ServerAliveInterval=15",
  "-o",
  "ServerAliveCountMax=4",
];
const home = os.homedir();
const installed = path.join(home, ".local", "share", "nativium", "scheduler");
const here = import.meta.dirname;

function run(command: string, args: Array<string>, input?: string): string {
  return execFileSync(command, args, {
    encoding: "utf8",
    input,
    stdio: [input == null ? "ignore" : "pipe", "pipe", "inherit"],
  });
}

export function bundle(
  repo: string,
  ref: string,
): { dir: string; digest: string } {
  const dir = mkdtempSync(path.join(os.tmpdir(), "scheduler-bundle-"));
  mkdirSync(path.join(dir, "scripts", "scheduler"), { recursive: true });
  const hash = createHash("sha256");
  const git = (args: Array<string>): string =>
    execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  const listed = git(["ls-tree", "--name-only", ref, "scripts/scheduler/"])
    .split("\n")
    .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"));
  for (const file of ["scripts/budget.ts", ...listed]) {
    const text = isPlanted("deploy-worktree")
      ? readFileSync(path.join(repo, file), "utf8")
      : git(["show", `${ref}:${file}`]);
    writeFileSync(path.join(dir, file), text);
    hash.update(file).update(text);
  }
  const manifest = `${JSON.stringify({ type: "module", imports: { "#scripts/*": "./scripts/*.ts" } }, null, 2)}\n`;
  writeFileSync(path.join(dir, "package.json"), manifest);
  return { dir, digest: hash.update(manifest).digest("hex").slice(0, 16) };
}

function secret(file: string): string {
  if (!existsSync(file)) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, randomBytes(24).toString("hex"), { mode: 0o600 });
  }
  return readFileSync(file, "utf8").trim();
}

function tailnetUrl(): string {
  const { Self } = JSON.parse(run("tailscale", ["status", "--json"])) as {
    Self: { DNSName: string };
  };
  return `https://${Self.DNSName.replace(/\.$/, "")}:${TAILNET_PORT}`;
}

function plist(
  label: string,
  program: Array<string>,
  logs: string,
  extra = "",
): string {
  const strings = program
    .map((part) => `<string>${part.replaceAll("&", "&amp;")}</string>`)
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "https://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key><array>${strings}</array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ProcessType</key><string>Standard</string>
  <key>StandardOutPath</key><string>${logs}/out.log</string>
  <key>StandardErrorPath</key><string>${logs}/err.log</string>${extra}
</dict>
</plist>
`;
}

function coordinator({ dir, digest }: { dir: string; digest: string }): void {
  const token = JSON.parse(
    existsSync(SETTINGS) ? readFileSync(SETTINGS, "utf8") : "{}",
  ) as { token?: string };
  const settings = {
    url: `http://127.0.0.1:${PORT}`,
    token: token.token ?? randomBytes(24).toString("hex"),
  };
  mkdirSync(path.dirname(SETTINGS), { recursive: true });
  writeFileSync(SETTINGS, `${JSON.stringify(settings, null, 2)}\n`, {
    mode: 0o600,
  });
  secret(GATE_CREDENTIAL);
  const logs = path.join(home, "Library", "Logs", "nativium-scheduler");
  mkdirSync(logs, { recursive: true });
  const file = path.join(home, "Library", "LaunchAgents", `${LABEL}.plist`);
  const text = plist(
    LABEL,
    [
      process.execPath,
      path.join(installed, "scripts", "scheduler", "coordinator.ts"),
      `--state=${path.join(home, ".cache", "nativium", "scheduler")}`,
      `--port=${PORT}`,
    ],
    logs,
    `\n  <key>WorkingDirectory</key><string>${installed}</string>`,
  );
  const stamp = path.join(installed, "INSTALLED");
  const isCurrent =
    existsSync(stamp) &&
    readFileSync(stamp, "utf8") === digest &&
    existsSync(file) &&
    readFileSync(file, "utf8") === text;
  if (!isCurrent) {
    rmSync(installed, { recursive: true, force: true });
    mkdirSync(path.dirname(installed), { recursive: true });
    run("cp", ["-R", dir, installed]);
    writeFileSync(stamp, digest);
    writeFileSync(file, text);
    const domain = `gui/${process.getuid?.() ?? 501}`;
    try {
      execFileSync("launchctl", ["bootout", `${domain}/${LABEL}`], {
        stdio: "ignore",
      });
    } catch {}
    run("launchctl", ["bootstrap", domain, file]);
  }
  const served = run("tailscale", ["serve", "status"]);
  if (!served.includes(`:${TAILNET_PORT}`))
    run("tailscale", [
      "serve",
      "--bg",
      `--https=${TAILNET_PORT}`,
      `http://127.0.0.1:${PORT}`,
    ]);
  console.warn(
    `scheduler coordinator ${isCurrent ? "already current" : "installed"} (${digest}), on ${tailnetUrl()} for workers`,
  );
}

function ssh(host: string, command: string, input?: string): string {
  return run("ssh", [...SSH, host, command], input);
}

function systemdUnit(program: string): string {
  return `[Unit]
Description=Nativium scheduler worker

[Service]
ExecStart=/bin/sh -c '. %h/.local/share/nativium/env.sh && exec ${program}'
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
`;
}

function worker(
  { dir, digest }: { dir: string; digest: string },
  host: string,
  { slots, dims: extraDims }: { slots: number; dims: string },
): void {
  const system = ssh(host, "uname -s").trim();
  const os_ = system === "Darwin" ? "darwin" : "linux";
  const dims = [`os=${os_}`, `host=${host}`, extraDims]
    .filter(Boolean)
    .join(",");
  const remoteInstalled = ".local/share/nativium/scheduler";
  const settings = {
    url: tailnetUrl(),
    token: (JSON.parse(readFileSync(SETTINGS, "utf8")) as { token: string })
      .token,
  };
  const program = `node $HOME/${remoteInstalled}/scripts/scheduler/worker.ts --name=${host} --host=${host} --dims=${dims} --slots=${slots}`;
  const service =
    os_ === "linux"
      ? systemdUnit(program.replaceAll("$HOME", "%h"))
      : plist(
          WORKER_LABEL,
          [
            "/bin/sh",
            "-c",
            `. $HOME/.local/share/nativium/env.sh && exec ${program}`,
          ],
          `/Users/${ssh(host, "id -un").trim()}/Library/Logs/nativium-worker`,
        );
  const stamp = createHash("sha256")
    .update(digest)
    .update(service)
    .update(JSON.stringify(settings))
    .digest("hex")
    .slice(0, 16);
  const current = ssh(
    host,
    `cat ${remoteInstalled}/INSTALLED 2>/dev/null || true`,
  ).trim();
  if (current === stamp) {
    console.warn(`scheduler worker on ${host} already current (${stamp})`);
    return;
  }
  ssh(host, `rm -rf ${remoteInstalled} && mkdir -p ${remoteInstalled}`);
  run("rsync", [
    "-a",
    "-e",
    `ssh ${SSH.join(" ")}`,
    `${dir}/`,
    `${host}:${remoteInstalled}/`,
  ]);
  ssh(
    host,
    "mkdir -p .config/nativium && umask 077 && cat > .config/nativium/scheduler.json",
    JSON.stringify(settings),
  );
  if (os_ === "linux") {
    ssh(
      host,
      "mkdir -p .config/systemd/user && cat > .config/systemd/user/nativium-worker.service",
      service,
    );
    ssh(
      host,
      "systemctl --user daemon-reload && systemctl --user enable -q nativium-worker && systemctl --user restart nativium-worker",
    );
  } else {
    const file = `Library/LaunchAgents/${WORKER_LABEL}.plist`;
    ssh(
      host,
      `mkdir -p Library/Logs/nativium-worker && cat > ${file}`,
      service,
    );
    ssh(
      host,
      `launchctl bootout gui/$(id -u)/${WORKER_LABEL} 2>/dev/null; launchctl bootstrap gui/$(id -u) ${file}`,
    );
  }
  ssh(host, `echo ${stamp} > ${remoteInstalled}/INSTALLED`);
  console.warn(
    `scheduler worker on ${host} installed (${stamp}), dims ${dims}`,
  );
}

if (import.meta.main) {
  const repo = path.join(here, "..", "..");
  execFileSync("git", ["-C", repo, "fetch", "-q", "origin", "main"], {
    stdio: "inherit",
  });
  const built = bundle(repo, "origin/main");
  try {
    coordinator(built);
    for (const [host, options] of Object.entries(WORKERS))
      worker(built, host, options);
  } finally {
    rmSync(built.dir, { recursive: true, force: true });
  }
}
