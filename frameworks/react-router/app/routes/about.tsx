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
      <Link className="to-form" to="/form">
        Form
      </Link>
      <Link className="to-moved" to="/moved">
        Moved
      </Link>
      <Link className="to-broken" to="/broken">
        Broken
      </Link>
      <Link className="to-missing" to="/missing">
        Missing
      </Link>
      <a className="to-sign-in" href="/sign-in">
        Sign in
      </a>
    </main>
  );
}
