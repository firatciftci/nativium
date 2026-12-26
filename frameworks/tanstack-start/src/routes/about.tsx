import { createFileRoute, Link } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";

const getMessage = createServerFn({ method: "GET" }).handler(
  () => "From the server",
);

export const Route = createFileRoute("/about")({
  loader: async () => getMessage(),
  component: About,
});

function About() {
  const message = Route.useLoaderData();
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
      <Link className="to-missing" to={"/missing" as "/"}>
        Missing
      </Link>
      <a className="to-sign-in" href="/sign-in">
        Sign in
      </a>
    </main>
  );
}
