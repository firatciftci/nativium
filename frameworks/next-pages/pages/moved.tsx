export const getServerSideProps = async () => ({
  redirect: { destination: "/form", permanent: false },
});

export default function Moved() {
  return <h1>Moved</h1>;
}
