import { redirect } from "react-router";

export function loader() {
  return redirect("/form", { headers: { "Set-Cookie": "user=Ada; Path=/" } });
}
