import { createFileRoute, Link } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { useState } from "react";

const getItems = createServerFn({ method: "GET" }).handler(() => [
  "Item 1",
  "Item 2",
]);

export const Route = createFileRoute("/")({
  loader: async () => getItems(),
  component: Home,
});

function Home() {
  const items = Route.useLoaderData();
  const [count, setCount] = useState(0);
  const [name, setName] = useState("");
  return (
    <main>
      <h1>TanStack Start</h1>
      <button className="count" onClick={() => setCount(count + 1)}>
        Count: {count}
      </button>
      <input
        className="name"
        value={name}
        onChange={(event) => setName(event.currentTarget.value)}
      />
      <p className="echo">Hello, {name === "" ? "nobody" : name}</p>
      <ul>
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
      <Link className="about" to="/about">
        About
      </Link>
    </main>
  );
}
