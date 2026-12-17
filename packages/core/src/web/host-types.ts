export type HostHook = {
  name: string;
  matches: (value: object) => boolean;
  clone?: (value: object) => Array<number>;
  transfer?: (value: object) => Array<number>;
  isDetached?: (value: object) => boolean;
  refuse?: (value: object) => string | null;
  ports?: (value: object) => Array<object>;
  untransferred?: string;
  unstorable?: string;
  detached?: (index: number) => string;
  create: (values: Array<number>, ports: Array<object>) => object;
};

const hostHooks = new Map<string, HostHook>();

const lazyHostTypes = new Map<string, () => unknown>();

export function registerHostType(hook: HostHook): void {
  hostHooks.set(hook.name, hook);
}

export function registerLazyHostType(name: string, load: () => unknown): void {
  lazyHostTypes.set(name, load);
}

export function hostHookOf(value: object): HostHook | null {
  for (const hook of hostHooks.values()) if (hook.matches(value)) return hook;
  return null;
}

export function hostHookNamed(name: string): HostHook | undefined {
  if (!hostHooks.has(name)) lazyHostTypes.get(name)?.();
  return hostHooks.get(name);
}

export const workerTransform: {
  isWorker: (value: unknown) => boolean;
  post: (
    worker: unknown,
    value: unknown,
    prefix: string,
    transfer: Array<unknown>,
  ) => void;
} = { isWorker: () => false, post: () => {} };
