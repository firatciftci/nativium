import { createMemo, createSignal, For } from "solid-js";

export function App() {
  const [count, setCount] = createSignal(0);
  const [name, setName] = createSignal("");
  const items = createMemo(() =>
    Array.from({ length: count() }, (_, index) => index + 1),
  );
  return (
    <main>
      <h1>Solid</h1>
      <button class="count" onClick={() => setCount(count() + 1)}>
        Count: {count()}
      </button>
      <input
        class="name"
        value={name()}
        onInput={(event) => setName(event.currentTarget.value)}
      />
      <p class="echo">Hello, {name() === "" ? "nobody" : name()}</p>
      <ul>
        <For each={items()}>{(item) => <li>Item {item}</li>}</For>
      </ul>
    </main>
  );
}
