import { attendanceSequence } from './attendance-sequence';
import type { Account, Attendance, Snapshot } from './model';
import { plannedLesson, lessonUnitsOn } from './schedule';
import { legacyAttendanceAppearance } from './attendance-appearance';
import { passCycleStarts } from './pass-history';
import type { SequenceContext } from './attendance-sequence';

// A future month's recorded positions already include any bookings before that
// month. For courses without a full ledger, replay the gap from today's opening
// position so saved events and projected lessons interleave exactly once.
export function forecastHistory(
  accounts: Account[], records: Attendance[], legacy: NonNullable<Snapshot['legacyAttendance']>,
  { canonical, references = [], cycleStarts }: Pick<SequenceContext, 'canonical' | 'references' | 'cycleStarts'>,
  today: string, monthStart: string,
): SequenceContext['forecastHistory'] {
  const courses = accounts.filter(a => a.active && a.schedule && !canonical?.[a.id]);
  if (!courses.length) return;
  const ids = new Set(courses.map(a => a.id));
  const past = (r: {studentId: string; day: string}) => ids.has(r.studentId) && r.day < today;
  const gap = (r: {studentId: string; day: string}) => ids.has(r.studentId) && r.day >= today && r.day < monthStart;
  const opening = attendanceSequence(courses, records.filter(past), legacy.filter(past), {
    positions: {}, references: references.filter(past), cycleStarts: cycleStarts.filter(past),
  });
  return {
    positions: Object.fromEntries(courses.map(a => [a.id, opening.positions[a.id] ?? 0])),
    records: records.filter(gap), legacy: legacy.filter(gap),
    references: references.filter(gap), cycleStarts: cycleStarts.filter(gap),
  };
}

// Preview only: projected lessons never enter the attendance ledger or balance.
export function attendanceForecastSequence(
  accounts: Account[], records: Attendance[], legacy: NonNullable<Snapshot['legacyAttendance']>,
  context: Snapshot['sequenceContext'], dates: string[], today: string,
) {
  const history = context?.forecastHistory;
  if (history && context) {
    records = [...history.records, ...records];
    legacy = [...history.legacy, ...legacy];
    context = {
      ...context, positions: {...context.positions, ...history.positions},
      references: [...history.references, ...(context.references || [])],
      cycleStarts: [...history.cycleStarts, ...context.cycleStarts],
    };
  }
  const occupied = new Set([...records.filter(r=>!r.additionalOnly), ...legacy.filter(r=>!context?.canonical?.[r.studentId]||r.day<context.canonical[r.studentId].seed.from), ...(context?.references || []).filter(r=>!context?.canonical?.[r.studentId])].map(row => `${row.studentId}_${row.day}`));
  // A later month's snapshot contains only that month's visible attendance.
  // Keep earlier ledger records authoritative when projecting from today, so a
  // saved pause cannot be replaced by a synthetic present lesson at month end.
  for (const [studentId, ledger] of Object.entries(context?.canonical || {})) {
    for (const row of [...ledger.records, ...(ledger.seed.history || [])]) if(!row.additionalOnly)occupied.add(`${studentId}_${row.day}`);
    for (const day of ledger.seed.deferredDays || []) occupied.add(`${studentId}_${day}`);
  }
  const projected: (Pick<Attendance, 'studentId' | 'day' | 'units' | 'status'> & {projected:true})[] = [];
  for (const account of accounts) {
    if (!account.active || !account.schedule) continue;
    // Include intervening lessons only when we can reconstruct the earlier days.
    const previewDates = new Set(dates);
    if ((account.nextPass || account.ledgerVersion===2 || context?.canonical?.[account.id] || history?.positions[account.id] !== undefined) && dates.length) {
      const last = [...dates].sort().at(-1)!;
      for (let t = Date.parse(today); t <= Date.parse(last); t += 86400000) previewDates.add(new Date(t).toISOString().slice(0, 10));
    }
    for (const day of [...previewDates].sort()) {
      if (day < '2026-10-01' || day < today || occupied.has(`${account.id}_${day}`) || !plannedLesson(account.schedule, day)) continue;
      projected.push({ studentId: account.id, day, units: lessonUnitsOn(account.schedule,day), status: 'present', projected:true });
    }
  }
  const recorded = new Set([...records, ...legacy].map(row => `${row.studentId}_${row.day}`));
  const previews = [...projected, ...(context?.references || []).filter(row =>
    !context?.canonical?.[row.studentId] && row.day >= today && !recorded.has(`${row.studentId}_${row.day}`) &&
    ['present', 'payment-due'].includes(legacyAttendanceAppearance(row).tone)
  ).map(row => ({studentId:row.studentId,day:row.day,units:1,status:'present' as const}))];
  const starts: {studentId:string;day:string}[] = [];
  const previewAccounts = accounts.map(account => {
    const next = account.nextPass;
    if (!account.active || !next) return account;
    let remaining = account.remaining;
    const start = previews.filter(row => row.studentId === account.id).sort((a,b) => a.day.localeCompare(b.day)).find(row => {
      const due = next.mode === 'date' ? row.day >= next.start : row.day >= next.reservedOn && remaining <= 0;
      remaining -= row.units;
      return due;
    })?.day;
    if (!start) return account;
    starts.push({studentId:account.id,day:start});
    return {...account, initialPlanUnits:account.initialPlanUnits || account.planUnits,
      referenceResetFrom:account.referenceResetFrom && account.referenceResetFrom < start ? account.referenceResetFrom : start,
      passHistory:[...(account.passHistory || []).filter(row => row.start !== start), {start,units:next.units}].sort((a,b) => a.start.localeCompare(b.start))};
  });
  const sequence = attendanceSequence(previewAccounts, [...records, ...projected], legacy, starts.length ? {
    ...context, positions:context?.positions || {}, cycleStarts:[...(context?.cycleStarts || passCycleStarts(accounts)), ...starts],
  } : context);
  const visibleDates = new Set(dates);
  const forecast = new Map(projected.filter(row => visibleDates.has(row.day)).map(row => {
    const key = `${row.studentId}_${row.day}`;
    return [key, sequence.labels.get(key)!];
  }));
  // Explicit future ledger dates are also previews, including dates which differ
  // from the regular weekly timetable. Keep billing previews on the same dates.
  for (const row of context?.references || []) {
    const key = `${row.studentId}_${row.day}`, label = sequence.labels.get(key);
    if (!context?.canonical?.[row.studentId] && row.day >= today && visibleDates.has(row.day) && !recorded.has(key) && row.color !== '#FF9900' && label) forecast.set(key, label);
  }
  return { sequence, forecast };
}

export function attendanceForecast(
  ...args: Parameters<typeof attendanceForecastSequence>
) {
  return attendanceForecastSequence(...args).forecast;
}

