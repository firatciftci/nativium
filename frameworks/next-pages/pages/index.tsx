import type { InferGetStaticPropsType } from "next";
import Head from "next/head";
import Link from "next/link";
import { Counter } from "../components/counter";

export const getStaticProps = async () => ({
  props: { items: ["Item 1", "Item 2"] },
});

export default function Home({
  items,
}: InferGetStaticPropsType<typeof getStaticProps>) {
  return (
    <main>
      <Head>
        <title>Home</title>
      </Head>
      <h1>Next.js</h1>
      <Counter />
      <ul>
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
      <Link className="about" href="/about">
        About
      </Link>
      <Link className="post" href="/posts/first">
        First post
      </Link>
      <Link className="news" href="/news/second">
        Second post
      </Link>
      <Link className="docs" href="/docs/a/b">
        Docs
      </Link>
      <Link className="initial" href="/initial">
        Initial
      </Link>
      <Link className="item" href="/item/7?tab=notes">
        Item 7
      </Link>
      <Link className="turkish" href="/about" locale="tr">
        Türkçe
      </Link>
      <Link className="missing" href="/missing">
        Missing
      </Link>
      <Link className="broken" href="/broken">
        Broken
      </Link>
      <Link className="members" href="/members">
        Members
      </Link>
    </main>
  );
}
