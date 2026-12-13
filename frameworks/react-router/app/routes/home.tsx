import { useState } from "react";
import { Link, useLoaderData } from "react-router";

export function loader() {
  return { items: ["Item 1", "Item 2"] };
}

export default function Home() {
  const { items } = useLoaderData<typeof loader>();
  const [count, setCount] = useState(0);
  const [name, setName] = useState("");
  return (
    <main>
      <h1>React Router</h1>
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
