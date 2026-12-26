export function GET(): Response {
  return new Response("Sign in first", { status: 401 });
}
