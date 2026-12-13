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
    </main>
  );
}
