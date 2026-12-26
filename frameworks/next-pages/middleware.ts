import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

export const config = { matcher: ["/members"] };

export function middleware(request: NextRequest) {
  return NextResponse.redirect(new URL("/about?from=members", request.url));
}
