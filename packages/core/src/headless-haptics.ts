export class HeadlessHaptics {
  readonly played: Array<string> = [];

  stubs(): Record<string, (...args: Array<never>) => unknown> {
    return {
      impact: (style: string) => {
        this.played.push(`impact ${style}`);
      },
      notification: (type: string) => {
        this.played.push(`notification ${type}`);
      },
      selection: () => {
        this.played.push("selection");
      },
    };
  }
}
