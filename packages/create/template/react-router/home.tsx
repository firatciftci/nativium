import { useState } from "react";
import { useLoaderData } from "react-router";

export function loader() {
  return { greeting: "Welcome to Nativium" };
}

export default function Home() {
  const { greeting } = useLoaderData<typeof loader>();
  const [count, setCount] = useState(0);
  return (
    <main>
      <h1>{greeting}</h1>
      <p>
        Edit this component and save to see the change on every connected
        device.
      </p>
      <button onClick={() => setCount(count + 1)}>Count: {count}</button>
    </main>
  );
}
