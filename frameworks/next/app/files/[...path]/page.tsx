type Params = { params: Promise<{ path: Array<string> }> };

export default async function File({ params }: Params) {
  const { path } = await params;
  return (
    <main>
      <h1>File</h1>
      <p className="path">{path.join("/")}</p>
    </main>
  );
}
