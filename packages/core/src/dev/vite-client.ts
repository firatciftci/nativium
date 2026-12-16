import { devState } from "#dev/state";

export function createHotContext(url: string): unknown {
  return devState().hotContext?.(url);
}

export function injectQuery(url: string): string {
  return url;
}

export { removeStyle, updateStyle } from "#dom/imported-styles";
