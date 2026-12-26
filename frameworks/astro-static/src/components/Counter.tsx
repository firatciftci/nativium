import { useState } from "react";

export function Counter() {
  const [count, setCount] = useState(0);
  const [name, setName] = useState("");
  const [sent, setSent] = useState("nobody");
  return (
    <>
      <button className="count" onClick={() => setCount(count + 1)}>
        Count: {count}
      </button>
      <input
        className="name"
        value={name}
        onChange={(event) => setName(event.currentTarget.value)}
      />
      <p className="echo">Hello, {name === "" ? "nobody" : name}</p>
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
    </>
  );
}
