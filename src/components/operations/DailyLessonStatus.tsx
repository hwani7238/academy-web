import type {Attendance,AttendanceStatus} from '@/lib/operations/model';
import {ATTENDANCE_LABELS} from '@/lib/operations/model';

/** Read-only badges: regular attendance and each makeup remain independent. */
export function DailyLessonStatus({row,scheduled,future}:{row?:Attendance;scheduled:boolean;future:boolean}){
 const status=row?.status||'present';
 const mainMakeup=!!row&&['makeup','makeup_reserved'].includes(status);
 const extras=(row?.additionalMakeups||[]).filter(m=>m.status!=='cancelled');
 const makeups=[...(mainMakeup?[{id:'main',status,relatedDay:row?.relatedDay||'',additional:false}]:[]),...extras.map(m=>({...m,additional:true}))];
 let regular='';
 if(row&&!row.additionalOnly&&!mainMakeup&&status!=='cancelled')regular=status==='present'?`정규 출석${row.units>1?` ${row.units}회`:''}`:`정규 ${ATTENDANCE_LABELS[status as AttendanceStatus]}`;
 else if(!mainMakeup&&scheduled)regular=future?'정규 예정':'정규 미출석';
 const actual=!!row&&!row.additionalOnly&&status==='present';
 return <div className="daily-lesson-status" aria-label="정규 수업과 보강 상태">
  {regular&&<span className={`daily-lesson-badge ${actual?'regular-attended':'regular-waiting'}`}>{regular}</span>}
  {regular&&makeups.length>0&&<span className="daily-lesson-plus" aria-hidden="true">＋</span>}
  {makeups.map(m=><span key={m.id} className={`daily-lesson-badge ${m.status==='makeup_reserved'?'makeup-booked':'makeup-completed'}`}>
   {m.additional?'추가 보강':'보강'} {m.status==='makeup_reserved'?'예약':'완료'}{m.relatedDay&&` (${Number(m.relatedDay.slice(5,7))}/${Number(m.relatedDay.slice(8))})`}
  </span>)}
  {!regular&&!makeups.length&&<span className="daily-lesson-badge regular-waiting">{future?'수업 예정':'미출석'}</span>}
 </div>;
}
