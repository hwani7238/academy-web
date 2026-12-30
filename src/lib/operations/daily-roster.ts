import type { Account, Attendance } from './model';
import { enrollmentState, type Lifecycle } from './lifecycle';
import { hasCompletedAttendance } from './additional-makeups';
import { lessonTimeOn, lessonUnitsOn, plannedLesson } from './schedule';

export type ExpectedLesson = { studentId: string; lessonTime: string; additionalReserved?:number; status: 'waiting' | 'makeup_reserved' | 'absent' | 'travel' | 'sick' | 'late_cancel' };
export const EXPECTED_LABELS = { waiting:'미출석', makeup_reserved:'보강 예정', absent:'결석', travel:'여행', sick:'병가', late_cancel:'당일 취소' } as const;
/** Read-only schedule projection. Never create attendance or deduct a lesson. */
export function dailyExpectedLessons(data: {
 accounts: Pick<Account,'id'|'active'|'schedule'>[];
 students: {id:string;lifecycle?:Lifecycle}[];
 attendance: Pick<Attendance,'studentId'|'day'|'status'|'additionalMakeups'>[];
}, day:string): ExpectedLesson[] {
 const records=new Map(data.attendance.filter(r=>r.day===day).map(r=>[r.studentId,r]));
 const people=new Map(data.students.map(s=>[s.id,s]));
 return data.accounts.flatMap(a=>{
  const student=people.get(a.id),record=records.get(a.id);
  const additionalReserved=record?.additionalMakeups?.filter(m=>m.status==='makeup_reserved').length||0;
  if(!a.active||!student||enrollmentState(student.lifecycle,day)!=='active'||(['paused','excused_sick'].includes(record?.status||'')&&!additionalReserved))return [];
  if(!plannedLesson(a.schedule,day)&&record?.status!=='makeup_reserved'&&!additionalReserved)return [];
  const status=record?.status;
  return [{studentId:a.id,...(additionalReserved?{additionalReserved}:{}),lessonTime:lessonTimeOn(a.schedule,day)?.start||'',status:status&&status in EXPECTED_LABELS?status as ExpectedLesson['status']:'waiting'}];
 });
}

/** Only the primary lesson is checked in. Additional reservations stay separate. */
export function dailyCheckinInput(account: Account, row: Attendance | undefined, day: string, today: string) {
  if (day !== today || !account.active || (row && hasCompletedAttendance(row))) return null;
  const makeup = row?.status === 'makeup_reserved';
  if (makeup ? !row.relatedDay : (row && row.status !== 'cancelled') || !plannedLesson(account.schedule, day)) return null;
  return {
    action: 'recordAttendance', dailyCheckin: true, studentId: account.id, day,
    status: makeup ? 'makeup' : 'present', units: makeup ? 1 : lessonUnitsOn(account.schedule, day),
    relatedDay: makeup ? row.relatedDay : '', note: row?.note || '', expectedUpdatedAt: row?.updatedAt || '',
  };
}
