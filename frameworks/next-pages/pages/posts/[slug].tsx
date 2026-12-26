import type { GetStaticPaths, GetStaticProps } from "next";

export const getStaticPaths: GetStaticPaths = async () => ({
  paths: [{ params: { slug: "first" }, locale: "en" }],
  fallback: "blocking",
});

export const getStaticProps: GetStaticProps<{ slug: string }> = async ({
  params,
}) => ({ props: { slug: String(params?.["slug"]) } });

export default function Post({ slug }: { slug: string }) {
  return (
    <main>
      <h1>Post</h1>
      <p className="message">{slug}</p>
    </main>
  );
}
