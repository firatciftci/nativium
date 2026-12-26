import Link from "next/link";

export const dynamic = "force-dynamic";

export default async function About() {
  const message = await Promise.resolve("From the server");
  return (
    <main>
      <h1>About</h1>
      <p className="message">{message}</p>
      <Link className="home" href="/">
        Home
      </Link>
      <Link className="to-form" href="/form" prefetch={false}>
        Form
      </Link>
      <Link className="to-moved" href="/moved" prefetch={false}>
        Moved
      </Link>
      <Link className="to-broken" href="/broken" prefetch={false}>
        Broken
      </Link>
      <Link className="to-missing" href="/missing" prefetch={false}>
        Missing
      </Link>
      <a className="to-sign-in" href="/sign-in">
        Sign in
      </a>
    </main>
  );
}
