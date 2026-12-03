import type {LedgerEvidence} from './course-ledger';
import {projectLessonLedger,type LessonLedgerSeed} from './lesson-ledger';
import {integer,validDay,type Invoice} from './model';

// Explicitly reunite an incorrectly shortened pass and its unpaid successor.
// Never infer that a paid successor is a duplicate or change attendance facts.
export function passContractCorrection(e:LedgerEvidence,seed:LessonLedgerSeed,input:Record<string,unknown>,today:string,stamp:string){
 const a=e.account,units=integer(input.units,1,200,'수강 횟수'),amount=integer(input.amount,1,100000000,'수강료');
 const target=e.invoices.find(i=>i.id===input.targetInvoiceId&&i.status!=='cancelled');
 const duplicate=e.invoices.find(i=>i.id===input.supersededInvoiceId&&i.status!=='cancelled');
 if(a.ledgerVersion!==2||!a.active||a.nextPass||!target||!duplicate||target.id===duplicate.id)throw Error('정정할 수강권과 앞당겨진 청구를 확인해주세요. 예약 수강권은 먼저 확인해야 합니다.');
 const start=validDay(target.lessonDate||target.cycleStart),nextStart=validDay(duplicate.lessonDate||duplicate.cycleStart);
 if(start>today||nextStart<=start||units<=target.units||target.allocationState!=='allocated'||duplicate.allocationState!=='allocated'||!target.passId||duplicate.passId!==a.currentPassId)throw Error('횟수가 잘못 줄어든 이전 수강권과 현재 수강권만 합쳐 정정할 수 있습니다.');
 if([target,duplicate].some(i=>i.reservedPass||i.linkReview||i.needsReview)||duplicate.renewalReservation?.mode==='date'||seed.passes.find(p=>p.invoiceId===duplicate.id)?.fixedStart)throw Error('별도 날짜로 등록하거나 확인이 필요한 수강권은 합칠 수 없습니다.');
 if(e.invoices.some(i=>i.id!==target.id&&i.id!==duplicate.id&&i.status!=='cancelled'&&(i.lessonDate||i.cycleStart||'9999')>=start))throw Error('이후 다른 수강권이 있어 개별 확인이 필요합니다.');
 const paid=e.payments.filter(p=>p.invoiceId===target.id&&!p.cancelledAt).reduce((n,p)=>n+p.amount,0);
 if(paid!==target.paid||amount<paid||duplicate.paid!==0||e.payments.some(p=>p.invoiceId===duplicate.id&&!p.cancelledAt))throw Error('실제 수납과 청구 합계가 다르거나 다음 수강권에 수납이 있습니다. 수납 기록을 먼저 확인해주세요.');
 const before=projectLessonLedger(a,seed,e.attendance,e.invoices,today);
 if(before.issues.length)throw Error(before.issues.join(' / '));
 const corrected:Invoice={...target,units,amount,allocatedUnits:units,status:paid===amount?'paid':'open',updatedAt:stamp};
 const cancelled:Invoice={...duplicate,status:'cancelled',allocationState:'pending',allocatedUnits:0,creditUnits:0,updatedAt:stamp};
 const invoices=e.invoices.map(i=>i.id===target.id?corrected:i.id===duplicate.id?cancelled:i);
 const account={...a,planUnits:units,planAmount:amount,passHistory:[...(a.passHistory||[]).filter(p=>p.start!==start&&p.start!==nextStart),{start,units}].sort((a,b)=>a.start.localeCompare(b.start)),updatedAt:stamp};
 const projection=projectLessonLedger(account,seed,e.attendance,invoices,today);
 const current=projection.passes.find(p=>p.id===target.passId);
 if(projection.issues.length||projection.currentPassId!==target.passId||!current||current.usedOrdinal>units||projection.currentRemaining<0||projection.passes.some(p=>p.actual&&p.start>start))throw Error('확인된 수업이 정정할 수강권 횟수를 넘습니다. 출결과 이후 수강권을 먼저 확인해주세요.');
 for(const row of e.attendance.filter(r=>r.day<start))if(JSON.stringify(before.assignments[row.id])!==JSON.stringify(projection.assignments[row.id]))throw Error('이전 수강권 출결에 영향이 있어 저장하지 않았습니다.');
 return {account,corrected,cancelled,projection,start};
}
