import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/sign-in")({
  server: {
    handlers: {
      GET: () =>
        new Response(null, {
          status: 302,
          headers: { Location: "/form", "Set-Cookie": "user=Ada; Path=/" },
        }),
    },
  },
});
