import type { NextPageContext } from "next";
import Link from "next/link";

export default function Initial({ message }: { message: string }) {
  return (
    <main>
      <h1>Initial</h1>
      <p className="message">{message}</p>
      <Link className="home" href="/">
        Home
      </Link>
    </main>
  );
}

Initial.getInitialProps = async ({ req }: NextPageContext) => ({
  message: req == null ? "From the app" : "From the server",
});
