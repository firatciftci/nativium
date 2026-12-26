"use client";

import { redirect } from "next/navigation";
import { useState, useTransition } from "react";
import { leave } from "./actions";
import { safely } from "./safely";

export function Leave() {
  const [result, setResult] = useState("");
  const [, startTransition] = useTransition();
  const send = (): void =>
    startTransition(async () => {
      const local = await safely(() => redirect("/about")).catch(() => "");
      setResult(local === "" ? await leave() : local);
    });
  return (
    <button className="leave" onClick={send}>
      Leave {result}
    </button>
  );
}
