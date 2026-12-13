import { createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { useState } from "react";

const getGreeting = createServerFn({ method: "GET" }).handler(
  () => "Welcome to Nativium",
);

export const Route = createFileRoute("/")({
  loader: async () => getGreeting(),
  component: Home,
});

function Home() {
  const greeting = Route.useLoaderData();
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
