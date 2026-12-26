import { useState } from "react";

export function Counter() {
  const [count, setCount] = useState(0);
  const [name, setName] = useState("");
  const [greeting, setGreeting] = useState("");
  return (
    <>
      <button className="count" onClick={() => setCount(count + 1)}>
        Count: {count}
      </button>
      <input
        className="name"
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <p className="echo">Hello, {name === "" ? "nobody" : name}</p>
      <button
        className="greet"
        onClick={async () => {
          const response = await fetch("/api/greet?name=Ada");
          setGreeting(
            ((await response.json()) as { greeting: string }).greeting,
          );
        }}
      >
        Greet
      </button>
      <p className="greeting">{greeting}</p>
    </>
  );
}
