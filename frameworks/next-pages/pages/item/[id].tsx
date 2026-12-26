import { useRouter } from "next/router";
import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

export default function Item() {
  const { isReady, query } = useRouter();
  const side = useSyncExternalStore(
    subscribe,
    () => "app",
    () => "server",
  );
  return (
    <main>
      <h1>Item</h1>
      <p className="message">
        {String(isReady)} {query["id"]} {query["tab"]} {side}
      </p>
    </main>
  );
}
