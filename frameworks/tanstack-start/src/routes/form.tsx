import { createFileRoute, useRouter } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { getCookie, setCookie } from "@tanstack/react-start/server";
import { useState } from "react";

const getUser = createServerFn({ method: "GET" }).handler(
  () => getCookie("user") ?? "nobody",
);

const send = createServerFn({ method: "POST" })
  .validator((form: FormData) => form)
  .handler(({ data }) => {
    const who = String(data.get("who"));
    setCookie("user", who, { path: "/" });
    return `Hello from the action, ${who}`;
  });

export const Route = createFileRoute("/form")({
  loader: async () => getUser(),
  component: FormPage,
});

function FormPage() {
  const user = Route.useLoaderData();
  const router = useRouter();
  const [sent, setSent] = useState("Not sent");
  return (
    <main>
      <h1>Form</h1>
      <p className="user">Signed in: {user}</p>
      <p className="sent">{sent}</p>
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          setSent(await send({ data: new FormData(event.currentTarget) }));
          await router.invalidate();
        }}
      >
        <input name="who" defaultValue="Ada" />
        <button className="send">Send</button>
      </form>
      <a className="again" href="/form?again=1">
        Again
      </a>
    </main>
  );
}
