import { NextRequest, NextResponse } from 'next/server';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS', 'TRACE']);
const UPSTREAM_TIMEOUT_MS = 15_000;

function getBackendBaseUrl(): string {
  const raw = (process.env.BACKEND_URL ?? 'http://localhost:8080').trim().replace(/\/+$/, '');
  const parsed = new URL(raw);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('BACKEND_URL must use http or https');
  }
  return raw;
}

function isLocalHttpRequest(request: NextRequest): boolean {
  const proto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim()
    ?? request.nextUrl.protocol.replace(':', '');
  if (proto !== 'http') {
    return false;
  }
  const host = (request.headers.get('host') ?? request.nextUrl.host).trim();
  let hostname = '';
  try {
    hostname = new URL(`http://${host}`).hostname.toLowerCase();
  } catch {
    return false;
  }
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]' || hostname === '::1';
}

function verifySameOrigin(request: NextRequest): boolean {
  const origin = request.headers.get('origin');
  if (!origin) {
    return true;
  }
  let originHost: string;
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    return false;
  }
  const allowedHosts = new Set<string>();
  const hostHeader = request.headers.get('host')?.trim().toLowerCase();
  if (hostHeader) {
    allowedHosts.add(hostHeader);
  }
  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim().toLowerCase();
  if (forwardedHost) {
    allowedHosts.add(forwardedHost);
  }
  return allowedHosts.has(originHost);
}

function rewriteSetCookieForLocalHttp(cookie: string, stripSecure: boolean): string {
  let updated = cookie.replace(/;\s*Domain=[^;]*/gi, '');
  if (stripSecure) {
    updated = updated.replace(/;\s*Secure\b/gi, '');
  }
  return updated;
}

async function proxyRequest(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> },
): Promise<NextResponse> {
  const method = request.method.toUpperCase();
  if (!SAFE_METHODS.has(method) && !verifySameOrigin(request)) {
    return NextResponse.json({ message: 'Cross-origin request rejected' }, { status: 403 });
  }

  const { path } = await context.params;
  if (
    !Array.isArray(path) ||
    path.length === 0 ||
    path.some((segment) => !segment || segment === '.' || segment === '..' || segment.includes('/') || segment.includes('\\'))
  ) {
    return NextResponse.json({ message: 'Invalid API path' }, { status: 400 });
  }

  let backendBaseUrl: string;
  try {
    backendBaseUrl = getBackendBaseUrl();
  } catch {
    return NextResponse.json({ message: 'Invalid BACKEND_URL configuration' }, { status: 500 });
  }

  const encodedPath = path.map((segment) => encodeURIComponent(segment)).join('/');
  const targetUrl = new URL(`/api/v1/admin/${encodedPath}${request.nextUrl.search}`, backendBaseUrl);
  const expectedOrigin = new URL(backendBaseUrl).origin;
  if (targetUrl.origin !== expectedOrigin || !targetUrl.pathname.startsWith('/api/v1/admin/')) {
    return NextResponse.json({ message: 'Invalid API target' }, { status: 400 });
  }

  const forwardHeaders = new Headers();
  const accept = request.headers.get('accept');
  if (accept) forwardHeaders.set('accept', accept);
  const contentType = request.headers.get('content-type');
  if (contentType) forwardHeaders.set('content-type', contentType);
  const authorization = request.headers.get('authorization');
  if (authorization) forwardHeaders.set('authorization', authorization);
  const cookie = request.headers.get('cookie');
  if (cookie) forwardHeaders.set('cookie', cookie);

  const hasBody = method !== 'GET' && method !== 'HEAD';
  const bodyBuffer = hasBody ? await request.arrayBuffer() : undefined;

  let upstream: Response;
  try {
    upstream = await fetch(targetUrl, {
      method,
      headers: forwardHeaders,
      body: hasBody && bodyBuffer && bodyBuffer.byteLength > 0 ? bodyBuffer : undefined,
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch {
    return NextResponse.json(
      { message: 'Clarity backend is unreachable. Check that the server and BACKEND_URL are running.' },
      { status: 502 },
    );
  }

  const responseHeaders = new Headers();
  const upstreamType = upstream.headers.get('content-type');
  if (upstreamType) responseHeaders.set('content-type', upstreamType);
  const retryAfter = upstream.headers.get('retry-after');
  if (retryAfter) responseHeaders.set('retry-after', retryAfter);
  responseHeaders.set('cache-control', 'no-store');

  const stripSecure = isLocalHttpRequest(request);
  const setCookies = upstream.headers.getSetCookie();
  for (const setCookie of setCookies) {
    responseHeaders.append('set-cookie', rewriteSetCookieForLocalHttp(setCookie, stripSecure));
  }

  const isEmptyStatus = upstream.status === 204 || upstream.status === 205 || upstream.status === 304;
  const responseBody = method === 'HEAD' || isEmptyStatus ? null : await upstream.arrayBuffer();
  return new NextResponse(responseBody, {
    status: upstream.status,
    headers: responseHeaders,
  });
}

export const GET = proxyRequest;
export const POST = proxyRequest;
export const PUT = proxyRequest;
export const PATCH = proxyRequest;
export const DELETE = proxyRequest;
export const HEAD = proxyRequest;
