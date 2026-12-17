export const platform: "native" | "web" = "web";

export function beforeFlush(listener: () => void): void {
  void listener;
}
