export type HeadlessIdentitySheet = {
  title: string;
  accounts: Array<{ name: string; email: string; picture: string }>;
  button: string;
  disclosure: string;
  message: string;
  login: string;
  background: string;
  color: string;
};

export type HeadlessIdentityAnswer =
  | "dismiss"
  | "continue"
  | "wait"
  | { select: number };

export class HeadlessIdentity {
  private cancelOpen: (() => void) | null = null;
  readonly sheets: Array<HeadlessIdentitySheet> = [];
  readonly signIns: Array<string> = [];
  answer: (sheet: HeadlessIdentitySheet) => HeadlessIdentityAnswer = () =>
    "dismiss";
  signIn: (url: string) => Promise<{ status?: string; token?: string }> =
    async () => ({});

  stubs(): Record<string, (...args: Array<never>) => unknown> {
    return {
      choose: async (request: string) =>
        new Promise<number>((resolve) => {
          const sheet = JSON.parse(request) as HeadlessIdentitySheet;
          this.sheets.push(sheet);
          this.cancelOpen = () => {
            resolve(-1);
          };
          queueMicrotask(() => {
            const answer = this.answer(sheet);
            if (answer === "wait") return;
            this.cancelOpen = null;
            resolve(
              answer === "dismiss"
                ? -1
                : answer === "continue"
                  ? -2
                  : answer.select,
            );
          });
        }),
      signIn: async (url: string) => {
        this.signIns.push(url);
        const { status, token } = await this.signIn(url);
        return JSON.stringify({
          statuses: status == null ? [] : [{ status, around: [] }],
          token,
        });
      },
      cancel: () => {
        this.cancelOpen?.();
        this.cancelOpen = null;
      },
    };
  }
}
