export type HeadlessCrash = {
  reason: "" | "oom" | "unresponsive";
  visible: boolean;
  url: string;
  data: string;
  time: number;
  trace: string;
};

export class HeadlessCrashReports {
  url = "";
  data = "{}";
  readonly crashes: Array<HeadlessCrash> = [];

  crash({
    reason = "",
    visible = true,
    trace = "",
  }: {
    reason?: HeadlessCrash["reason"];
    visible?: boolean;
    trace?: string;
  } = {}): void {
    this.crashes.push({
      reason,
      visible,
      url: this.url,
      data: this.data,
      time: Date.now(),
      trace,
    });
  }

  stubs(): Record<string, (...args: Array<never>) => unknown> {
    return {
      remember: (url: string, data: string) => {
        this.url = url;
        this.data = data;
      },
      takeCrashes: async () => this.crashes.splice(0),
    };
  }
}
