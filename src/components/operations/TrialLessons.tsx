'use client';
import {useEffect, useRef, useState, type FormEvent} from 'react';
import {seoulDay, type Snapshot} from '@/lib/operations/model';
import {TRIAL_STATUS, type TrialLesson} from '@/lib/operations/trial-lesson';
import {REGISTRATION_SUBJECTS} from '@/lib/operations/registration';
import {compareStudents, displayEnrollmentName, groupName} from '@/lib/operations/student-order';
import {CloseButton} from './CloseButton';
import {SingleLessonDialog} from './SingleLessonDialog';

type Save = (v:Record<string,unknown>)=>Promise<unknown>;
export const trialOrder = (a:TrialLesson,b:TrialLesson) =>
  a.day.localeCompare(b.day)||(a.time||'99').localeCompare(b.time||'99')||a.name.localeCompare(b.name,'ko');
export const trialGroup = (row:TrialLesson) => groupName({id:row.id,name:row.name,phone:row.phone,attendanceGroup:row.group});

export function TrialList({rows,open,busy,daily=false}:{
  rows:TrialLesson[];open:(row:TrialLesson)=>void;busy:boolean;daily?:boolean;
}){
  const active=rows.filter(r=>r.status==='booked'||daily&&r.status!=='cancelled').sort(trialOrder);
  const history=daily?[]:rows.filter(r=>r.status!=='booked').sort((a,b)=>trialOrder(b,a));
  if(!active.length&&!history.length)return null;
  function entry(r:TrialLesson){
    return <button type="button" key={r.id} disabled={busy} onClick={()=>open(r)}>
      <span>{!daily&&r.day} {r.time||'시간 미정'}</span>
      <strong>{r.name}</strong><span>{r.group}</span>
      <span className={'trial-state '+r.status}>{TRIAL_STATUS[r.status]}</span>
    </button>;
  }
  return <section className="trial-list" aria-label="시범 레슨 내역">
    {!!active.length&&<><h3>시범 레슨 <span>{active.length}건</span></h3>{active.map(entry)}</>}
    {!!history.length&&<details><summary>출석·미출석·취소한 시범 레슨 {history.length}건</summary>
      {history.map(entry)}</details>}
  </section>;
}

type Picker = {students:Snapshot['students'];accounts:Snapshot['accounts']};
export function TrialDialog({row,save,close,picker}:{
  row?:TrialLesson;save:Save;close:()=>void;picker?:Picker;
}){
  const ref=useRef<HTMLDialogElement>(null), lock=useRef(false);
  const [id]=useState(()=>row?.id||crypto.randomUUID());
  const [existing,setExisting]=useState(false), [selected,setSelected]=useState(''), [query,setQuery]=useState('');
  const [editing,setEditing]=useState(!row), [busy,setBusy]=useState(false), [error,setError]=useState('');
  const today=seoulDay();
  const chosen=picker?.accounts.find(a=>a.id===selected);
  useEffect(()=>{if(!chosen)ref.current?.showModal();},[chosen]);
  async function commit(operation:string,fields?:FormData){
    if(lock.current)return;
    lock.current=true;setBusy(true);setError('');
    try{
      await save({...Object.fromEntries(fields?.entries()||[]),action:'saveTrialLesson',id,operation,expectedUpdatedAt:row?.updatedAt||''});
      close();
    }catch(e){setError(e instanceof Error?e.message:'시범 레슨을 저장하지 못했습니다.');}
    finally{lock.current=false;setBusy(false);}
  }
  function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    void commit(row?'edit':'create',new FormData(e.currentTarget));
  }
  if(chosen)return <SingleLessonDialog account={chosen} initialDay={today} save={save} close={close}/>;
  const accountIds=new Set(picker?.accounts.map(a=>a.id));
  const matches=existing?picker?.students.filter(s=>accountIds.has(s.id)&&
    (displayEnrollmentName(s).includes(query.trim())||s.phone.includes(query.trim()))).sort(compareStudents):[];
  return <dialog ref={ref} className="quick-attendance registration-dialog trial-dialog" aria-labelledby="trial-title"
    onCancel={e=>{e.preventDefault();if(!lock.current)close();}}>
    <div className="section-head"><h2 id="trial-title">{row?'시범 레슨 · 1회':'단발 수업 예약'}</h2>
      <CloseButton disabled={busy} onClick={close}/></div>
    {!row&&picker&&<div className="trial-switch" role="group" aria-label="예약 유형">
      <button type="button" disabled={busy} aria-pressed={!existing} onClick={()=>setExisting(false)}>신규 시범 레슨</button>
      <button type="button" disabled={busy} aria-pressed={existing} onClick={()=>setExisting(true)}>기존 수강생</button>
    </div>}
    {existing&&<><label>수강생 찾기<input placeholder="이름 또는 전화번호" value={query} onChange={e=>setQuery(e.target.value)}/></label>
      <div className="trial-picker">{matches?.map(s=><button key={s.id} type="button" onClick={()=>setSelected(s.id)}>
        {displayEnrollmentName(s)} <small>{s.phone.slice(-4)}</small></button>)}
        {!matches?.length&&<p>수강권이 있는 학생을 찾을 수 없습니다.</p>}</div></>}
    {!existing&&!editing&&row&&<>
      <div className="trial-info"><strong>{row.name} · {row.group}</strong><span>{row.day} {row.time||'시간 미정'} · {TRIAL_STATUS[row.status]}</span>
        {row.phone&&<span>{row.phone}</span>}{row.note&&<p>{row.note}</p>}</div>
      <div className="trial-actions">{row.status==='booked'?<>
        {row.day<=today&&<><button disabled={busy} className="primary" onClick={()=>void commit('attend')}>출석 완료</button>
          <button disabled={busy} onClick={()=>void commit('miss')}>미출석 처리</button></>}
        <button disabled={busy} onClick={()=>{setError('');setEditing(true);}}>예약 수정</button>
        <button className="danger-text" disabled={busy} onClick={()=>void commit('cancel')}>예약 취소</button>
      </>:<button disabled={busy} onClick={()=>void commit('reopen')}>예약 상태로 되돌리기</button>}</div>
    </>}
    {editing&&<div hidden={existing}>
      <p className="subtle">정식 등록 없이 한 번만 예약합니다. 수강권이나 청구는 생성되지 않습니다.</p>
      <form onSubmit={submit}>
        <label>학생 이름<input name="name" required maxLength={60} autoComplete="off" defaultValue={row?.name}/></label>
        <label>과목<select name="group" required defaultValue={row?.group||''}><option value="" disabled>과목 선택</option>
          {REGISTRATION_SUBJECTS.map(s=><option key={s}>{s}</option>)}</select></label>
        <div className="registration-grid">
          <label>예약 날짜<input name="day" type="date" required min={row&&row.day<today?row.day:today} defaultValue={row?.day||today}/></label>
          <label>시작 시간 (선택)<input name="time" type="time" min="10:00" max="21:59" defaultValue={row?.time}/></label>
        </div>
        <label>연락처 (선택)<input name="phone" type="tel" autoComplete="off" maxLength={16} defaultValue={row?.phone}/></label>
        <label>메모 (선택)<input name="note" maxLength={500} defaultValue={row?.note}/></label>
        <button className="primary" disabled={busy||existing}>{busy?'저장 중…':row?'예약 변경 저장':'시범 레슨 1회 예약'}</button>
      </form>
    </div>}
    {error&&!existing&&<p className="error" role="alert">{error}</p>}
  </dialog>;
}
