import type { Attendance } from './model';

export const additionalMakeupKey = (row: Pick<Attendance,'studentId'|'day'>, id:string) => `${row.studentId}_${row.day}__makeup_${id}`;
/** Expand only for lesson allocation. Calendar and daily headcounts retain one row per day. */
export function expandAdditionalMakeups<T extends Attendance>(rows:T[]):T[] {
 return rows.flatMap(row=>[row,...(row.additionalMakeups||[]).filter(m=>m.status!=='cancelled').map(m=>({
  ...row,id:additionalMakeupKey(row,m.id),status:m.status,relatedDay:m.relatedDay,units:m.status==='makeup'?m.units:0,
  at:m.at,updatedAt:m.updatedAt,additionalMakeups:[],additionalOnly:false,projected:false,passId:undefined,passAllocations:undefined,
  additionalLabelKey:additionalMakeupKey(row,m.id),
 } as T))]);
}

export const hasCompletedAttendance = (row:Pick<Attendance,'status'|'additionalMakeups'>) =>
 !row.status || ['present','makeup'].includes(row.status) || !!row.additionalMakeups?.some(m=>m.status==='makeup');
