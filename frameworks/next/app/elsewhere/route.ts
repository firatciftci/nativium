export function GET(request: Request): Response {
  return Response.redirect(new URL(request.url).searchParams.get("to") ?? "/");
}
