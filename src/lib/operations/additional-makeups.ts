import type { Attendance } from './model';

export const additionalMakeupKey = (row: Pick<Attendance,'studentId'|'day'>, id:string) => `${row.studentId}_${row.day}__makeup_${id}`;
/** Expand only for lesson allocation. Calendar and daily headcounts retain one row per day. */
export function expandAdditionalMakeups<T extends Attendance>(rows:T[]):T[] {
 return rows.flatMap(row=>[row,...(row.additionalMakeups||[]).filter(m=>m.status==='makeup').map(m=>({
  ...row,id:additionalMakeupKey(row,m.id),status:'makeup' as const,relatedDay:m.relatedDay,units:m.units,
  at:m.at,updatedAt:m.updatedAt,additionalMakeups:[],passId:undefined,passAllocations:undefined,
  additionalLabelKey:additionalMakeupKey(row,m.id),
 } as T))]);
}
