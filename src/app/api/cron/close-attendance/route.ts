import { cron, HttpError } from '@/lib/operations/auth';
import { closeNightlyAttendance } from '@/lib/operations/nightly-attendance';

export const runtime = 'nodejs';
export const maxDuration = 300;

export async function GET(request: Request) {
  const headers = { 'Cache-Control': 'no-store' };
  try {
    cron(request);
    const result = await closeNightlyAttendance(1);
    return Response.json({ ok: result.failed === 0, ...result }, { status: result.failed ? 500 : 200, headers });
  } catch (error) {
    if (error instanceof HttpError) return Response.json({ error: error.message }, { status: error.status, headers });
    console.error('nightly-attendance failed', error);
    return Response.json({ error: '자동 출결 마감에 실패했습니다.' }, { status: 500, headers });
  }
}
