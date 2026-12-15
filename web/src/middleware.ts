import { NextRequest, NextResponse } from "next/server";

export function middleware(request: NextRequest) {
  const requestHeaders = new Headers(request.headers);
  if (!requestHeaders.get("x-forwarded-for")) {
    const realIp =
      requestHeaders.get("cf-connecting-ip") ||
      requestHeaders.get("x-real-ip") ||
      (request as NextRequest & { ip?: string }).ip;
    if (realIp) {
      requestHeaders.set("x-forwarded-for", realIp);
    }
  }
  return NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });
}

export const config = {
  matcher: ["/api/v1/:path*"],
};
