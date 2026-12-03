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
async function testPayment(s,input,actor){
 const invoice=s.records.get('opsInvoices/'+input.invoiceId);
 return s.service.payment({expectedInvoiceUpdatedAt:invoice?.updatedAt||'',lessonDate:invoice?.lessonDate||invoice?.cycleStart||input.paymentDate||s.load('model').seoulDay(),...input},actor);
}

async function shortenedPassFixture(){
 const s=setup();await s.seed('v2',6);
 const {account,invoices,seed,row}=canonicalFixture();
 Object.assign(account,{ledgerVersion:2,planUnits:8,planAmount:160000,remaining:6,currentPassId:'b',currentPassStart:'2026-10-09',openInvoiceId:'b',updatedAt:'v1',passHistory:[{start:'2026-10-01',units:8}]});
 Object.assign(invoices[0],{units:8,amount:160000,paid:160000,allocatedUnits:8,updatedAt:'v1'});
 Object.assign(invoices[1],{lessonDate:'2026-10-09',cycleStart:'2026-10-09',units:8,amount:160000,paid:0,status:'open',allocatedUnits:8,updatedAt:'v1'});
 seed.passes=invoices.map(i=>({id:i.id,invoiceId:i.id,start:i.lessonDate,units:i.units,amount:i.amount}));
 seed.archived=[{day:'2026-09-07',passId:'old',ordinal:7,charged:0,makeupEligible:true},{day:'2026-09-14',passId:'old',ordinal:8,charged:0,makeupEligible:true}];
 s.records.set('opsAccounts/v2',{...s.records.get('opsAccounts/v2'),...account});
 for(const i of invoices)s.records.set('opsInvoices/'+i.id,i);
 s.records.set('opsCourseLedgers/v2',{version:2,seed,revision:'v1'});
 for(let d=1;d<=10;d++){const r=row(`2026-10-${String(d).padStart(2,'0')}`);s.records.set('opsAttendance/'+r.id,{...r,passId:d<=8?'a':'b',updatedAt:'v1'});}
 const pause=row('2026-10-11','paused',0);s.records.set('opsAttendance/'+pause.id,pause);
 const makeup=row('2026-10-12','makeup_reserved',0,'2026-09-07');s.records.set('opsAttendance/'+makeup.id,makeup);
 s.records.set('opsPayments/original',{id:'original',studentId:'v2',invoiceId:'a',passId:'a',amount:160000,method:'카드',paymentDate:'2026-10-01',at:'2026-10-01T01:00:00Z'});
 const svc=s.load('course-ledger-service');
 const request=async()=>({studentId:'v2',requestId:'restore-contract',fingerprint:svc.ledgerFingerprint(await svc.readCourseLedgerEvidence('v2')),kind:'pass-contract',targetInvoiceId:'a',supersededInvoiceId:'b',units:12,amount:180000,reason:'원장 확인: 계속 주 3회 12회권이며 다음 청구가 앞당겨짐'});
 return {...s,request};
}
test('historical pass contract restores 12 lessons atomically, preserves facts and makeups, and accepts the difference once',async()=>{
 const s=await shortenedPassFixture(),before=structuredClone(s.records),input=await s.request();
 const fix=s.load('ledger-correction').correctLedgerLink;
 await fix(input,'owner');
 const a=s.records.get('opsAccounts/v2');assert.equal(a.remaining,2);assert.equal(a.planUnits,12);assert.equal(a.planAmount,180000);assert.equal(a.currentPassStart,'2026-10-01');assert.equal(a.previousMakeups,2);
 assert.equal(s.records.get('opsInvoices/a').paid,160000);assert.equal(s.records.get('opsInvoices/a').status,'open');assert.equal(s.records.get('opsInvoices/b').status,'cancelled');
 assert.equal(s.records.get('opsCourseLedgers/v2').projection.labels['v2_2026-10-09'],'9');assert.equal(s.records.get('opsCourseLedgers/v2').projection.labels['v2_2026-10-10'],'10');
 const facts=r=>{const {passId,passAllocations,updatedAt,...rest}=r;return rest;};
 for(const [key,old] of before)if(key.startsWith('opsAttendance/'))assert.deepEqual(facts(s.records.get(key)),facts(old));
 assert.deepEqual(s.records.get('opsPayments/original'),before.get('opsPayments/original'));
 const after=structuredClone(s.records);await fix(input,'owner');assert.deepEqual(s.records,after);
 await testPayment(s,{invoiceId:'a',requestId:'difference',amount:20000,method:'카드',paymentDate:'2026-10-10'},'owner');
 assert.equal(s.records.get('opsAccounts/v2').remaining,2);assert.equal(s.records.get('opsInvoices/a').paid,180000);assert.equal(s.records.get('opsInvoices/a').status,'paid');
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsPayments/')).length,2);
 const saved=structuredClone(s.records);await testPayment(s,{invoiceId:'a',requestId:'difference',amount:20000,method:'카드',paymentDate:'2026-10-10'},'owner');assert.deepEqual(s.records,saved);
});
test('historical pass contract rejects paid successors, stale evidence, overflow and fixed dated renewals atomically',async()=>{
 for(const kind of ['paid','stale','overflow','dated','receipt','other']){
  const s=await shortenedPassFixture();
  if(kind==='paid')s.records.get('opsInvoices/b').paid=1;
  if(kind==='dated')s.records.get('opsCourseLedgers/v2').seed.passes[1].fixedStart=true;
  if(kind==='receipt')s.records.set('opsPayments/other',{id:'other',studentId:'v2',invoiceId:'b',amount:20000});
  if(kind==='other')s.records.set('opsInvoices/c',{...s.records.get('opsInvoices/b'),id:'c',passId:'c',lessonDate:'2026-12-25'});
  const input=await s.request();if(kind==='stale')input.fingerprint='stale';if(kind==='overflow')input.units=9;
  const before=structuredClone(s.records);await assert.rejects(s.load('ledger-correction').correctLedgerLink(input,'owner'));assert.deepEqual(s.records,before,kind);
 }
});
test('historical pass contract cannot reduce received money and cancels queued notices without sending',async()=>{
 const s=await shortenedPassFixture();let input=await s.request();input.amount=150000;
 const before=structuredClone(s.records);await assert.rejects(s.load('ledger-correction').correctLedgerLink(input,'owner'),/수납/);assert.deepEqual(s.records,before);
 s.records.set('opsNotices/billing_b',{id:'billing_b',studentId:'v2',status:'processing'});
 input=await s.request();await assert.rejects(s.load('ledger-correction').correctLedgerLink(input,'owner'),/처리 중/);
 s.records.get('opsNotices/billing_b').status='queued';await s.load('ledger-correction').correctLedgerLink(await s.request(),'owner');assert.equal(s.records.get('opsNotices/billing_b').status,'cancelled');
});
