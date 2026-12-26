"use client";

import { useState } from "react";

export function Echo() {
  const [name, setName] = useState("");
  return (
    <>
      <input
        className="name"
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <p className="echo">Hello, {name === "" ? "nobody" : name}</p>
    </>
  );
}
