"use client";

import Link from "next/link";

export default function Failure() {
  return (
    <main>
      <h1>Failed</h1>
      <Link className="home" href="/">
        Home
      </Link>
    </main>
  );
}
