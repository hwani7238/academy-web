import {projectLessonLedger,type LessonLedgerSeed,type ArchivedLesson,type LedgerPassSeed} from './lesson-ledger';
import type {LedgerEvidence} from './course-ledger';
import {attendanceSequence} from './attendance-sequence';
import {legacyAttendanceAppearance} from './attendance-appearance';
import {passStart} from './pass-settlement';

export type LedgerMigrationPreview={seed:LessonLedgerSeed;projection:ReturnType<typeof projectLessonLedger>;issues:string[];beforeRemaining:number;afterRemaining:number;ready:boolean};
/** Preserve the imported opening history as an explicit baseline. Current and
 * subsequent passes are rebuilt from real attendance, not receipt side effects. */
export function prepareLessonLedger(e:LedgerEvidence,today:string,fingerprint:string):LedgerMigrationPreview{
 const a=e.account,combined=new Map((e.sheet?.history||[]).map(r=>[r.day,r]));for(const r of e.attendance)combined.set(r.day,r);
 const records=[...combined.values()].filter(r=>r.studentId===a.id).sort((x,y)=>x.day.localeCompare(y.day));
 const dated=e.invoices.filter(i=>i.status!=='cancelled'&&i.allocationState==='allocated'&&passStart(i)&&passStart(i)<=today).sort((x,y)=>passStart(x).localeCompare(passStart(y)));
 const issues:string[]=[];
 const modernFirst=records[0]?.day||today;
 // Start at a financially identified pass, retaining earlier source lessons as
 // archived makeup rights. Do not reinterpret years of spreadsheet history.
 const first=dated.filter(i=>passStart(i)<=modernFirst).at(-1)||dated[0];
 let from=first?passStart(first):modernFirst;
 const effectiveBills=dated.filter(i=>passStart(i)>=from);
 const passSeeds:LedgerPassSeed[]=effectiveBills.map((i,n)=>({id:i.passId||i.id,invoiceId:i.id,start:passStart(i),units:i.units,amount:i.amount,fixedStart:n===0||!!i.renewalReservation&&i.renewalReservation.mode==='date'}));
 if(new Set(passSeeds.map(p=>p.start)).size!==passSeeds.length)issues.push('같은 시작일의 수강권이 여러 개입니다.');
 if(!passSeeds.length){
  // An opening balance is evidence of rights, not a receipt. Preserve it without
  // manufacturing paid status; owner review resolves its historical linkage.
  const firstSource=records.filter(r=>!['makeup','makeup_reserved','paused','excused_sick','cancelled'].includes(r.status||'present'))[0];
  const firstOrdinal=firstSource&&Number(e.sheet?.cells.find(c=>c.day===firstSource.day)?.value);
  if(firstSource&&firstOrdinal&&Number.isInteger(firstOrdinal)&&firstOrdinal<=a.planUnits){from=firstSource.day;passSeeds.push({id:`opening_${a.id}`,invoiceId:'',start:from,units:a.planUnits,amount:a.planAmount,openingOrdinal:firstOrdinal-1,openingUsed:firstOrdinal-1,fixedStart:true});}
  else{from=today;passSeeds.push({id:`opening_${a.id}`,invoiceId:'',start:today,units:a.planUnits,amount:a.planAmount,openingOrdinal:Math.max(0,a.planUnits-a.remaining),openingUsed:Math.max(0,a.planUnits-a.remaining),fixedStart:true});
  issues.push('현재 수강권의 시작일·수납 연결 확인 필요');}
 }
 const references=e.references.filter(r=>records.some(v=>v.day===r.day));
 const sequence=attendanceSequence([a],records,e.legacy,{positions:{},references,cycleStarts:effectiveBills.map(i=>({studentId:a.id,day:passStart(i)}))});
 const firstRecord=records.find(r=>r.day>=from&&!['paused','excused_sick','cancelled','makeup','makeup_reserved'].includes(r.status||'present'));
 if(firstRecord&&firstRecord.day>from){
  const ref=e.sheet?.cells.find(r=>r.day===firstRecord.day)||e.references.find(r=>r.day===firstRecord.day),legacy=e.legacy.filter(r=>r.day>=from&&r.day<firstRecord.day).sort((x,y)=>x.day.localeCompare(y.day));
  const n=ref?Number(ref.value.split(/[·,+]/)[0]):legacy.length?Number(legacy.at(-1)!.value)+1:undefined;
  if(n&&Number.isInteger(n)&&n<=passSeeds[0].units){passSeeds[0].openingOrdinal=n-1;passSeeds[0].openingUsed=n-1;}
  else if(!legacy.length&&from!==firstRecord.day)issues.push(`${from}: 첫 수업일부터 ${firstRecord.day} 이전의 회차 확인 필요`);
 }
 const archived:ArchivedLesson[]=[];
 const sources=new Set(records.filter(r=>['makeup','makeup_reserved'].includes(r.status||'')&&r.relatedDay&&r.relatedDay<from).map(r=>r.relatedDay!));
 for(const row of records.filter(r=>r.day<from&&['absent','travel','sick','late_cancel'].includes(r.status||'')))sources.add(row.day);
 for(const day of sources){
  const row=records.find(r=>r.day===day),old=e.legacy.find(r=>r.day===day),ref=e.sheet?.cells.find(r=>r.day===day)||e.references.find(r=>r.day===day);
  const status=row?.status||(old?legacyAttendanceAppearance(old).tone:ref?legacyAttendanceAppearance(ref).tone:'');
  const ordinal=Number(sequence.labels.get(`${a.id}_${day}`)||ref?.value||old?.value);
  const eligible=['absent','travel','sick','late_cancel'].includes(status||'');
  if(!eligible)issues.push(`${day}: 이전 보강 원수업 확인 필요`);
  archived.push({day,passId:row?.passId||`archived_${a.id}_${day}`,ordinal:Number.isInteger(ordinal)&&ordinal>0?ordinal:null,charged:row?.units||0,makeupEligible:eligible});
 }
 for(const i of e.invoices.filter(i=>i.status!=='cancelled'&&i.paid>0&&(!passStart(i)||i.linkReview)))issues.push(`수납 ${i.id}: 첫 수업일 연결 확인 필요`);
 // A spreadsheet-only date is not proof of an additional attendance. Keep its
 // original reference unchanged, and rely on the signed/manual source records.
 const seed:LessonLedgerSeed={version:2,...(e.sheet?.deferredDays?.length?{deferredDays:e.sheet.deferredDays}:{}),...(e.sheet?{history:e.sheet.history}:{}),from,passes:passSeeds,archived,adjustments:[],createdAt:today,sourceFingerprint:fingerprint};
 const projection=projectLessonLedger(a,seed,records,e.invoices,today);
 for(const row of e.sheet?.history||[]){const expected=e.sheet?.cells.find(c=>c.day===row.day)?.value,actual=projection.labels[`${a.id}_${row.day}`];if(row.day>=from&&!e.sheet?.deferredDays?.includes(row.day)&&!['paused','excused_sick','cancelled'].includes(records.find(r=>r.day===row.day)?.status||'')&&expected&&actual!==expected)issues.push(`${row.day}: 원본 장부 ${expected}회와 수강권 연결 ${actual||'미확인'}회가 다릅니다.`);}
 for(const pass of passSeeds){const cell=e.sheet?.cells.find(c=>c.day===pass.start),row=records.find(r=>r.day===pass.start);if(cell&&Number(cell.value)!==1&&!['makeup','makeup_reserved','paused','excused_sick','cancelled'].includes(row?.status||'present'))issues.push(`${pass.start}: 원본 장부는 ${cell.value}회인데 수강권 시작일로 연결되어 있습니다.`);}
 issues.push(...projection.issues);
 const current=projection.passes.find(p=>p.id===projection.currentPassId);
 if(current&&!current.actual&&!records.some(r=>r.day>=from))issues.push('현재 수강권의 실제 출결이 없어 시작 잔여 확인 필요');
 return {seed,projection,issues:[...new Set(issues)],beforeRemaining:a.remaining,afterRemaining:projection.currentRemaining,ready:issues.length===0};
}

