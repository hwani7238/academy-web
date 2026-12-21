'use client';
import {useEffect, useRef, useState} from 'react';
import {academyClosed, conflictsWithClosure} from '@/lib/operations/academy-calendar';
import {calendarDay} from '@/lib/operations/holidays';
import {plannedLesson, WEEKDAYS} from '@/lib/operations/schedule';
import {enrollmentState} from '@/lib/operations/lifecycle';
import {type Snapshot} from '@/lib/operations/model';
import {CloseButton} from './CloseButton';

export function AcademyClosureDialog({initialDay,data,dates,today,busy,save,close}:{
  initialDay:string; data:Snapshot; dates:string[]; today:string; busy:boolean;
  save:(input:Record<string,unknown>)=>Promise<unknown>; close:()=>void;
}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const locked=useRef(false);
  const [day,setDay]=useState(initialDay);
  const [error,setError]=useState('');
  const [saving,setSaving]=useState(false);
  const [calendar]=useState(data.academyCalendar);
  useEffect(()=>{dialog.current?.showModal();},[]);
  const closed=academyClosed(day,calendar);
  const date=calendarDay(day);
  const active=new Set(data.students.filter(s=>enrollmentState(s.lifecycle,day)==='active').map(s=>s.id));
  const openCalendar={overrides:{...calendar?.overrides,[day]:false},updatedAt:''};
  const affected=data.accounts.filter(a=>active.has(a.id)&&a.active&&a.schedule&&
    plannedLesson({...a.schedule,calendar:openCalendar},day)&&
    !data.attendance.some(r=>r.studentId===a.id&&r.day===day&&['paused','excused_sick'].includes(r.status||'')));
  const conflicts=data.attendance.filter(r=>r.day===day&&conflictsWithClosure(r));
  const hasBook=data.sequenceContext?.references?.some(r=>r.day===day)||data.legacyAttendance?.some(r=>r.day===day);
  const stale=calendar?.updatedAt!==data.academyCalendar?.updatedAt || !dates.includes(day) || day<today;
  const blocked=stale || (!closed && (conflicts.length>0||hasBook));
  async function confirm(){
    if(busy||locked.current||blocked)return;
    locked.current=true;setSaving(true);setError('');
    try{
      await save({action:'setAcademyClosure',day,closed:!closed,expectedUpdatedAt:calendar?.updatedAt||''});
      close();
    }catch(e){setError(e instanceof Error?e.message:'휴원일을 저장하지 못했습니다.');}
    finally{locked.current=false;setSaving(false);}
  }
  return <dialog className="quick-attendance academy-closure-dialog" ref={dialog} aria-labelledby="closure-title"
    onCancel={e=>{e.preventDefault();if(!busy&&!locked.current)close();}}>
    <div className="section-head"><h2 id="closure-title">휴원일 설정</h2><CloseButton disabled={busy||saving} onClick={close}/></div>
    <label>날짜<select value={day} disabled={busy||saving} onChange={e=>{setDay(e.target.value);setError('');}}>
      {dates.filter(d=>d>=today).map(d=><option key={d} value={d}>{d} ({WEEKDAYS[calendarDay(d).weekday]}){academyClosed(d,calendar)?' · 휴원':''}</option>)}
    </select></label>
    <p className="closure-summary"><strong>{closed?'휴원일':'운영일'}{date.holiday?' · '+date.holiday:''}</strong>전체 과목 · 정규 수업 {affected.length}건</p>
    <p>{closed?'휴원을 해제하면 원래 시간표에 따라 이 날짜부터 예정 회차를 다시 계산합니다.':'모든 학생의 이 날짜 수업을 건너뜁니다. 횟수 차감 없이 각자 다음 수업일에 같은 회차로 이어집니다.'}</p>
    <p className="subtle">기존 출결과 수납 기록은 유지됩니다.</p>
    {stale?<p className="error" role="alert">설정이 변경됐습니다. 창을 닫고 다시 열어주세요.</p>:
      !closed&&conflicts.length>0?<p className="error" role="alert">출결·보강 기록 {conflicts.length}건을 먼저 확인해주세요. {conflicts.map(r=>r.name||data.students.find(s=>s.id===r.studentId)?.name).join(', ')}</p>:
      !closed&&hasBook?<p className="error" role="alert">먼저 해당 날짜의 장부 회차를 확인해주세요.</p>:null}
    {error&&<p role="alert" className="error">{error}</p>}
    <div className="closure-actions"><button type="button" disabled={busy||saving} onClick={close}>취소</button>
      <button type="button" className="primary" disabled={busy||saving||blocked} onClick={()=>void confirm()}>{saving?'저장 중…':closed?'휴원 해제':'전체 휴원으로 설정'}</button>
    </div>
  </dialog>;
}
