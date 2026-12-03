import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import ts from 'typescript';
const require = createRequire(import.meta.url);
const root = path.resolve('src/lib/operations');
function setup() {
  const records = new Map(); let sequence = 0; let tail = Promise.resolve();
  const ref = p => ({ path: p, id: p.split('/').at(-1), get: async () => snap(p), update: async d => { if (!records.has(p)) throw Error('missing'); records.set(p, { ...records.get(p), ...structuredClone(d) }); }, set: async d => records.set(p, structuredClone(d)) });
  const snap = p => ({ exists: records.has(p), id: p.split('/').at(-1), ref: ref(p), data: () => structuredClone(records.get(p)) });
  const query = (name, filters = [], max = Infinity) => ({
    doc: id => ref(`${name}/${id || `generated-${++sequence}`}`),
    where: (field, op, value) => query(name, [...filters, [field, op, value]], max),
    limit: n => query(name, filters, n),
    get: async () => { const docs = [...records.keys()].filter(p => p.startsWith(name + '/') && p.split('/').length === 2).filter(p => filters.every(([f, op, v]) => op === '==' ? records.get(p)[f] === v : op === 'in' ? v.includes(records.get(p)[f]) : records.get(p)[f].includes(v))).slice(0,max).map(snap); return { docs, size: docs.length }; },
  });
  const db = {
    doc: ref, collection: query,
    runTransaction(fn) {
      const result = tail.then(async () => {
        const writes = []; let written = false;
        const tx = {
          get: async r => { assert.equal(written, false, 'Firestore forbids reads after writes'); return r.path ? snap(r.path) : r.get(); },
          create: (r,d) => { written = true; writes.push(['create',r.path,structuredClone(d)]); },
          set: (r,d) => { written = true; writes.push(['set',r.path,structuredClone(d)]); },
          update: (r,d) => { written = true; writes.push(['update',r.path,structuredClone(d)]); },
        };
        const value = await fn(tx);
        for (const [kind,p,d] of writes) { if (kind === 'create') assert.equal(records.has(p),false); if (kind === 'update') assert.equal(records.has(p),true); records.set(p, kind === 'update' ? {...records.get(p),...d} : d); }
        return value;
      }); tail = result.catch(() => {}); return result;
    },
  };
  class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
  const modules = {};
  function load(name) {
    if (modules[name]) return modules[name];
    const code = fs.readFileSync(path.join(root, name + '.ts'),'utf8'); const exports = {};
    modules[name] = exports;
    const output = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    new Function('require','exports',output)(id => id === './auth' ? { database: () => db, HttpError, hash: v => require('node:crypto').createHash('sha256').update(v).digest('hex') } : id.startsWith('./') ? load(id.slice(2)) : id.startsWith('../') ? load(id) : require(id), exports);
    return exports;
  }
  const service = load('service');
  const seed = async (id = 'student-a', remaining = 1) => {
    records.set(`students/${id}`, { name: '가상 학생', phone:'01000001234' });
    await service.configure({studentId:id, planUnits:8, planAmount:160000, remaining, phone:'01000001234', phones:['1234','5678'], active:true}, 'owner');
  };
  const routeExports={};
  const routeCode=fs.readFileSync('src/app/api/operations/import/route.ts','utf8');
  new Function('require','exports',ts.transpileModule(routeCode,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(id=>id.endsWith('/auth')?{database:()=>db,manager:async()=> 'owner',sameOrigin:()=>{},failure:e=>Response.json({error:e.message},{status:400}),hash:v=>require('node:crypto').createHash('sha256').update(v).digest('hex')}:id.endsWith('/service')?service:id.endsWith('/refresh-import')?load('refresh-import'):id.endsWith('/import-cache')?{invalidateImportCache:()=>{}}:load('model'),routeExports);
  const checkInRoute={};
  const checkInCode=fs.readFileSync('src/app/api/check-in/route.ts','utf8');
  new Function('require','exports',ts.transpileModule(checkInCode,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(id=>id==='next/server'?{after:()=>{}}:id.endsWith('/auth')?{database:()=>db,device:async()=> 'device',sameOrigin:()=>{},failure:e=>Response.json({error:e.message},{status:400})}:load(id.split('/').at(-1)),checkInRoute);
  return { records, service, load, seed, checkInPost:body=>checkInRoute.POST(new Request('https://test/api/check-in',{method:'POST',body:JSON.stringify(body)})), importPost:body=>routeExports.POST(new Request('https://test/api/operations/import',{method:'POST',body:JSON.stringify(body)})) };
}
function canonicalFixture(){
 const account={id:'v2',name:'새 계산 검증',active:true,planUnits:4,planAmount:180000,remaining:999};
 const bill=(id,start)=>({id,passId:id,studentId:'v2',name:account.name,lessonDate:start,cycleStart:start,units:4,amount:180000,paid:180000,status:'paid',allocationState:'allocated'});
 const invoices=[bill('a','2026-10-01'),bill('b','2026-10-05')];
 const seed={version:2,from:'2026-10-01',passes:invoices.map(i=>({id:i.id,invoiceId:i.id,start:i.lessonDate,units:i.units,amount:i.amount})),archived:[],adjustments:[],createdAt:'seed',sourceFingerprint:'original'};
 const row=(day,status='present',units=1,relatedDay='')=>({id:'v2_'+day,studentId:'v2',day,status,units,relatedDay});
 return {account,invoices,seed,row};
}
async function fixture(){
 const s=setup();await s.seed('v2',1);
 const {account,invoices,seed,row}=canonicalFixture();
 Object.assign(account,{ledgerVersion:2,remaining:1,currentPassId:'b',currentPassStart:'2026-10-05',updatedAt:'v1'});
 s.records.set('opsAccounts/v2',{...s.records.get('opsAccounts/v2'),...account});
 for(const i of invoices)s.records.set('opsInvoices/'+i.id,i);
 s.records.set('opsCourseLedgers/v2',{version:2,seed,revision:'v1'});
 for(const r of [row('2026-10-01','absent',0),row('2026-10-02','absent',1),row('2026-10-05','present'),row('2026-10-06','absent',0),row('2026-10-07','present')])s.records.set('opsAttendance/'+r.id,{...r,source:'manual',updatedAt:'v1'});
 s.records.set('opsPayments/original',{id:'original',studentId:'v2',invoiceId:'b',amount:180000,method:'카드',paymentDate:'2026-10-05'});
 const request=(sources=['2026-10-01'],extra={})=>({studentId:'v2',day:'2026-10-07',requestId:'extra',relatedDays:sources,expectedUpdatedAt:s.records.get('opsAttendance/v2_2026-10-07').updatedAt,...extra});
 return {...s,request};
}
test('regular attendance plus multiple old/current makeups preserves regular ordinal, receipts and one daily arrival',async()=>{
 const s=await fixture(),original=structuredClone(s.records.get('opsAttendance/v2_2026-10-07')),receipt=structuredClone(s.records.get('opsPayments/original'));
 const input=s.request(['2026-10-01','2026-10-02','2026-10-06']);
 await s.service.saveAdditionalMakeups(input,'owner');
 const row=s.records.get('opsAttendance/v2_2026-10-07'),p=s.records.get('opsCourseLedgers/v2').projection;
 assert.equal(row.status,'present');assert.equal(row.units,1);assert.equal(row.at,original.at);assert.equal(row.relatedDay,original.relatedDay);
 assert.equal(row.additionalMakeups.length,3);assert.deepEqual(row.additionalMakeups.map(m=>m.units),[1,0,1]);
 assert.equal(p.labels['v2_2026-10-07'],'3');assert.equal(p.currentRemaining,1);assert.equal(p.currentMakeups,0);assert.equal(p.previousMakeups,0);
 assert.deepEqual(row.additionalMakeups.map(m=>p.labels[s.load('additional-makeups').additionalMakeupKey(row,m.id)]),['1','2','2']);
 assert.deepEqual(s.records.get('opsPayments/original'),receipt);assert.equal(s.load('daily-checkins').dailyCheckins([row],'2026-10-07').length,1);
 const saved=structuredClone(s.records);await s.service.saveAdditionalMakeups(input,'owner');assert.deepEqual(s.records,saved);
 await s.service.saveAdditionalMakeups(s.request([], {requestId:'cancel-extra',cancelId:row.additionalMakeups[0].id}),'owner');
 assert.equal(s.records.get('opsAttendance/v2_2026-10-07').additionalMakeups[0].status,'cancelled');
 const next=s.records.get('opsCourseLedgers/v2').projection;assert.equal(next.currentRemaining,1);assert.equal(next.previousMakeups,1);assert.equal(next.labels['v2_2026-10-07'],'3');
});
test('duplicate, stale, missing, paused, invalid and future sources are rejected atomically',async()=>{
 for(const kind of ['same-batch','stale','missing','paused','same-day','future','reservation','other-day','same-main']){
  const s=await fixture();let input=s.request();
  if(kind==='same-batch')input.relatedDays=['2026-10-01','2026-10-01'];
  if(kind==='stale')input.expectedUpdatedAt='old';
  if(kind==='missing')input.relatedDays=['2026-09-15'];
  if(kind==='paused')s.records.get('opsAttendance/v2_2026-10-01').status='paused';
  if(kind==='same-day')input.relatedDays=['2026-10-07'];
  if(kind==='future')input.day='2099-01-01';
  if(kind==='reservation')s.records.get('opsAttendance/v2_2026-10-07').status='makeup_reserved';
  if(kind==='other-day')s.records.set('opsAttendance/v2_2026-10-08',{id:'v2_2026-10-08',studentId:'v2',day:'2026-10-08',status:'makeup_reserved',units:0,relatedDay:'2026-10-01'});
  if(kind==='same-main')Object.assign(s.records.get('opsAttendance/v2_2026-10-07'),{status:'makeup',relatedDay:'2026-10-01'});
  const before=structuredClone(s.records);await assert.rejects(s.service.saveAdditionalMakeups(input,'owner'));assert.deepEqual(s.records,before,kind);
 }
});
test('extra completion excludes its source across months and cannot be overwritten by regular edits or another makeup',async()=>{
 const s=await fixture();await s.service.saveAdditionalMakeups(s.request(['2026-10-06']),'owner');
 const row=s.records.get('opsAttendance/v2_2026-10-07');
 await assert.rejects(s.service.saveAdditionalMakeups(s.request(['2026-10-06'],{requestId:'repeat'}),'owner'),/이미/);
 await assert.rejects(s.service.recordAttendance({studentId:'v2',day:'2026-10-08',status:'makeup',units:1,relatedDay:'2026-10-06'},'owner'),/이미/);
 await assert.rejects(s.service.recordAttendance({studentId:'v2',day:row.day,status:'cancelled',units:0,expectedUpdatedAt:row.updatedAt},'owner'),/추가 보강/);
 const options=s.load('makeup-options').makeupSourceOptions({accounts:[],attendance:[],makeupBookings:[{studentId:'v2',day:row.day,relatedDay:'2026-10-06',additionalId:'extra'}]},'v2',row.day,{'v2_2026-10-06':'2'});assert.equal(options.length,0);
 const before=structuredClone(s.records);await assert.rejects(s.service.recordAttendance({studentId:'v2',day:'2026-10-06',status:'paused',units:0,expectedUpdatedAt:s.records.get('opsAttendance/v2_2026-10-06').updatedAt},'owner'),/추가 보강/);assert.deepEqual(s.records,before);
});
test('legacy additional makeup deducts only once and cancellation restores the same amount',async()=>{
 const s=await fixture();s.records.delete('opsCourseLedgers/v2');delete s.records.get('opsAccounts/v2').ledgerVersion;
 await s.service.saveAdditionalMakeups(s.request(['2026-10-01','2026-10-06']),'owner');
 assert.equal(s.records.get('opsAccounts/v2').remaining,0);
 const row=s.records.get('opsAttendance/v2_2026-10-07');assert.deepEqual(row.additionalMakeups.map(m=>m.balanceUnits),[0,1]);
 await s.service.saveAdditionalMakeups(s.request([], {cancelId:row.additionalMakeups[1].id,requestId:'cancel'}),'owner');assert.equal(s.records.get('opsAccounts/v2').remaining,1);
});
test('advance additional makeup uses the future reserved source; reservation remains absent from actual headcount',async()=>{
 const s=await fixture();s.records.set('opsAttendance/v2_2026-10-08',{id:'v2_2026-10-08',studentId:'v2',day:'2026-10-08',status:'travel',units:0,updatedAt:'v1'});
 await s.service.saveAdditionalMakeups(s.request(['2026-10-08']),'owner');
 const p=s.records.get('opsCourseLedgers/v2').projection;assert.equal(p.labels['v2_2026-10-07'],'3');assert.equal(p.currentMakeups,1);
 assert.equal(s.load('daily-checkins').dailyCheckins([{studentId:'v2',day:'2026-10-08',source:'manual',status:'makeup_reserved',units:0}],'2026-10-08').length,0);
});
test('simultaneous requests cannot register two copies and cancel/re-add retains history',async()=>{
 const s=await fixture(),a=s.request(),b=s.request(['2026-10-01'],{requestId:'other-window'});
 const results=await Promise.allSettled([s.service.saveAdditionalMakeups(a,'owner'),s.service.saveAdditionalMakeups(b,'owner')]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 let row=s.records.get('opsAttendance/v2_2026-10-07');assert.equal(row.additionalMakeups.length,1);
 await s.service.saveAdditionalMakeups(s.request([],{requestId:'cancel',cancelId:row.additionalMakeups[0].id}),'owner');
 await s.service.saveAdditionalMakeups(s.request(['2026-10-01'],{requestId:'again'}),'owner');
 row=s.records.get('opsAttendance/v2_2026-10-07');assert.deepEqual(row.additionalMakeups.map(m=>m.status),['cancelled','makeup']);
 const p=s.records.get('opsCourseLedgers/v2').projection;assert.equal(p.currentRemaining,1);assert.equal(p.previousMakeups,1);
});
test('later regular edits preserve extra makeup identity and separate calendar labels',async()=>{
 const s=await fixture();await s.service.saveAdditionalMakeups(s.request(['2026-10-01']),'owner');
 let row=s.records.get('opsAttendance/v2_2026-10-07'),extras=structuredClone(row.additionalMakeups);
 await s.service.recordAttendance({studentId:'v2',day:row.day,status:'present',units:2,expectedUpdatedAt:row.updatedAt},'owner');
 row=s.records.get('opsAttendance/v2_2026-10-07');assert.deepEqual(row.additionalMakeups,extras);
 const stored=s.records.get('opsCourseLedgers/v2'),records=[...s.records.values()].filter(r=>r.studentId==='v2'&&r.day),account=s.records.get('opsAccounts/v2');
 const sequence=s.load('attendance-sequence').attendanceSequence([account],records,[],{positions:{},canonical:{v2:{seed:stored.seed,records,invoices:[s.records.get('opsInvoices/a'),s.records.get('opsInvoices/b')],today:'2026-10-07'}}});
 assert.equal(sequence.labels.get('v2_2026-10-07'),'3·4');assert.equal(sequence.labels.get(s.load('additional-makeups').additionalMakeupKey(row,extras[0].id)),'1');
 const monthly=s.load('integrity-review').monthlyReview([{account,attendance:[row],invoices:[],payments:[],references:[],legacy:[]}],'2026-10','stamp');
 assert.equal(monthly.attendanceCount,1);assert.equal(monthly.chargedUnits,3);
});

test('future additional reservation preserves balances, unpaid/paid invoices and regular forecasts',async()=>{
 const s=await fixture(),before=structuredClone(s.records),day='2099-01-05';
 s.records.get('opsAccounts/v2').schedule={rules:[{start:'2026-10-01',weekdays:[1,2,3,4,5,6,0]}],moves:[]};
 const input=s.request(['2026-10-06'],{day,status:'makeup_reserved',requestId:'future',expectedUpdatedAt:''});
 await s.service.saveAdditionalMakeups(input,'owner');
 const row=s.records.get('opsAttendance/v2_'+day),a=s.records.get('opsAccounts/v2'),saved=s.records.get('opsCourseLedgers/v2');
 assert.equal(row.status,'cancelled');assert.equal(row.additionalOnly,true);assert.equal(row.units,0);assert.equal(row.additionalMakeups[0].status,'makeup_reserved');assert.equal(row.additionalMakeups[0].units,0);assert.equal(a.remaining,1);assert.equal(a.currentMakeups,1);
 for(const key of ['opsInvoices/a','opsInvoices/b','opsPayments/original'])assert.deepEqual(s.records.get(key),before.get(key));
 const records=[...s.records.values()].filter(r=>r.studentId==='v2'&&r.day),invoices=[s.records.get('opsInvoices/a'),s.records.get('opsInvoices/b')];
 const view=s.load('attendance-forecast').attendanceForecastSequence([a],records,[],{positions:{},canonical:{v2:{seed:saved.seed,records,invoices,today:day}}},[day],day);
 assert.equal(view.forecast.get('v2_'+day),'4');assert.equal(view.sequence.labels.get(s.load('additional-makeups').additionalMakeupKey(row,row.additionalMakeups[0].id)),'2');
 assert.equal(s.load('daily-checkins').dailyCheckins([row],day).length,0);
 await assert.rejects(s.service.saveAdditionalMakeups({...input,requestId:'early-complete',completeId:row.additionalMakeups[0].id,expectedUpdatedAt:row.updatedAt},'owner'),/실제 수업한/);
 await s.service.saveAdditionalMakeups({...input,requestId:'future-cancel',cancelId:row.additionalMakeups[0].id,expectedUpdatedAt:row.updatedAt},'owner');
 assert.equal(s.records.get('opsAccounts/v2').remaining,1);assert.equal(s.records.get('opsAttendance/v2_'+day).additionalMakeups[0].status,'cancelled');
});
test('reservation on regular attendance completes exactly once without changing its regular ordinal',async()=>{
 const s=await fixture();await s.service.saveAdditionalMakeups(s.request(['2026-10-06'],{status:'makeup_reserved'}),'owner');
 let row=s.records.get('opsAttendance/v2_2026-10-07');assert.equal(row.units,1);assert.equal(row.status,'present');assert.equal(s.records.get('opsAccounts/v2').currentMakeups,1);
 const report=await s.load('course-ledger-service').readCourseLedgerEvidence('v2');const ledger=s.load('course-ledger').buildCanonicalCourseLedger(report,s.records.get('opsCourseLedgers/v2').seed,'2026-10-07');assert.equal(ledger.passes.find(p=>p.id==='b').slots[1].state,'makeup-due');
 await assert.rejects(s.service.saveAdditionalMakeups(s.request(['2026-10-06'],{requestId:'dup'}),'owner'),/이미/);
 await assert.rejects(s.service.recordAttendance({studentId:'v2',day:'2026-10-09',status:'makeup_reserved',units:0,relatedDay:'2026-10-06'},'owner'),/이미/);
 const input=s.request([],{requestId:'complete',completeId:row.additionalMakeups[0].id});await s.service.saveAdditionalMakeups(input,'owner');
 row=s.records.get('opsAttendance/v2_2026-10-07');assert.equal(row.additionalMakeups[0].status,'makeup');assert.equal(row.additionalMakeups[0].units,1);assert.equal(row.units,1);assert.equal(s.records.get('opsAccounts/v2').remaining,1);assert.equal(s.records.get('opsAccounts/v2').currentMakeups,0);
 const saved=structuredClone(s.records);await s.service.saveAdditionalMakeups(input,'owner');assert.deepEqual(s.records,saved);
 await assert.rejects(s.service.saveAdditionalMakeups(s.request([],{requestId:'complete-again',completeId:row.additionalMakeups[0].id}),'owner'),/완료할 보강 예약/);
});
test('extra reservation can complete before regular attendance without inventing regular attendance',async()=>{
 const s=await fixture(),day='2026-10-08';
 await s.service.saveAdditionalMakeups(s.request(['2026-10-06'],{day,status:'makeup_reserved',expectedUpdatedAt:''}),'owner');
 let row=s.records.get('opsAttendance/v2_'+day);assert.equal(s.load('daily-checkins').dailyCheckins([row],day).length,0);
 await s.service.saveAdditionalMakeups(s.request([],{day,requestId:'complete-only',completeId:row.additionalMakeups[0].id,expectedUpdatedAt:row.updatedAt}),'owner');
 row=s.records.get('opsAttendance/v2_'+day);assert.equal(row.status,'cancelled');assert.equal(row.units,0);assert.equal(s.load('daily-checkins').dailyCheckins([row],day).length,1);
 const result=await s.service.recordAttendance({studentId:'v2',day,status:'present',units:1,expectedUpdatedAt:row.updatedAt},'owner');
 for(const returned of result?.attendance||[])assert.equal(returned.updatedAt,s.records.get('opsAttendance/'+returned.id).updatedAt,'returned revision must match the saved row so the next click can complete a booking');
 row=s.records.get('opsAttendance/v2_'+day);assert.equal(row.additionalOnly,undefined);assert.equal(row.additionalMakeups[0].status,'makeup');assert.equal(row.units,1);assert.equal(s.records.get('opsAccounts/v2').remaining,0);
});
test('normal kiosk arrival never automatically completes an additional reservation',async()=>{
 const s=await fixture(),day=s.load('model').seoulDay();
 await s.service.saveAdditionalMakeups(s.request(['2026-10-06'],{day,status:'makeup_reserved',expectedUpdatedAt:''}),'owner');
 await s.service.checkIn('v2','1234','device');
 const row=s.records.get('opsAttendance/v2_'+day);assert.equal(row.status,'present');assert.equal(row.units,1);assert.equal(row.additionalMakeups[0].status,'makeup_reserved');assert.equal(row.additionalMakeups[0].units,0);
 assert.equal(s.load('daily-checkins').dailyCheckins([row],day).length,1);
});
test('completion rechecks source charging changed after reservation, so it never charges twice',async()=>{
 const s=await fixture();await s.service.saveAdditionalMakeups(s.request(['2026-10-06'],{status:'makeup_reserved'}),'owner');
 const original=s.records.get('opsAttendance/v2_2026-10-06');
 await s.service.recordAttendance({studentId:'v2',day:original.day,status:'absent',units:1,expectedUpdatedAt:original.updatedAt},'owner');
 const row=s.records.get('opsAttendance/v2_2026-10-07');await s.service.saveAdditionalMakeups(s.request([],{requestId:'charged-complete',completeId:row.additionalMakeups[0].id}),'owner');
 assert.equal(s.records.get('opsAttendance/v2_2026-10-07').additionalMakeups[0].units,0);assert.equal(s.records.get('opsAccounts/v2').remaining,1);
});

test('legacy booking has no deduction, completion deducts once, and cancellation restores it',async()=>{
 const s=await fixture();s.records.delete('opsCourseLedgers/v2');delete s.records.get('opsAccounts/v2').ledgerVersion;
 await s.service.saveAdditionalMakeups(s.request(['2026-10-06'],{status:'makeup_reserved'}),'owner');assert.equal(s.records.get('opsAccounts/v2').remaining,1);
 let row=s.records.get('opsAttendance/v2_2026-10-07');await s.service.saveAdditionalMakeups(s.request([],{completeId:row.additionalMakeups[0].id,requestId:'finish'}),'owner');assert.equal(s.records.get('opsAccounts/v2').remaining,0);
 row=s.records.get('opsAttendance/v2_2026-10-07');await s.service.saveAdditionalMakeups(s.request([],{cancelId:row.additionalMakeups[0].id,requestId:'undo'}),'owner');assert.equal(s.records.get('opsAccounts/v2').remaining,1);
});
test('nightly regular closure preserves an additional reservation without completing it',async()=>{
 const s=await fixture(),day=s.load('model').seoulDay();
 s.records.get('opsAccounts/v2').schedule={rules:[{start:'2026-10-01',weekdays:[0,1,2,3,4,5,6]}],moves:[]};
 await s.service.saveAdditionalMakeups(s.request(['2026-10-06'],{day,status:'makeup_reserved',expectedUpdatedAt:''}),'owner');
 await s.service.recordAttendance({studentId:'v2',day,status:'late_cancel',units:1,note:'close'},'system','scheduled-close');
 const row=s.records.get('opsAttendance/v2_'+day);assert.equal(row.status,'late_cancel');assert.equal(row.units,1);assert.equal(row.additionalOnly,undefined);assert.equal(row.additionalMakeups[0].status,'makeup_reserved');assert.equal(row.additionalMakeups[0].units,0);
});
