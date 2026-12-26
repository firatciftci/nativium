"use client";

import { useState } from "react";
import { greet } from "./actions";

export function Counter() {
  const [count, setCount] = useState(0);
  const [greeting, setGreeting] = useState("");
  return (
    <>
      <button className="count" onClick={() => setCount(count + 1)}>
        Count: {count}
      </button>
      <button
        className="greet"
        onClick={async () => setGreeting(await greet("Ada"))}
      >
        Greet
      </button>
      <p className="greeting">{greeting}</p>
    </>
  );
}
