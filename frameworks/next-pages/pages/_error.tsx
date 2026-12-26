import type { NextPageContext } from "next";

export default function Failure({ statusCode }: { statusCode?: number }) {
  return <h1>Failed: {statusCode ?? "no answer"}</h1>;
}

Failure.getInitialProps = ({ res, err }: NextPageContext) => ({
  statusCode: res?.statusCode ?? err?.statusCode ?? 404,
});
