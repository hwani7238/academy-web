'use client';
import {useEffect,useRef,useState} from 'react';
import {type Account,seoulDay} from '@/lib/operations/model';
import {CloseButton} from './CloseButton';
export function SingleLessonDialog({account,initialDay,save,close}:{account:Account;initialDay:string;save:(v:Record<string,unknown>)=>Promise<unknown>;close:()=>void}){
 const ref=useRef<HTMLDialogElement>(null),lock=useRef(false),today=seoulDay();
 const [day,setDay]=useState(initialDay<today?today:initialDay),[units,setUnits]=useState(1),[time,setTime]=useState(''),[note,setNote]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{ref.current?.showModal();},[]);
 async function commit(cancelDay?:string,form?:FormData){if(lock.current)return;lock.current=true;setBusy(true);setError('');try{await save({action:'saveSingleLesson',studentId:account.id,day:cancelDay||String(form?.get('day')||day),units:form?Number(form.get('units')):units,startTime:form?String(form.get('time')||''):time,endTime:'',note:form?String(form.get('note')||''):note,cancel:!!cancelDay,expectedUpdatedAt:account.schedule?.updatedAt||''});close();}catch(e){setError(e instanceof Error?e.message:'예약을 저장하지 못했습니다.');}finally{lock.current=false;setBusy(false);}}
 return <dialog ref={ref} className="quick-attendance schedule-dialog" aria-labelledby="single-lesson-title" onCancel={e=>{e.preventDefault();if(!lock.current)close();}}>
 <div className="section-head"><div><h2 id="single-lesson-title">단발 수업 예약</h2><p>{account.name}</p></div><CloseButton disabled={busy} onClick={close}/></div>
 <p className="notice">선택한 날짜에만 수업을 예약합니다. 정규 요일과 잔여 횟수는 유지하며, 실제 출석할 때만 예약 횟수만큼 차감합니다. 미출석 자동 차감은 하지 않습니다.</p>
 <form onSubmit={e=>{e.preventDefault();void commit(undefined,new FormData(e.currentTarget));}}>
 <label>예약 날짜<input name="day" type="date" min={today} value={day} required disabled={busy} onChange={e=>setDay(e.target.value)}/></label>
 <label>예약 횟수<input name="units" type="number" min="1" max="10" value={units} required disabled={busy} onChange={e=>setUnits(Number(e.target.value))}/></label>
 <label>수업 시작 시간 (선택)<input name="time" type="time" min="10:00" max="21:59" value={time} disabled={busy} onChange={e=>setTime(e.target.value)}/></label>
 <label>메모 (선택)<input name="note" maxLength={500} value={note} disabled={busy} onChange={e=>setNote(e.target.value)}/></label>
 <button className="primary" disabled={busy}>{busy?'저장 중…':'단발 수업 예약 저장'}</button>
 </form>
 {!!account.schedule?.singleLessons?.filter(r=>r.day>=today).length&&<section className="schedule-history"><h3>단발 수업 예약 내역</h3>{account.schedule.singleLessons.filter(r=>r.day>=today).map(r=><div key={r.day}><span>{r.day} · {r.units}회{r.time?.start?' · '+r.time.start:''}{r.note?' · '+r.note:''}</span><button className="danger-text" disabled={busy} onClick={()=>void commit(r.day)}>{r.day} 예약 취소</button></div>)}</section>}
 {error&&<p className="error" role="alert">{error}</p>}
 </dialog>;
}
