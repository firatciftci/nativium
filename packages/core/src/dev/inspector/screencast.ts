import { host } from "#host";
import type { Emit } from "./dom.ts";

const INTERVAL = 100;

export class Screencast {
  private readonly emit: Emit;
  private isRunning = false;
  private isWaiting = false;
  private frame = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(emit: Emit) {
    this.emit = emit;
  }

  private isCapturing(): boolean {
    return this.isRunning && !this.isWaiting;
  }

  private async capture(): Promise<void> {
    if (!this.isCapturing()) return;
    const data = await host().screenshot?.();
    if (data == null || !this.isCapturing()) return;
    this.isWaiting = true;
    this.emit("Page.screencastFrame", {
      data,
      sessionId: ++this.frame,
      metadata: {
        offsetTop: 0,
        pageScaleFactor: 1,
        deviceWidth: innerWidth,
        deviceHeight: innerHeight,
        scrollOffsetX: scrollX,
        scrollOffsetY: scrollY,
        timestamp: Date.now() / 1000,
      },
    });
  }

  start(): void {
    if (this.isRunning) return;
    this.isRunning = true;
    this.isWaiting = false;
    void this.capture();
  }

  acknowledge(): void {
    this.isWaiting = false;
    if (this.timer != null) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.capture();
    }, INTERVAL);
  }

  stop(): void {
    this.isRunning = false;
    if (this.timer != null) clearTimeout(this.timer);
    this.timer = null;
  }
}
