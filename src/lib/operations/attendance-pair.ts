import {ATTENDANCE_LABELS,type Account,type Attendance,type Invoice,type Payment} from './model';
import {passDay} from './pass-link';
import {passUnitsOn} from './pass-history';

// Optional repair for imported courses. Only reuse existing, fully allocated
// contracts. A settled invoice is an anchor and can never be moved.
export function realignPasses(account:Account, rows:Attendance[], invoices:Invoice[], receipts:Payment[], start:string, today:string) {
  const {planUnits:size,planAmount}=account;
  if(account.ledgerVersion===2||account.nextPass||!Number.isSafeInteger(size)||size<1)
    throw Error('예약 또는 이관 수강권은 시작일을 따로 확인해주세요.');
  const lessons=rows.filter(r=>r.day>=start&&r.day<=today&&r.status!=='cancelled').sort((a,b)=>a.day.localeCompare(b.day));
  const isRegular=(r:Attendance)=>!(['paused','excused_sick'].includes(r.status||'')&&!r.units);
  const regular=lessons.filter(isRegular);
  const conflict=lessons.find(r=>r.additionalMakeups?.some(m=>m.status!=='cancelled')||r.passAllocations?.length||
    (isRegular(r)&&((r.status||'present')!=='present'||r.units!==1||passUnitsOn(account,r.day)!==size)));
  if(conflict)throw Error(conflict.day+' 출결('+ ATTENDANCE_LABELS[conflict.status||'present']+' · '+conflict.units+'회) 또는 수강권 구성이 달라 자동 연결할 수 없습니다.');
  if(regular[0]?.day!==start||new Set(regular.map(r=>r.day)).size!==regular.length)
    throw Error('실제 1회차 출석일을 확인해주세요.');
  const starts=regular.filter((_,n)=>n%size===0).map(r=>r.day);
  if(account.passHistory?.some(h=>h.start>=start&&(h.units!==size||!starts.includes(h.start)&&!invoices.some(i=>i.status==='open'&&passDay(i)===h.start)))||
    regular.some((r,n)=>r.unpaidCycleStart&&r.unpaidCycleStart!==starts[Math.floor(n/size)]))
    throw Error('수강권 이력이나 미납 표시의 시작일을 먼저 확인해주세요.');
  const active=invoices.filter(i=>i.status!=='cancelled');
  const bills=active.filter(i=>!passDay(i)||passDay(i)>=start).sort((a,b)=>passDay(a).localeCompare(passDay(b)));
  const describe=bills.map(i=>(passDay(i)||'날짜 미정')+' '+i.units+'회 '+(i.paid?'수납':'미납')+(i.allocationState==='allocated'?'':' 미연결')).join(', ');
  if(bills.length!==starts.length||new Set(bills.map(passDay)).size!==bills.length||
    bills.some(i=>!i.passId||!passDay(i)||passDay(i)>today||i.units!==size||i.amount!==planAmount||i.reservedPass||
      i.needsReview||i.linkReview||i.allocationState!=='allocated'||(i.allocatedUnits??size)!==size||
      active.some(o=>o.id!==i.id&&o.passId===i.passId)))
    throw Error('실제 시작일 '+starts.join(', ')+'과 기존 청구를 확인해주세요. '+describe);
  const live=receipts.filter(p=>!p.cancelledAt);
  if(live.some(p=>!active.some(i=>i.id===p.invoiceId))||bills.some(i=>{
    const payments=live.filter(p=>p.invoiceId===i.id);
    return payments.reduce((n,p)=>n+p.amount,0)!==i.paid||
      payments.some(p=>p.passId&&p.passId!==i.passId)||
      (i.status==='paid'?i.paid!==i.amount||!starts.includes(passDay(i)):i.paid!==0);
  }))throw Error('수납 기록 또는 납부한 수강권의 연결을 먼저 확인해주세요. '+describe);
  const displaced=bills.filter(i=>!starts.includes(passDay(i)));
  const ordered=starts.map(d=>bills.find(i=>passDay(i)===d)||displaced.shift()!);
  const last=ordered.at(-1)!;
  if((account.currentPassId&&account.currentPassId!==last.passId)||
    rows.some(r=>r.day<start&&r.passId&&bills.some(i=>i.passId===r.passId)&&r.units>0)||
    regular.some(r=>r.passId&&active.some(i=>i.passId===r.passId&&!bills.includes(i))))
    throw Error('현재 수강권과 이전 수업의 연결을 확인해주세요. '+describe);
  const assignments=regular.map((r,n)=>({id:r.id,day:r.day,from:r.passId||'',passId:ordered[Math.floor(n/size)].passId!}));
  const links=ordered.map((i,n)=>({id:i.id,from:passDay(i),to:starts[n],amount:i.amount,paid:i.paid,days:regular.slice(n*size,n*size+size).map(r=>r.day)}));
  const passHistory=[...(account.passHistory||[]).filter(h=>h.start<start),...starts.map(start=>({start,units:size}))];
  const patch={passHistory,currentPassId:last.passId!,currentPassStart:starts.at(-1)!,remaining:starts.length*size-regular.length,
    openInvoiceId:ordered.filter(i=>i.status==='open').at(-1)?.id||null,lastPassLessonDay:regular.at(-1)!.day};
  return {assignments,links,patch};
}
