type Callback<Args extends Array<unknown>, Result> = (...args: Args) => Result;

export const callbackRealms = {
  registering: (_callback: unknown): object | null => null,
  run: <T>(_callback: object, _registrar: object | null, run: () => T): T =>
    run(),
};

export function held<Args extends Array<unknown>, Result>(
  callback: Callback<Args, Result>,
): Callback<Args, Result> {
  const registrar = callbackRealms.registering(callback);
  return function (this: unknown, ...args: Args): Result {
    return callbackRealms.run<Result>(callback, registrar, () =>
      Reflect.apply(callback, this, args),
    );
  };
}
