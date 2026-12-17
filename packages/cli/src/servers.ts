import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import process from "node:process";

export type Server = { url: string; pid: number; started: number };

const STATE = path.join(".nativium", "dev.json");
const LOCK = path.join(".nativium", "dev.lock");
const STALE_LOCK = 2000;

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function read(root: string): Array<Server> {
  const file = path.join(root, STATE);
  if (!existsSync(file)) return [];
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    return Array.isArray(parsed) ? (parsed as Array<Server>) : [];
  } catch {
    return [];
  }
}

function write(root: string, servers: Array<Server>): void {
  const file = path.join(root, STATE);
  if (servers.length === 0) {
    rmSync(file, { force: true });
    return;
  }
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(servers));
}

export function liveServers(root: string): Array<Server> {
  return read(root).filter((server) => isAlive(server.pid));
}

function locked(root: string, update: () => void): void {
  const lock = path.join(root, LOCK);
  mkdirSync(path.dirname(lock), { recursive: true });
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (;;) {
    try {
      mkdirSync(lock);
      break;
    } catch {
      const age =
        Date.now() - (statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? 0);
      if (age > STALE_LOCK) rmSync(lock, { recursive: true, force: true });
      else Atomics.wait(pause, 0, 0, 10);
    }
  }
  try {
    update();
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

export function recordServer(
  root: string,
  url: string,
  pid = process.pid,
): () => void {
  locked(root, () => {
    write(root, [
      ...liveServers(root).filter((server) => server.url !== url),
      { url, pid, started: Date.now() },
    ]);
  });
  return () => {
    locked(root, () => {
      write(
        root,
        liveServers(root).filter(
          (server) => server.url !== url || server.pid !== pid,
        ),
      );
    });
  };
}

export function projectServers(from: string): {
  root: string;
  servers: Array<Server>;
} {
  let current = from;
  for (;;) {
    const servers = liveServers(current).toSorted(
      (a, b) => b.started - a.started,
    );
    if (servers.length > 0) return { root: current, servers };
    const parent = path.dirname(current);
    if (parent === current) return { root: from, servers: [] };
    current = parent;
  }
}

export function findServer(from: string): { root: string; url: string } {
  const { root, servers } = projectServers(from);
  const newest = servers[0];
  if (newest == null)
    throw new Error(
      "no dev server is running here; start one with `nativium dev`",
    );
  return { root, url: newest.url };
}
