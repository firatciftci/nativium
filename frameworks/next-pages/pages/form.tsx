import type { GetServerSideProps } from "next";

export const getServerSideProps: GetServerSideProps<{ user: string }> = async ({
  req,
}) => ({ props: { user: req.cookies["user"] ?? "nobody" } });

export default function FormPage({ user }: { user: string }) {
  return (
    <main>
      <h1>Form</h1>
      <p className="user">Signed in: {user}</p>
      <a className="again" href="/form?again=1">
        Again
      </a>
    </main>
  );
}
