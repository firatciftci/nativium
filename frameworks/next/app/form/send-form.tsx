"use client";

import { useActionState } from "react";
import { send } from "./actions";

export function SendForm() {
  const [sent, action] = useActionState(send, "Not sent");
  return (
    <>
      <p className="sent">{sent}</p>
      <form action={action}>
        <input name="who" defaultValue="Ada" />
        <button className="send">Send</button>
      </form>
    </>
  );
}
