import { NextResponse, type NextRequest } from 'next/server';
import { updateSession } from '@/lib/supabase/middleware';

export async function middleware(request: NextRequest) {
  const { pathname, searchParams } = request.nextUrl;
  if (request.method === 'GET' || request.method === 'HEAD') {
    const target = retiredRoutes.find(([pattern]) => pattern.test(pathname))?.[1];
    if (target) return NextResponse.redirect(new URL(target, request.url));
    if (searchParams.has('invite') && ['/people', '/login', '/register'].includes(pathname)) {
      return NextResponse.redirect(new URL(pathname, request.url));
    }
  }
  return updateSession(request);
}

const retiredRoutes = [
  [/^\/(stats|common-errors|resources)(\/|$)/, '/'],
  [/^\/chat(\/|$)/, '/sessions'],
  [/^\/(people\/circle|mushaf\/roster|invite)(\/|$)/, '/people'],
  [/^\/admin\/(common-errors|resources)(\/|$)/, '/admin'],
] as const;

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|sw\\.js$|manifest\\.webmanifest$|offline\\.html$|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)'],
};
