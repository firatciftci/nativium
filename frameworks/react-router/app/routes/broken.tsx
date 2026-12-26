export function loader() {
  throw new Response("Broken on purpose", { status: 503 });
}

export default function Broken() {
  return <h1>Broken</h1>;
}
