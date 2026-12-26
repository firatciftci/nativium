import type { GetServerSideProps } from "next";

export const getServerSideProps: GetServerSideProps<{
  parts: Array<string>;
}> = async ({ params }) => ({
  props: { parts: [params?.["path"] ?? []].flat() },
});

export default function Docs({ parts }: { parts: Array<string> }) {
  return (
    <main>
      <h1>Docs</h1>
      <p className="message">{parts.join(" / ")}</p>
    </main>
  );
}
