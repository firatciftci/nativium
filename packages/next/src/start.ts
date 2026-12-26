const FLIGHT = "text/x-component";

export function showErrorPages(): void {
  const network = fetch;
  let isStarting = true;
  const shown: typeof fetch = async (input, init) => {
    const response = await network(input, init);
    if (!isStarting || new Headers(init?.headers).get("rsc") !== "1")
      return response;
    isStarting = false;
    const type = response.headers.get("content-type") ?? "";
    return response.ok || !type.startsWith(FLIGHT)
      ? response
      : new Response(response.body, { headers: response.headers });
  };
  Object.assign(globalThis, { fetch: shown });
}
