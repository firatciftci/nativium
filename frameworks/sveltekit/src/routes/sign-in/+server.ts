import type { RequestHandler } from "./$types";
import { redirect } from "@sveltejs/kit";

export const GET: RequestHandler = ({ cookies }) => {
  cookies.set("user", "Ada", { path: "/" });
  redirect(302, "/form");
};
