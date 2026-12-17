export function fail(message: string): void {
  const reason = message.concat("!");
  throw new Error(reason);
}

if (import.meta.hot) import.meta.hot.accept();
