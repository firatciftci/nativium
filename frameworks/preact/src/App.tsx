import { useState } from "preact/hooks";

export function App() {
  const [count, setCount] = useState(0);
  const [name, setName] = useState("");
  const [sent, setSent] = useState("nobody");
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
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setSent(String(new FormData(event.currentTarget).get("who")));
        }}
      >
        <input name="who" defaultValue="Ada" />
        <button class="send">Send</button>
      </form>
      <p class="sent">Sent by {sent}</p>
    </main>
  );
}
