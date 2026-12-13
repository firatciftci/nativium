export type HeadlessAudioSessionState = "inactive" | "active" | "interrupted";

export class HeadlessAudioSession {
  private readonly emit: (state: HeadlessAudioSessionState) => void;
  private isWanted = false;
  private isInterrupted = false;

  readonly types: Array<string> = [];

  constructor(emit: (state: HeadlessAudioSessionState) => void) {
    this.emit = emit;
  }

  interrupt(): void {
    this.isInterrupted = true;
    if (this.isWanted) this.emit("interrupted");
  }

  resume(): void {
    this.isInterrupted = false;
    if (this.isWanted) this.emit("active");
  }

  stubs(): Record<string, (...args: Array<never>) => unknown> {
    return {
      setType: (type: string) => {
        this.types.push(type);
      },
      setActive: (isActive: boolean) => {
        this.isWanted = isActive;
        this.emit(
          !isActive
            ? "inactive"
            : this.isInterrupted
              ? "interrupted"
              : "active",
        );
      },
    };
  }
}
