import Link from "next/link";
import { Counter } from "./counter";
import { Echo } from "./echo";
import { Leave } from "./leave";

export default async function Home() {
  const items = ["Item 1", "Item 2"];
  return (
    <main>
      <h1>Next.js</h1>
      <Counter />
      <Echo />
      <Leave />
      <ul>
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
      <Link className="about" href="/about">
        About
      </Link>
    </main>
  );
}
