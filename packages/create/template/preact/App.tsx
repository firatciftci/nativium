import type { VNode } from "preact";
import { useState } from "preact/hooks";

export function App(): VNode {
  const [count, setCount] = useState(0);
  return (
    <main>
      <h1>Welcome to Nativium</h1>
      <p>
        Edit this component and save to see the change on every connected
        device.
      </p>
      <button onClick={() => setCount(count + 1)}>Count: {count}</button>
    </main>
  );
}
