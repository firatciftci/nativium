import type { GetServerSideProps } from "next";
import Link from "next/link";
import { useRouter } from "next/router";

export const getServerSideProps: GetServerSideProps<{
  message: string;
}> = async ({ query, locale }) => {
  if (query["to"] === "login")
    return { redirect: { destination: "/about?from=login", permanent: false } };
  return {
    props: { message: locale === "tr" ? "Sunucudan" : "From the server" },
  };
};

export default function About({ message }: { message: string }) {
  const { asPath, locale } = useRouter();
  return (
    <main>
      <h1>About</h1>
      <p className="message">{message}</p>
      <p className="path">
        {locale} {asPath}
      </p>
      <Link className="home" href="/">
        Home
      </Link>
      <Link className="to-moved" href="/moved">
        Moved
      </Link>
      <Link className="to-broken" href="/broken">
        Broken
      </Link>
      <Link className="to-missing" href="/missing">
        Missing
      </Link>
      <a className="to-sign-in" href="/sign-in">
        Sign in
      </a>
    </main>
  );
}
