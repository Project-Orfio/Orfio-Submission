import { dashboardSnapshotSchema } from '@orfio/contracts';

const localHost = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/i;
const defaultOrigin = 'http://127.0.0.1:3001';
const headers = { 'Cache-Control': 'no-store', 'Cross-Origin-Resource-Policy': 'same-origin' };

function getSnapshotUrl() {
  const configured = process.env.ORFIO_DASHBOARD_SERVER_ORIGIN ?? defaultOrigin;
  if (!configured.startsWith('http://') || !localHost.test(configured.slice('http://'.length))) {
    throw new Error('Expected an HTTP loopback origin');
  }
  return new URL('/dashboard/snapshot', configured);
}

export async function GET(request: Request) {
  // The supported Next.js start commands bind to loopback. The Host check also rejects DNS rebinding.
  const site = request.headers.get('sec-fetch-site');
  if (!localHost.test(request.headers.get('host') ?? '') || (site && site !== 'same-origin' && site !== 'none')) {
    return Response.json({ error: 'Dashboard access is limited to this computer' }, { status: 403, headers });
  }

  let url: URL;
  try {
    url = getSnapshotUrl();
  } catch {
    return Response.json({ error: 'Dashboard server origin is invalid' }, { status: 500, headers });
  }

  let response: Response;
  try {
    response = await fetch(url, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(4000) });
  } catch {
    return Response.json({ error: 'Dashboard server is unreachable' }, { status: 504, headers });
  }

  if (response.status === 503) {
    return Response.json({ error: 'Dashboard database unavailable' }, { status: 503, headers });
  }
  if (response.ok) {
    const result = dashboardSnapshotSchema.safeParse(await response.json().catch(() => null));
    if (result.success) return Response.json(result.data, { headers });
  }
  return Response.json({ error: 'Dashboard server returned an invalid response' }, { status: 502, headers });
}
