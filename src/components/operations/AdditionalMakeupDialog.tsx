'use client';
import {useRef,useState} from 'react';
import type {Attendance,Snapshot} from '@/lib/operations/model';
import {makeupSourceOptions} from '@/lib/operations/makeup-options';
import {CloseButton} from './CloseButton';

export function AdditionalMakeupDialog({data,row,missedLessons,save,close}:{data:Snapshot;row:Attendance;missedLessons:Record<string,string>;save:(v:Record<string,unknown>)=>Promise<unknown>;close:()=>void}){
 const [sources,setSources]=useState(['']),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const requestId=useRef(crypto.randomUUID()),saving=useRef(false);
 const extras=(row.additionalMakeups||[]).filter(m=>m.status==='makeup');
 const options=makeupSourceOptions(data,row.studentId,row.day,missedLessons).filter(r=>!(['makeup','makeup_reserved'].includes(row.status||'')&&r.day===row.relatedDay));
 async function submit(cancelId?:string){
  if(saving.current)return;saving.current=true;setBusy(true);setError('');
  try{await save({action:'saveAdditionalMakeups',studentId:row.studentId,day:row.day,requestId:requestId.current,expectedUpdatedAt:row.updatedAt,...(cancelId?{cancelId}:{relatedDays:sources})});close();}
  catch(e){setError(e instanceof Error?e.message:'추가 보강을 저장하지 못했습니다.');}
  finally{saving.current=false;setBusy(false);}
 }
 return <div className="panel-backdrop"><section className="edit-panel" role="dialog" aria-modal="true" aria-labelledby="additional-makeup-title"><div className="section-head"><div><h2 id="additional-makeup-title">추가 보강 · {row.name}</h2><p>{row.day} · 기존 {row.status==='makeup'?'보강':'정규 출석'} 유지</p></div><CloseButton disabled={busy} onClick={close}/></div>
 <p>같은 날 이어서 실제로 수업한 보강을 추가합니다. 보강마다 빠졌던 원수업 날짜를 선택하세요.</p>
 {extras.length>0&&<div className="notice"><strong>기록된 추가 보강 {extras.length}회</strong>{extras.map(m=><p key={m.id}>{m.relatedDay} 수업 보강 <button type="button" disabled={busy} onClick={()=>void submit(m.id)}>이 보강 취소</button></p>)}</div>}
 <form onSubmit={e=>{e.preventDefault();void submit();}}>
 <label>추가 보강 횟수<input type="number" required min="1" max={Math.max(1,10-extras.length)} value={sources.length} disabled={busy} onChange={e=>{const n=Number(e.target.value);if(Number.isInteger(n)&&n>=1&&n<=10-extras.length)setSources(old=>Array.from({length:n},(_,i)=>old[i]||''));}}/></label>
 {sources.map((source,index)=><label key={index}>보강 {index+1} 원수업 날짜<select required value={source} disabled={busy} onChange={e=>setSources(old=>old.map((value,i)=>i===index?e.target.value:value))}><option value="">결석·여행 수업 선택</option>{options.filter(r=>r.day===source||!sources.includes(r.day)).map(r=><option key={r.day} value={r.day}>{r.day}{r.ordinal?` · ${r.ordinal}회차`:''}{r.day>row.day?' · 선보강':''}{r.charged?' · 이미 차감됨':''}</option>)}</select></label>)}
 {!options.length&&<p className="notice">추가할 보강 원수업이 없습니다. 원래 날짜가 결석·여행·병가로 기록돼 있는지 확인해주세요.</p>}
 <p className="notice">정규 수업 회차는 그대로 유지됩니다. 보강은 원수업 회차에 연결하며, 이미 차감된 수업을 다시 차감하지 않습니다. 예약만 한 경우에는 완료로 입력하지 마세요.</p>
 {error&&<p role="alert" className="error">{error}</p>}
 <button className="primary" disabled={busy||!options.length||extras.length>=10}>{busy?'저장 중…':`추가 보강 ${sources.length}회 완료 저장`}</button>
 </form></section></div>;
}
