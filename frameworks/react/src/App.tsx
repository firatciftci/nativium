import { useState } from "react";

export function App() {
  const [count, setCount] = useState(0);
  const [name, setName] = useState("");
  return (
    <main>
      <h1>React</h1>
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
        {Array.from({ length: count }, (_, index) => (
          <li key={index}>Item {index + 1}</li>
        ))}
      </ul>
    </main>
  );
}
