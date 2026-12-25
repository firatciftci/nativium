import { callbackRealms } from "#web/callback-realms";
import { idl } from "#web/idl";
import { runScript } from "#web/rendering";

type Request = {
  callback: (...args: Array<unknown>) => unknown;
  registrar: object | null;
  timer: ReturnType<typeof setTimeout> | null;
  due: number;
};

const INTERNAL = Symbol("idle deadline");
const LONG_PERIOD = 50;
const FRAME_PERIOD = 1000 / 60;
const LONGEST_DELAY = 2_147_483_647;
const NativePromise = Promise;

const deadlines = new WeakMap<
  IdleDeadline,
  { at: number; didTimeout: boolean }
>();
const pending = new Map<number, Request>();
const period = {
  next: 0,
  isScheduled: false,
  hasFrame: (): boolean => false,
  afterFrame: (run: () => void): void => {
    setTimeout(run, 0);
  },
};

function failure(method: string): string {
  return `Failed to execute '${method}' on 'Window': `;
}

function deadlineOf(target: unknown): { at: number; didTimeout: boolean } {
  const found = deadlines.get(target as IdleDeadline);
  if (found == null) throw new TypeError("Illegal invocation");
  return found;
}

class IdleDeadline {
  constructor(key?: unknown) {
    if (key !== INTERNAL)
      throw new TypeError(
        "Failed to construct 'IdleDeadline': Illegal constructor",
      );
  }

  get didTimeout(): boolean {
    return deadlineOf(this).didTimeout;
  }

  timeRemaining(): number {
    const remaining = deadlineOf(this).at - performance.now();
    return Math.max(0, Math.floor(remaining * 10 + 1e-6) / 10);
  }
}

idl(IdleDeadline);

function report(error: unknown): void {
  const reporter: unknown = Reflect.get(globalThis, "reportError");
  if (typeof reporter === "function")
    Reflect.apply(reporter, globalThis, [error]);
}

function invoke(request: Request, at: number, didTimeout: boolean): void {
  if (request.timer != null) clearTimeout(request.timer);
  const deadline = new IdleDeadline(INTERNAL);
  deadlines.set(deadline, { at, didTimeout });
  try {
    const { callback, registrar } = request;
    callbackRealms.run(callback, registrar, () =>
      runScript("IdleRequestCallback", "user-callback", callback, [deadline]),
    );
  } catch (error) {
    report(error);
  }
}

function step(runnable: Array<number>, at: number): void {
  const handle = runnable.find((candidate) => pending.has(candidate));
  const request = handle == null ? undefined : pending.get(handle);
  if (handle == null || request == null || performance.now() >= at) {
    schedule();
    return;
  }
  pending.delete(handle);
  const now = performance.now();
  if (request.due <= now) invoke(request, now, true);
  else invoke(request, at, false);
  void NativePromise.resolve().then(() => {
    step(
      runnable.filter((candidate) => candidate !== handle),
      at,
    );
  });
}

function startPeriod(): void {
  period.isScheduled = false;
  const length = period.hasFrame() ? FRAME_PERIOD : LONG_PERIOD;
  step([...pending.keys()], performance.now() + length);
}

function schedule(): void {
  if (period.isScheduled || pending.size === 0) return;
  period.isScheduled = true;
  setTimeout(() => {
    if (period.hasFrame()) period.afterFrame(startPeriod);
    else startPeriod();
  }, 0);
}

function requestIdleCallback(...args: Array<unknown>): number {
  if (args.length === 0)
    throw new TypeError(
      `${failure("requestIdleCallback")}1 argument required, but only 0 present.`,
    );
  const [callback, options] = args;
  if (typeof callback !== "function")
    throw new TypeError(
      `${failure("requestIdleCallback")}parameter 1 is not of type 'Function'.`,
    );
  if (
    options != null &&
    typeof options !== "object" &&
    typeof options !== "function"
  )
    throw new TypeError(
      `${failure("requestIdleCallback")}The provided value is not of type 'IdleRequestOptions'.`,
    );
  const timeout =
    options == null ? 0 : Number(Reflect.get(options, "timeout") ?? 0) >>> 0;
  period.next += 1;
  const handle = period.next;
  const request: Request = {
    callback: callback as Request["callback"],
    registrar: callbackRealms.registering(callback),
    timer: null,
    due: timeout > 0 ? performance.now() + timeout : Infinity,
  };
  if (timeout > 0 && timeout <= LONGEST_DELAY)
    request.timer = setTimeout(() => {
      if (!pending.has(handle)) return;
      pending.delete(handle);
      invoke(request, performance.now(), true);
    }, timeout);
  pending.set(handle, request);
  schedule();
  return handle;
}

function cancelIdleCallback(...args: Array<unknown>): void {
  if (args.length === 0)
    throw new TypeError(
      `${failure("cancelIdleCallback")}1 argument required, but only 0 present.`,
    );
  const handle = Number(args[0]) >>> 0;
  const request = pending.get(handle);
  if (request == null) return;
  if (request.timer != null) clearTimeout(request.timer);
  pending.delete(handle);
}

for (const method of [requestIdleCallback, cancelIdleCallback])
  Object.defineProperty(method, "length", { value: 1 });

export function installIdleCallbacks(
  define: (name: string, value: unknown) => void,
  frames: { has: () => boolean; after: (run: () => void) => void },
): void {
  period.hasFrame = frames.has;
  period.afterFrame = frames.after;
  define("requestIdleCallback", requestIdleCallback);
  define("cancelIdleCallback", cancelIdleCallback);
  define("IdleDeadline", IdleDeadline);
}
