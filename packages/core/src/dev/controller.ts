import type { DevEvent, Device, Message, Op } from "./protocol.ts";
import { hubURL } from "./token.ts";

type Waiter = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
};

const ANSWER_LIMIT = 120_000;

export class Controller {
  static async connect(url: string, limit = ANSWER_LIMIT): Promise<Controller> {
    const socket = new WebSocket(hubURL(url));
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        socket.addEventListener("open", () => resolve(), { once: true });
        socket.addEventListener(
          "error",
          () =>
            reject(
              new Error(
                `couldn't connect to a dev server at ${url}. Start one with \`nativium dev\`. If one is already running, check its terminal for why it refused the connection.`,
              ),
            ),
          { once: true },
        );
        timer = setTimeout(() => {
          reject(
            new Error(
              `the dev server at ${url} didn't open a connection in ${limit / 1000} s`,
            ),
          );
          socket.close();
        }, limit);
      });
    } finally {
      clearTimeout(timer);
    }
    const controller = new Controller(socket, url);
    controller.post({ channel: "hello", role: "controller" });
    return controller;
  }

  private readonly socket: WebSocket;
  private readonly url: string;
  private readonly waiters = new Map<number, Waiter>();
  private readonly listings = new Set<number>();
  private readonly listeners = new Set<(event: DevEvent) => void>();
  private nextId = 0;

  private constructor(socket: WebSocket, url: string) {
    this.socket = socket;
    this.url = url;
    socket.addEventListener("close", () => {
      for (const waiter of this.waiters.values()) waiter.reject(this.gone());
      this.waiters.clear();
    });
    socket.addEventListener("message", (event: MessageEvent<string>) => {
      const message = JSON.parse(event.data) as Message;
      switch (message.channel) {
        case "devices": {
          for (const id of this.listings)
            this.waiters.get(id)?.resolve(message.devices ?? []);
          break;
        }
        case "event": {
          for (const listener of this.listeners) listener(message.event);
          break;
        }
        case "result": {
          const waiter = this.waiters.get(message.id);
          if ("error" in message) waiter?.reject(new Error(message.error));
          else waiter?.resolve(message.value);
          break;
        }
        default:
      }
    });
  }

  private gone(): Error {
    return new Error(
      `the dev server at ${this.url} closed the connection before answering`,
    );
  }

  private post(message: Message): void {
    this.socket.send(JSON.stringify(message));
  }

  private async ask(
    send: (id: number) => void,
    limit: number,
    unanswered: string,
  ): Promise<unknown> {
    if (this.socket.readyState !== WebSocket.OPEN) throw this.gone();
    const id = ++this.nextId;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const answer = new Promise<unknown>((resolve, reject) => {
      this.waiters.set(id, { resolve, reject });
      timer = setTimeout(() => {
        reject(new Error(`${unanswered} in ${limit / 1000} s`));
      }, limit);
    });
    try {
      send(id);
      return await answer;
    } finally {
      clearTimeout(timer);
      this.waiters.delete(id);
      this.listings.delete(id);
    }
  }

  async devices(limit = ANSWER_LIMIT): Promise<Array<Device>> {
    return (await this.ask(
      (id) => {
        this.listings.add(id);
        this.post({ channel: "devices" });
      },
      limit,
      `the dev server at ${this.url} didn't list its devices`,
    )) as Array<Device>;
  }

  subscribe(listener: (event: DevEvent) => void): void {
    if (this.listeners.size === 0) this.post({ channel: "subscribe" });
    this.listeners.add(listener);
  }

  async closed(): Promise<void> {
    return new Promise((resolve) => {
      if (this.socket.readyState === WebSocket.CLOSED) resolve();
      else
        this.socket.addEventListener("close", () => resolve(), { once: true });
    });
  }

  async drive(
    op: Op,
    args: Array<string> = [],
    target?: string,
    timeout = ANSWER_LIMIT,
  ): Promise<unknown> {
    return this.ask(
      (id) =>
        this.post({
          channel: "drive",
          id,
          op,
          args,
          ...(target != null && { target }),
        }),
      timeout,
      `drive ${op} on ${target ?? "the device"} got no answer`,
    );
  }

  close(): void {
    this.socket.close();
  }
}
