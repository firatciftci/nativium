import { cookies } from "next/headers";
import { SendForm } from "./send-form";

export const dynamic = "force-dynamic";

export default async function FormPage() {
  const user = (await cookies()).get("user")?.value ?? "nobody";
  return (
    <main>
      <h1>Form</h1>
      <p className="user">Signed in: {user}</p>
      <SendForm />
      <a className="again" href="/form?again=1">
        Again
      </a>
    </main>
  );
}
