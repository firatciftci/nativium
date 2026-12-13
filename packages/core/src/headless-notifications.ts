export type HeadlessNotification = {
  id: string;
  key: string;
  title: string;
  body: string;
  isSilent: boolean;
  isRenotify: boolean;
  requiresInteraction: boolean;
  buttons: Array<{ action: string; title: string }>;
  timestamp: number;
};

type Emit = (event: string, detail: unknown) => void;

export class HeadlessNotifications {
  private readonly emit: Emit;

  readonly shown: Array<HeadlessNotification> = [];

  permission = "default";

  constructor(emit: Emit) {
    this.emit = emit;
  }

  click(id: string, action = ""): void {
    this.emit("responded", { id, action, isClosed: false });
  }

  dismiss(id: string): void {
    const index = this.shown.findIndex((request) => request.id === id);
    if (index !== -1) this.shown.splice(index, 1);
    this.emit("responded", { id, action: "", isClosed: true });
  }

  stubs(): Record<string, (...args: Array<never>) => unknown> {
    return {
      permission: () => this.permission,
      show: async (request: HeadlessNotification) => {
        const index = this.shown.findIndex((item) => item.key === request.key);
        if (index !== -1) this.shown.splice(index, 1);
        this.shown.push(request);
      },
      displayed: async () => this.shown.map((request) => request.id),
      close: (keys: Array<string>) => {
        for (const key of keys) {
          const index = this.shown.findIndex((item) => item.key === key);
          if (index !== -1) this.shown.splice(index, 1);
        }
      },
    };
  }
}
