import { randomUUID } from 'node:crypto';
import { database } from './auth';
import { type Account, seoulDay } from './model';
import { calendarPath, withCalendar, type AcademyCalendar } from './academy-calendar';
import { plannedLesson, singleLessonOn } from './schedule';
import { recordAttendance } from './service';

/** Only today's close is allowed; a delayed invocation never backfills yesterday. */
export function attendanceCloseDay(at = new Date()): string | null {
  const korea = new Date(at.getTime() + 9 * 60 * 60 * 1000);
  return korea.getUTCHours() >= 22 ? korea.toISOString().slice(0, 10) : null;
}

export async function closeNightlyAttendance(units: 0 | 1) {
  const day = attendanceCloseDay();
  if (!day) return { skipped: true, reason: 'before-22-kst', cancelled: 0, failed: 0 };
  const db = database();
  const runId = randomUUID();
  const runRef = db.doc(`opsAttendanceClosures/${runId}`);
  const startedAt = new Date().toISOString();
  await runRef.set({ day, startedAt, status: 'running', units });
  try {
    const [calendar, accounts, recorded] = await Promise.all([
      db.doc(calendarPath).get(),
      db.collection('opsAccounts').where('active', '==', true).get(),
      db.collection('opsAttendance').where('day', '==', day).get(),
    ]);
    const recordedIds = new Set(recorded.docs.filter(row=>!row.data().additionalOnly||(row.data().additionalMakeups||[]).some((m:{status:string})=>m.status==='makeup')).map(row => row.data().studentId));
    const candidates = accounts.docs.map(row => ({ ...row.data(), id: row.id }) as Account)
      .filter(account => !recordedIds.has(account.id) && !singleLessonOn(account.schedule,day) && plannedLesson(withCalendar(account,calendar.data() as AcademyCalendar | undefined).schedule, day));
    let cancelled = 0, skipped = 0, next = 0;
    const failures: { studentId: string; error: string }[] = [];
    await Promise.all(Array.from({ length: Math.min(4, candidates.length) }, async () => {
      while (next < candidates.length) {
        const account = candidates[next++];
        if (attendanceCloseDay() !== day || seoulDay() !== day) { skipped++; continue; }
        try {
          const result = await recordAttendance({ studentId: account.id, day, status: 'late_cancel', units,
            note: '밤 10시 미출결 자동 당일 취소' }, 'system:nightly-attendance', 'scheduled-close');
          if (result?.attendance.length === 0) skipped++;
          else cancelled++;
        } catch (error) {
          failures.push({ studentId: account.id, error: error instanceof Error ? error.message : '처리 실패' });
        }
      }
    }));
    const result = { day, runId, checked: candidates.length, cancelled, skipped, failed: failures.length };
    await runRef.update({ ...result, failures, status: failures.length ? 'partial-failure' : 'complete', finishedAt: new Date().toISOString() });
    console.info('nightly-attendance', result);
    return result;
  } catch (error) {
    await runRef.update({ status: 'failed', finishedAt: new Date().toISOString(), error: error instanceof Error ? error.message : '처리 실패' });
    throw error;
  }
}

