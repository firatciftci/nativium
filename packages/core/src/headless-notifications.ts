export type HeadlessNotification = {
  id: string;
  key: string;
  title: string;
  body: string;
  isSilent: boolean;
  isRenotify: boolean;
  icon: string;
  image: string;
  badge: string;
  vibrate: Array<number>;
  buttons: Array<{ action: string; title: string; icon: string }>;
  timestamp: number;
  showAt: number;
  record: string;
};

type Emit = (event: string, detail: unknown) => void;

export class HeadlessNotifications {
  private readonly emit: Emit;

  readonly shown: Array<HeadlessNotification> = [];
  readonly scheduled: Array<HeadlessNotification> = [];

  permission = "default";

  constructor(emit: Emit) {
    this.emit = emit;
  }

  private remove(list: Array<HeadlessNotification>, key: string): void {
    const index = list.findIndex((item) => item.key === key);
    if (index !== -1) list.splice(index, 1);
  }

  private recordOf(id: string): string {
    return this.shown.find((request) => request.id === id)?.record ?? "";
  }

  click(id: string, action = ""): void {
    this.emit("responded", {
      id,
      action,
      isClosed: false,
      record: this.recordOf(id),
    });
  }

  trigger(now = Date.now()): void {
    const due = this.scheduled.filter((item) => item.showAt <= now);
    for (const request of due) {
      this.remove(this.scheduled, request.key);
      this.remove(this.shown, request.key);
      this.shown.push(request);
    }
  }

  dismiss(id: string): void {
    const record = this.recordOf(id);
    const index = this.shown.findIndex((request) => request.id === id);
    if (index !== -1) this.shown.splice(index, 1);
    this.emit("responded", { id, action: "", isClosed: true, record });
  }

  stubs(): Record<string, (...args: Array<never>) => unknown> {
    return {
      permission: () => this.permission,
      show: async (request: HeadlessNotification) => {
        this.remove(this.scheduled, request.key);
        this.remove(this.shown, request.key);
        if (request.showAt > Date.now()) this.scheduled.push(request);
        else this.shown.push(request);
      },
      displayed: async () =>
        this.shown.map(({ id, record }) => ({ id, record })),
      scheduled: async () => this.scheduled.map((request) => request.id),
      close: (keys: Array<string>) => {
        for (const key of keys) {
          this.remove(this.shown, key);
          this.remove(this.scheduled, key);
        }
      },
    };
  }
}
