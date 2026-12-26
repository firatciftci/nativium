import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

export const config = { matcher: ["/members", "/private"] };

export function middleware(request: NextRequest) {
  return request.nextUrl.pathname === "/private"
    ? new NextResponse("Sign in first", { status: 401 })
    : NextResponse.redirect(new URL("/about?from=members", request.url));
}
