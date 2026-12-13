import { useState } from "preact/hooks";

export function App() {
  const [count, setCount] = useState(0);
  const [name, setName] = useState("");
  return (
    <main>
      <h1>Preact</h1>
      <button class="count" onClick={() => setCount(count + 1)}>
        Count: {count}
      </button>
      <input
        class="name"
        value={name}
        onInput={(event) => setName(event.currentTarget.value)}
      />
      <p class="echo">Hello, {name === "" ? "nobody" : name}</p>
      <ul>
        {Array.from({ length: count }, (_, index) => (
          <li key={index}>Item {index + 1}</li>
        ))}
      </ul>
    </main>
  );
}
