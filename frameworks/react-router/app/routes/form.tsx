import { data, Form, useActionData, useLoaderData } from "react-router";

export function loader({ request }: { request: Request }) {
  const cookie = request.headers.get("cookie") ?? "";
  return { user: /user=(\w+)/.exec(cookie)?.[1] ?? "nobody" };
}

export async function action({ request }: { request: Request }) {
  const who = String((await request.formData()).get("who"));
  return data(
    { sent: `Hello from the action, ${who}` },
    { headers: { "Set-Cookie": `user=${who}; Path=/` } },
  );
}

export default function FormPage() {
  const { user } = useLoaderData<typeof loader>();
  const answer = useActionData<typeof action>();
  return (
    <main>
      <h1>Form</h1>
      <p className="user">Signed in: {user}</p>
      <p className="sent">{answer?.sent ?? "Not sent"}</p>
      <Form method="post">
        <input name="who" defaultValue="Ada" />
        <button className="send">Send</button>
      </Form>
      <Form method="post" reloadDocument>
        <input name="who" defaultValue="Bob" />
        <button className="post">Post</button>
      </Form>
      <a className="again" href="/form?again=1">
        Again
      </a>
    </main>
  );
}
