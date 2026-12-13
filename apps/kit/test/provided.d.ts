import "vitest";

declare module "vitest" {
  export interface ProvidedContext {
    chromium: string;
  }
}
