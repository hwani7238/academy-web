import type {Account,Attendance,Invoice} from './model';
import {attendanceSequence} from './attendance-sequence';
import {activateNextPass} from './next-pass';
import {lessonPass,passDay,passInvoice,requireUniquePass} from './pass-link';

const absence=(r:Attendance)=>r.units===0&&['absent','travel','sick','late_cancel'].includes(r.status||'')&&!r.passAllocations?.length;

/** A dated first lesson owns its advance makeup, even if legacy rows still
 * carry the previously active pass. Never infer ownership from payment dates. */
export function firstMakeupLinks(invoices:Invoice[],records:Attendance[]){
 const links=new Map<string,{row:Attendance;passId:string}>();
 for(const invoice of invoices){
  const day=passDay(invoice);
  if(!day||!invoice.passId||invoice.status==='cancelled'||invoice.needsReview||invoice.linkReview)continue;
  if(invoices.filter(i=>i.studentId===invoice.studentId&&i.status!=='cancelled'&&(passDay(i)===day||i.passId===invoice.passId)).length!==1)continue;
  const source=records.find(r=>r.studentId===invoice.studentId&&r.day===day);
  if(!source||!absence(source))continue;
  const makeups=records.filter(r=>r.studentId===invoice.studentId&&r.day<day&&r.relatedDay===day&&r.status==='makeup'&&!r.passAllocations?.length);
  const extras=records.flatMap(r=>r.studentId===invoice.studentId&&r.day<day?(r.additionalMakeups||[]).filter(m=>m.status==='makeup'&&m.relatedDay===day):[]);
  if(makeups.length+extras.length!==1)continue;
  for(const row of [source,...makeups])links.set(row.id,{row,passId:invoice.passId});
 }
 return [...links.values()];
}

/** Activate an unambiguous exhausted renewal on its original first lesson,
 * while charging the actual advance attendance only once. */
export function advanceFirstMakeupPass(account:Account,invoices:Invoice[],records:Attendance[],row:Attendance,stamp:string,newId:string){
 if(account.ledgerVersion===2||account.remaining>0||!account.currentPassStart||row.status!=='makeup'||row.units<=0||!row.relatedDay||row.relatedDay<=row.day||row.relatedDay<=account.currentPassStart)return null;
 const source=records.find(r=>r.studentId===account.id&&r.day===row.relatedDay);
 if(!source||!absence(source))return null;
 const sequence=attendanceSequence([account],records.filter(r=>r.studentId===account.id&&r.day>=account.currentPassStart!&&r.day<=source.day),[],{positions:{},cycleStarts:[{studentId:account.id,day:account.currentPassStart}]});
 if(sequence.labels.get(account.id+'_'+source.day)!=='1')return null;
 if(invoices.some(i=>i.studentId===account.id&&i.status!=='cancelled'&&i.allocationState==='allocated'&&passDay(i)===source.day))return null;
 if(account.nextPass){
  const next=account.nextPass;
  if(source.day<(next.mode==='date'?next.start:next.reservedOn))return null;
  const invoice=invoices.find(i=>i.id===next.invoiceId);
  if(!invoice)throw Error('예약 수강권의 청구를 확인해주세요.');
  requireUniquePass(invoices,invoice,source.day);
  return {account:activateNextPass(account,invoice,source.day,stamp),passId:invoice.passId||invoice.id,invoice:{...passInvoice(invoice,true,stamp),reservedPass:false,renewalReservation:next,lessonDate:source.day,cycleStart:source.day,updatedAt:stamp},created:false};
 }
 const result=lessonPass(account,invoices,source.day,1,undefined,stamp,newId,source.day,records);
 return result.invoice?result:null;
}
