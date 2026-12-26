import { redirect } from "react-router";

export function loader() {
  return redirect("/form");
}

export default function Moved() {
  return <h1>Moved</h1>;
}
