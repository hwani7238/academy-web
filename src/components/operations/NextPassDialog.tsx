'use client';
import {useEffect,useRef,useState} from 'react';
import {type Account,type Invoice,seoulDay} from '@/lib/operations/model';
import {currentPassInvoice} from '@/lib/operations/next-pass';
import {CloseButton} from './CloseButton';
import {PassHistoryDialog} from './PassHistoryDialog';
const won=(n:number)=>n.toLocaleString('ko-KR');
export function NextPassDialog({account,invoices,save,close}:{account:Account;invoices:Invoice[];save:(input:Record<string,unknown>)=>Promise<unknown>;close:()=>void}){
 const ref=useRef<HTMLDialogElement>(null),lock=useRef(false),next=account.nextPass,today=seoulDay();
 const currentInvoice=currentPassInvoice(account,invoices);
 const beforeStart=!!account.currentPassStart&&account.currentPassStart>today;
 const editFirst=beforeStart&&!!currentInvoice;
 const currentLabel=beforeStart?'시작 전 수강권 변경':'현재 수강권 변경';
 const [history,setHistory]=useState(false),[units,setUnits]=useState(editFirst?currentInvoice.units:next?.units||account.planUnits),[amount,setAmount]=useState(won(editFirst?currentInvoice.amount:next?.amount||account.planAmount));
 const [mode,setMode]=useState<'depleted'|'date'|'current'>(editFirst?'current':next?.mode||(account.currentPassStart===today && currentInvoice?'current':'depleted')),[start,setStart]=useState(next?.start||seoulDay()),[note,setNote]=useState(editFirst?'':next?.note||'');
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const effectiveStart = mode==='current' ? account.currentPassStart! : start;
 const amendCurrent = !!currentInvoice && (mode==='current' || (mode==='date' && start===account.currentPassStart));
 const paid=!amendCurrent && !!invoices.find(i=>i.id===next?.invoiceId)?.paid;
 useEffect(()=>{if(!history)ref.current?.showModal();},[history]);
 async function submit(cancel=false){if(lock.current)return;lock.current=true;setBusy(true);setError('');try{await save({action:'saveNextPass',studentId:account.id,expectedUpdatedAt:account.updatedAt,units,amount:Number(amount.replace(/,/g,'')),mode:mode==='current'?'date':mode,start:effectiveStart,note,cancel,amendCurrent,...(amendCurrent&&currentInvoice?{expectedInvoiceId:currentInvoice.id,expectedInvoiceUpdatedAt:currentInvoice.updatedAt||''}:{})});close();}catch(err){setError(err instanceof Error?err.message:'저장하지 못했습니다.');}finally{lock.current=false;setBusy(false);}}
 if(history)return <PassHistoryDialog account={account} save={save} close={()=>setHistory(false)}/>;
 return <dialog ref={ref} className="quick-attendance" aria-labelledby="next-pass-title" onCancel={e=>{e.preventDefault();if(!lock.current)close();}}><div className="section-head"><div><h2 id="next-pass-title">수강권 관리</h2><p>{account.name}</p></div><CloseButton disabled={busy} onClick={close}/></div>
 <p className="pass-current">{beforeStart?'시작 예정':'현재'} {account.planUnits}회 · {won(account.planAmount)}원 <strong>잔여 {account.remaining}회</strong></p>
 {beforeStart&&!currentInvoice&&!next?<p className="error" role="alert">시작 예정인 수강권의 청구 연결을 확인해주세요. 중복 청구를 막기 위해 새 예약은 잠시 제한됩니다.</p>:
 <form onSubmit={e=>{e.preventDefault();void submit();}}><h3>수강권 변경 · 예약</h3><div className="next-pass-fields"><label>{amendCurrent?'등록 횟수':'다음 등록 횟수'}<input aria-label={amendCurrent?'등록 횟수':'다음 등록 횟수'} type="number" min="1" max="200" value={units||''} disabled={busy||paid} required onInput={e=>setUnits(Number(e.currentTarget.value))}/></label><label>{amendCurrent?'수강료 (원)':'다음 수강료 (원)'}<input aria-label={amendCurrent?'수강료':'다음 수강료'} inputMode="numeric" value={amount} disabled={busy||paid||(amendCurrent && !!currentInvoice?.paid)} required onInput={e=>{const n=e.currentTarget.value.replace(/[^0-9]/g,'');setAmount(n?won(Number(n)):'');}}/></label></div>
 <label>적용 시점<select aria-label="적용 시점" value={mode} disabled={busy||(paid&&!currentInvoice)} onChange={e=>{const value=e.target.value as typeof mode;setMode(value);if(value==='current'&&currentInvoice){setUnits(currentInvoice.units);setAmount(won(currentInvoice.amount));setNote('');}else if(mode==='current'){setUnits(next?.units||account.planUnits);setAmount(won(next?.amount||account.planAmount));setNote(next?.note||'');}}}>{currentInvoice&&<option value="current">{account.currentPassStart} 시작 · {currentLabel}</option>}{(!beforeStart||next)&&<option value="depleted">현재 잔여 횟수 소진 후 첫 출석</option>}<option value="date">날짜 지정 · 과거 날짜 가능</option></select></label>
 {(mode==='date'||mode==='current')&&<label>적용 시작일<input aria-label="적용 시작일" type="date" value={effectiveStart} disabled={busy||paid||mode==='current'} required onInput={e=>setStart(e.currentTarget.value)}/><small>{amendCurrent&&beforeStart?'기존 청구 한 건의 횟수와 수강료를 변경합니다. 첫 수업일은 그대로 유지되며 새 청구가 생기지 않습니다.':amendCurrent?'기존 시작일과 출석 회차에 변경한 등록 횟수를 적용하고 잔여를 다시 계산합니다.':'지정일 이후 첫 출석을 1회차로 시작합니다. 이미 저장된 출석이 있으면 저장할 때 바로 적용하고, 새 횟수는 한 번만 추가합니다. 이전 잔여는 이월하며 기존 출석을 다시 차감하지 않습니다.'}</small></label>}
 <label>비고 (선택)<input value={note} disabled={busy||paid} maxLength={500} onChange={e=>setNote(e.target.value)} placeholder="예: 11월부터 주 3회"/></label>
 {!amendCurrent&&<p className="subtle">예약하면 청구·수납에 다음 수강료가 별도로 등록됩니다. 결제 안내는 원장 확인 후 보내세요. 선납해도 새 횟수는 적용 시점에 한 번만 추가됩니다. 보강·결석은 예약을 시작하지 않습니다.</p>}
 {paid&&<p className="subtle">예약 수강권은 수납 내역이 있어 변경·취소할 수 없습니다. 예약한 시점에 자동 적용됩니다.</p>}
 {error&&<p className="error" role="alert">{error}</p>}
 <div className="next-pass-actions">{next&&!amendCurrent&&<button type="button" disabled={busy||paid} onClick={()=>void submit(true)}>예약 취소</button>}<button className="primary" disabled={busy||paid}>{busy?'저장 중…':amendCurrent?currentLabel+' 저장':mode==='date'&&start<=today?'수강권 변경 저장':next?'예약 변경 저장':'다음 수강권 예약'}</button></div></form>}
 <button type="button" className="quiet pass-history-link" disabled={busy} onClick={()=>setHistory(true)}>이전 수강권 이력 수정</button></dialog>;
}
