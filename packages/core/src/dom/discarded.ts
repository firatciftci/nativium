import System from "#web/system.native";

const discarded: { value?: boolean } = {};

export function wasDiscarded(): boolean {
  discarded.value ??= System.supported && System.wasDiscarded();
  return discarded.value;
}
