"use server";

export async function greet(name: string): Promise<string> {
  return `Hello from the server, ${name}`;
}
