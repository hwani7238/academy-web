import { timingSafeEqual } from 'node:crypto';

export const runtime = 'nodejs';
export const maxDuration = 300;

// Vercel runs cron only on Production; the live management app is a branch alias.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const supplied = Buffer.from(request.headers.get('authorization') || '');
  const expected = Buffer.from(`Bearer ${secret}`);
  const headers = { 'Cache-Control': 'no-store' };
  if (!secret || supplied.length !== expected.length || !timingSafeEqual(supplied, expected))
    return Response.json({ error: 'Unauthorized' }, { status: 401, headers });
  try {
    const response = await fetch('https://manage.wheemusic.com/api/cron/close-attendance', {
      headers: { Authorization: `Bearer ${secret}` },
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(270_000),
    });
    const result: unknown = await response.json();
    if (!response.ok || !result || typeof result !== 'object' || !('ok' in result) || result.ok !== true) {
      console.error('nightly-attendance-relay', { status: response.status });
      return Response.json({ error: 'Attendance closing failed' }, { status: 502, headers });
    }
    return Response.json(result, { headers });
  } catch {
    console.error('nightly-attendance-relay: management request failed');
    return Response.json({ error: 'Attendance closing unavailable' }, { status: 502, headers });
  }
}
