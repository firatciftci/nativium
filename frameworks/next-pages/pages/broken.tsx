export async function getServerSideProps() {
  throw new Error("The database is down");
}

export default function Broken() {
  return <h1>Broken</h1>;
}
