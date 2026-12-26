import type { GetServerSideProps } from "next";

export const getServerSideProps: GetServerSideProps = async ({ res }) => {
  res.setHeader("Set-Cookie", "user=Ada; Path=/");
  return { redirect: { destination: "/form", permanent: false } };
};

export default function SignIn() {
  return <h1>Sign in</h1>;
}
