export const dynamic = "force-dynamic";

export default async function Broken() {
  await Promise.reject(new Error("Broken on purpose"));
  return <h1>Broken</h1>;
}
