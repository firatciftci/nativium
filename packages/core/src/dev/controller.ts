import type { DevEvent, Device, Message, Op } from "./protocol.ts";
import { HUB_PATH } from "./protocol.ts";

type Waiter = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
};

export class Controller {
  static async connect(url: string): Promise<Controller> {
    const socket = new WebSocket(new URL(HUB_PATH, url.replace(/^http/, "ws")));
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener("open", () => resolve(), { once: true });
      socket.addEventListener(
        "error",
        () =>
          reject(
            new Error(
              `no dev server at ${url}; start one with \`nativium dev\``,
            ),
          ),
        { once: true },
      );
    });
    const controller = new Controller(socket);
    controller.post({ channel: "hello", role: "controller" });
    return controller;
  }

  private readonly socket: WebSocket;
  private readonly waiters = new Map<number, Waiter>();
  private devicesWaiter: ((devices: Array<Device>) => void) | null = null;
  private readonly listeners = new Set<(event: DevEvent) => void>();
  private nextId = 0;

  private constructor(socket: WebSocket) {
    this.socket = socket;
    socket.addEventListener("close", () => {
      for (const waiter of this.waiters.values())
        waiter.reject(
          new Error("the dev server closed the connection before answering"),
        );
      this.waiters.clear();
    });
    socket.addEventListener("message", (event: MessageEvent<string>) => {
      const message = JSON.parse(event.data) as Message;
      switch (message.channel) {
        case "devices": {
          this.devicesWaiter?.(message.devices ?? []);
          this.devicesWaiter = null;
          break;
        }
        case "event": {
          for (const listener of this.listeners) listener(message.event);
          break;
        }
        case "result": {
          const waiter = this.waiters.get(message.id);
          this.waiters.delete(message.id);
          if ("error" in message) waiter?.reject(new Error(message.error));
          else waiter?.resolve(message.value);
          break;
        }
        default:
      }
    });
  }

  private post(message: Message): void {
    this.socket.send(JSON.stringify(message));
  }

  async devices(): Promise<Array<Device>> {
    const devices = new Promise<Array<Device>>((resolve) => {
      this.devicesWaiter = resolve;
    });
    this.post({ channel: "devices" });
    return devices;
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
    timeout = 120_000,
  ): Promise<unknown> {
    if (this.socket.readyState !== WebSocket.OPEN)
      throw new Error("the dev server closed the connection before answering");
    const id = ++this.nextId;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const result = new Promise<unknown>((resolve, reject) => {
      this.waiters.set(id, { resolve, reject });
      timer = setTimeout(() => {
        this.waiters.delete(id);
        reject(
          new Error(
            `drive ${op} on ${target ?? "the device"} got no answer in ${timeout / 1000} s`,
          ),
        );
      }, timeout);
    });
    try {
      this.post({
        channel: "drive",
        id,
        op,
        args,
        ...(target != null && { target }),
      });
      return await result;
    } finally {
      clearTimeout(timer);
      this.waiters.delete(id);
    }
  }

  close(): void {
    this.socket.close();
  }
}
