"use server";

import { cookies } from "next/headers";

export async function send(_: string, form: FormData): Promise<string> {
  const who = String(form.get("who"));
  (await cookies()).set("user", who, { path: "/" });
  return `Hello from the action, ${who}`;
}
