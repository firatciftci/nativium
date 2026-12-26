import { createFileRoute, redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";

const move = createServerFn({ method: "GET" }).handler(() => {
  throw redirect({ to: "/form" });
});

export const Route = createFileRoute("/moved")({
  loader: async () => move(),
  component: () => <h1>Moved</h1>,
});
