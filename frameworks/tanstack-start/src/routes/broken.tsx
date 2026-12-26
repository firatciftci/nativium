import { createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";

const fail = createServerFn({ method: "GET" }).handler((): string => {
  throw new Error("Broken on purpose");
});

export const Route = createFileRoute("/broken")({
  loader: async () => fail(),
  component: () => <h1>Broken</h1>,
  errorComponent: () => <h1>Failed</h1>,
});
