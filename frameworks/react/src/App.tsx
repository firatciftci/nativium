import { useState } from "react";
import sheet from "./sheet.css?url";

export function App() {
  const [count, setCount] = useState(0);
  const [name, setName] = useState("");
  const [sent, setSent] = useState("nobody");
  return (
    <main>
      <link rel="stylesheet" href={sheet} precedence="default" />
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
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setSent(String(new FormData(event.currentTarget).get("who")));
        }}
      >
        <input name="who" defaultValue="Ada" />
        <button className="send">Send</button>
      </form>
      <p className="sent">Sent by {sent}</p>
    </main>
  );
}
