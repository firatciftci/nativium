"use server";

import { redirect } from "next/navigation";
import { safely } from "./safely";

export async function greet(name: string): Promise<string> {
  return `Hello from the server, ${name}`;
}

export async function leave(): Promise<string> {
  return safely(() => redirect("/about"));
}