/** Source supplements remain a preview until explicitly applied. Existing
 * canonical corrections take priority over an unchanged original spreadsheet. */
export function previewLessonLedgerMigration(e:LedgerEvidence,today:string,fingerprint:string,stored?:{version?:number;seed?:LessonLedgerSeed}){
 if(stored?.version!==2||!stored.seed)return {...prepareLessonLedger(e,today,fingerprint),pendingSource:false};
 const old=stored.seed,additions=(e.sheet?.history||[]).filter(r=>r.day>=old.from&&!old.history?.some(v=>v.day===r.day)&&!e.attendance.some(v=>v.day===r.day));
 if(!additions.length){const projection=projectLessonLedger(e.account,old,e.attendance,e.invoices,today);return {seed:old,projection,issues:projection.issues,beforeRemaining:e.account.remaining,afterRemaining:projection.currentRemaining,ready:!projection.issues.length,pendingSource:false};}
 const history=new Map((e.sheet?.history||[]).map(r=>[r.day,r]));for(const r of old.history||[])history.set(r.day,r);
 const preview=prepareLessonLedger({...e,sheet:{...e.sheet!,history:[...history.values()]}},today,fingerprint);
 preview.seed.adjustments=old.adjustments;const projection=projectLessonLedger(e.account,preview.seed,e.attendance,e.invoices,today);
 const issues=[...new Set([...preview.issues,...projection.issues])];
 return {...preview,projection,afterRemaining:projection.currentRemaining,issues,ready:!issues.length,pendingSource:true};
}

/** Some paper ledgers number several prepaid passes continuously (1..12 for
 * three 4-lesson passes). This interpretation requires explicit owner approval;
 * original source cells, attendance and receipts are never rewritten. */
export function prepaidSeriesEvidence(e:LedgerEvidence){
 if(!e.sheet||e.account.ledgerVersion===2)return null;
 const bills=e.invoices.filter(i=>i.status!=='cancelled').sort((a,b)=>passStart(a).localeCompare(passStart(b)));
 if(bills.length<2||bills.length>24)return null;
 const units=bills[0].units,start=passStart(bills[0]);
 if(!start||units!==e.account.planUnits||bills.some(i=>!passStart(i)||i.units!==units||i.amount!==bills[0].amount||i.paid!==i.amount||i.status!=='paid'||i.linkReview||i.allocationState!=='allocated'||e.payments.filter(p=>p.invoiceId===i.id&&!p.cancelledAt).reduce((n,p)=>n+p.amount,0)!==i.amount))return null;
 if(bills.some((i,n)=>Number(e.sheet!.cells.find(c=>c.day===passStart(i))?.value)!==n*units+1))return null;
 const end=bills.at(-1)!;const range=e.sheet.cells.filter(c=>c.day>=start);
 if(range.some(c=>!/^\d+$/.test(c.value)||Number(c.value)<1||Number(c.value)>units*bills.length))return null;
 const value=(day:string,v:string)=>day>=start&&/^\d+$/.test(v)?String((Number(v)-1)%units+1):v;
 const evidence:LedgerEvidence={...e,sheet:{...e.sheet,cells:e.sheet.cells.map(c=>({...c,value:value(c.day,c.value)}))},references:e.references.map(r=>({...r,value:value(r.day,r.value)}))};
 return {evidence,start,units,count:bills.length,lastStart:passStart(end)};
}
