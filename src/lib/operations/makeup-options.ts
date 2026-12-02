import type { Snapshot } from './model';
import { plannedLesson } from './schedule';

// Only saved absences are sources. The viewed calendar month must not limit
// advance makeups, and bookings in any month still reserve their source date.
export function makeupSourceOptions(data: Snapshot, studentId: string, makeupDay: string, missedLessons: Record<string, string>) {
  const canonical = data.sequenceContext?.canonical?.[studentId];
  const records = new Map([
    ...(canonical?.seed.history || []), ...(canonical?.records || []),
    ...(data.forecastAttendance || []), ...data.attendance,
  ].filter(r => r.studentId === studentId).map(r => [r.day, r]));
  const schedule = data.accounts.find(a => a.id === studentId)?.schedule;
  const options = new Map(Object.entries(missedLessons)
    .filter(([key]) => key.startsWith(`${studentId}_`))
    .map(([key, ordinal]) => [key.slice(-10), {day: key.slice(-10), ordinal, charged: false}]));
  for (const row of records.values()) {
    if (['absent', 'travel', 'sick', 'late_cancel'].includes(row.status || '') && (!row.range || plannedLesson(schedule, row.day))) {
      options.set(row.day, {day: row.day, ordinal: missedLessons[`${studentId}_${row.day}`] || '', charged: row.units > 0});
    } else options.delete(row.day);
  }
  for (const day of canonical?.seed.deferredDays || []) options.delete(day);
  const bookings = new Map((data.makeupBookings || []).filter(r => r.studentId === studentId).map(r => [r.day, r.relatedDay]));
  for (const row of records.values()) {
    if (['makeup', 'makeup_reserved'].includes(row.status || '')) bookings.set(row.day, row.relatedDay);
    else bookings.delete(row.day);
  }
  for (const [day, source] of bookings) if (day !== makeupDay && source) options.delete(source);
  options.delete(makeupDay);
  return [...options.values()].sort((a, b) => b.day.localeCompare(a.day));
}
