import type { Account, Attendance } from './model';

// Academy operating exceptions are separate from the national holiday colors.
export const ACADEMY_DAYS: Record<string, { open: boolean; label: string }> = {
  '2026-10-03': { open: true, label: '학원 운영' },
  '2026-10-05': { open: false, label: '학원 휴원' },
  '2026-10-09': { open: false, label: '학원 휴원' },
  '2026-12-25': { open: false, label: '학원 휴원' },
  '2027-01-01': { open: false, label: '학원 휴원' },
};

export type AcademyCalendar = { overrides: Record<string, boolean>; updatedAt: string };
export const calendarPath = 'opsAcademyCalendar/days';
export function academyClosed(day: string, calendar?: AcademyCalendar) {
  return calendar?.overrides[day] ?? (ACADEMY_DAYS[day]?.open === false);
}

// Attach the academy-wide exceptions to a read-only view, never to stored student documents.
export function withCalendar(account: Account, calendar?: AcademyCalendar): Account {
  return calendar && account.schedule ? {...account, schedule:{...account.schedule, calendar}} : account;
}

export function conflictsWithClosure(row: Attendance) {
  return row.units > 0 || row.additionalMakeups?.some(m => m.status !== 'cancelled') ||
    !['cancelled','paused','excused_sick'].includes(row.status || 'present');
}

export function changeCalendar(current: AcademyCalendar | undefined, day: string, closed: boolean, expected: unknown, today: string) {
  if (day < today) throw Error('지난 날짜는 기존 출결 보호를 위해 변경할 수 없습니다.');
  if (typeof closed !== 'boolean') throw Error('휴원 여부를 선택해주세요.');
  if (expected !== (current?.updatedAt || '')) throw Error('휴원일 설정이 변경됐습니다. 새로고침 후 다시 확인해주세요.');
  const overrides = {...current?.overrides};
  if (closed === academyClosed(day)) delete overrides[day];
  else overrides[day] = closed;
  return {overrides, updatedAt:new Date(Math.max(Date.now(), Date.parse(current?.updatedAt || '') + 1 || 0)).toISOString()};
}
