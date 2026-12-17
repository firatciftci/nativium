import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";

export type HeadlessAuthSession = {
  readonly url: string;
  readonly callback: string;
  readonly visited: Array<string>;
  state: "pending" | "done" | "canceled";
  finish: (url: string) => void;
  cancel: () => void;
};

function isCallback(url: URL, callback: string): boolean {
  return (
    (callback.endsWith(":") ? url.protocol : `${url.origin}${url.pathname}`) ===
    callback
  );
}

async function redirect(url: URL): Promise<string | null> {
  const send = url.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise((resolve) => {
    const outgoing = send(url, { method: "GET" }, (response) => {
      response.resume();
      const { statusCode = 0, headers } = response;
      resolve(
        statusCode >= 300 && statusCode < 400 && headers.location != null
          ? headers.location
          : null,
      );
    });
    outgoing.on("error", () => {
      resolve(null);
    });
    outgoing.end();
  });
}

export class HeadlessAuth {
  readonly sessions: Array<HeadlessAuthSession> = [];
  followsRedirects = true;
  scheme = "dev.nativium.headless.auth";

  private async follow(session: HeadlessAuthSession): Promise<void> {
    let at = new URL(session.url);
    for (let hop = 0; hop < 20 && session.state === "pending"; hop += 1) {
      session.visited.push(at.href);
      if (isCallback(at, session.callback)) {
        session.finish(at.href);
        return;
      }
      if (at.protocol !== "http:" && at.protocol !== "https:") return;
      const location = await redirect(at);
      if (location == null) return;
      const next = new URL(location, at);
      if (next.hash === "" && at.hash !== "") next.hash = at.hash;
      at = next;
    }
  }

  stubs(): Record<string, (...args: Array<never>) => unknown> {
    return {
      start: async (url: string, callback: string) =>
        new Promise<string>((resolve) => {
          for (const open of this.sessions)
            if (open.state === "pending") open.cancel();
          const session: HeadlessAuthSession = {
            url,
            callback,
            visited: [],
            state: "pending",
            finish: (at) => {
              if (session.state !== "pending") return;
              session.state = "done";
              resolve(at);
            },
            cancel: () => {
              if (session.state !== "pending") return;
              session.state = "canceled";
              resolve("");
            },
          };
          this.sessions.push(session);
          if (this.followsRedirects) void this.follow(session);
        }),
      cancel: () => {
        for (const open of this.sessions)
          if (open.state === "pending") open.cancel();
      },
      scheme: () => this.scheme,
    };
  }
}
