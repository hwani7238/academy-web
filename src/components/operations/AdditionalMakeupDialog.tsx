'use client';
import {useRef,useState} from 'react';
import {seoulDay,type Attendance,type Snapshot} from '@/lib/operations/model';
import {makeupSourceOptions} from '@/lib/operations/makeup-options';
import {CloseButton} from './CloseButton';

export function AdditionalMakeupDialog({data,row,missedLessons,save,close}:{data:Snapshot;row:Attendance;missedLessons:Record<string,string>;save:(v:Record<string,unknown>)=>Promise<unknown>;close:()=>void}){
 const [sources,setSources]=useState(['']),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [status,setStatus]=useState<'makeup'|'makeup_reserved'>('makeup_reserved');
 const canComplete=row.day<=seoulDay(),canAddCompleted=canComplete&&['present','makeup'].includes(row.status||'present');
 const requestId=useRef(crypto.randomUUID()),saving=useRef(false);
 const extras=(row.additionalMakeups||[]).filter(m=>m.status!=='cancelled');
 const options=makeupSourceOptions(data,row.studentId,row.day,missedLessons).filter(r=>!(['makeup','makeup_reserved'].includes(row.status||'')&&r.day===row.relatedDay));
 async function submit(cancelId?:string,completeId?:string){
  if(saving.current)return;saving.current=true;setBusy(true);setError('');
  try{await save({action:'saveAdditionalMakeups',studentId:row.studentId,day:row.day,requestId:requestId.current,expectedUpdatedAt:row.updatedAt,...(cancelId?{cancelId}:completeId?{completeId}:{relatedDays:sources,status})});close();}
  catch(e){setError(e instanceof Error?e.message:'추가 보강을 저장하지 못했습니다.');}
  finally{saving.current=false;setBusy(false);}
 }
 return <div className="panel-backdrop"><section className="edit-panel" role="dialog" aria-modal="true" aria-labelledby="additional-makeup-title"><div className="section-head"><div><h2 id="additional-makeup-title">추가 보강 · {row.name}</h2><p>{row.day} · 정규 수업과 별도로 관리</p></div><CloseButton disabled={busy} onClick={close}/></div>
 <p>같은 날 정규 수업과 함께 할 보강을 예약하세요. 정규 출석을 체크해도 보강은 자동 완료되지 않습니다.</p>
 {extras.length>0&&<div className="notice"><strong>기록된 추가 보강 {extras.length}회</strong>{extras.map(m=><p key={m.id}>{m.relatedDay} 수업 · {m.status==='makeup_reserved'?'예약 · 출석·차감 없음':'보강 완료'} {m.status==='makeup_reserved'&&<button type="button" disabled={busy||!canComplete} onClick={()=>void submit(undefined,m.id)}>실제 보강 완료</button>} <button type="button" disabled={busy} onClick={()=>void submit(m.id)}>이 보강 취소</button></p>)}</div>}
 <form onSubmit={e=>{e.preventDefault();void submit();}}>
 <label>추가 보강 상태<select value={status} disabled={busy} onChange={e=>setStatus(e.target.value as typeof status)}><option value="makeup_reserved">예약 · 출석·차감 없음</option><option value="makeup" disabled={!canAddCompleted}>완료 · 실제 수업함</option></select></label>
 <label>추가 보강 횟수<input type="number" required min="1" max={Math.max(1,10-extras.length)} value={sources.length} disabled={busy} onChange={e=>{const n=Number(e.target.value);if(Number.isInteger(n)&&n>=1&&n<=10-extras.length)setSources(old=>Array.from({length:n},(_,i)=>old[i]||''));}}/></label>
 {sources.map((source,index)=><label key={index}>보강 {index+1} 원수업 날짜<select required value={source} disabled={busy} onChange={e=>setSources(old=>old.map((value,i)=>i===index?e.target.value:value))}><option value="">결석·여행 수업 선택</option>{options.filter(r=>r.day===source||!sources.includes(r.day)).map(r=><option key={r.day} value={r.day}>{r.day}{r.ordinal?` · ${r.ordinal}회차`:''}{r.day>row.day?' · 선보강':''}{r.charged?' · 이미 차감됨':''}</option>)}</select></label>)}
 {!options.length&&<p className="notice">추가할 보강 원수업이 없습니다. 원래 날짜가 결석·여행·병가로 기록돼 있는지 확인해주세요.</p>}
 <p className="notice">정규 수업 회차는 그대로 유지됩니다. 보강은 원수업 회차에 연결하며, 이미 차감된 수업을 다시 차감하지 않습니다. 예약은 출석 인원·차감에 포함되지 않으며, 실제 보강한 뒤 예약의 ‘실제 보강 완료’를 누르세요.</p>
 {error&&<p role="alert" className="error">{error}</p>}
 <button className="primary" disabled={busy||!options.length||extras.length>=10}>{busy?'저장 중…':`추가 보강 ${sources.length}회 ${status==='makeup_reserved'?'예약':'완료'} 저장`}</button>
 </form></section></div>;
}
