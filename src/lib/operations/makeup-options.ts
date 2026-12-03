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
  const bookings = new Map((data.makeupBookings || []).filter(r => r.studentId === studentId).map(r => [`${r.day}_${r.additionalId||''}`, r]));
  for (const row of records.values()) {
    for(const [key,booking] of bookings)if(booking.day===row.day)bookings.delete(key);
    if (['makeup', 'makeup_reserved'].includes(row.status || '')) bookings.set(`${row.day}_`, row);
    for(const extra of row.additionalMakeups||[])if(extra.status!=='cancelled')bookings.set(`${row.day}_${extra.id}`,{studentId,day:row.day,relatedDay:extra.relatedDay,additionalId:extra.id} as {studentId:string;day:string;relatedDay:string;additionalId:string});
  }
  for (const booking of bookings.values()) if ((booking.day !== makeupDay || booking.additionalId) && booking.relatedDay) options.delete(booking.relatedDay);
  options.delete(makeupDay);
  return [...options.values()].sort((a, b) => b.day.localeCompare(a.day));
}

