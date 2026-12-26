import type { APIRoute } from "astro";

export const GET: APIRoute = ({ cookies, redirect }) => {
  cookies.set("user", "Ada", { path: "/" });
  return redirect("/form");
};
