export function GET(): Response {
  return new Response(null, {
    status: 302,
    headers: { Location: "/form", "Set-Cookie": "user=Ada; Path=/" },
  });
}
