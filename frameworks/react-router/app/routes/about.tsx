import { Link, useLoaderData } from "react-router";

export function loader() {
  return { message: "From the server" };
}

export default function About() {
  const { message } = useLoaderData<typeof loader>();
  return (
    <main>
      <h1>About</h1>
      <p className="message">{message}</p>
      <Link className="home" to="/">
        Home
      </Link>
    </main>
  );
}
