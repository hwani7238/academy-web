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
test('effective dated double lessons forecast pairs, retain moved counts and preserve source records',()=>{
 const s=setup(),sch=s.load('schedule'),forecast=s.load('attendance-forecast').attendanceForecastSequence;
 const original={rules:[{start:'2026-11-01',weekdays:[6]}],moves:[],updatedAt:'a'};
 const schedule=sch.changeSchedule(original,{start:'2026-12-01',weekdays:[6],unitsByWeekday:{6:2},expectedUpdatedAt:'a'},'b');
 assert.equal(sch.lessonUnitsOn(schedule,'2026-11-28'),1);assert.equal(sch.lessonUnitsOn(schedule,'2026-12-05'),2);
 assert.match(sch.scheduleLabel(schedule,'2026-12-05'),/주 2회.*토 2회/);
 const moved=sch.moveLesson(schedule,{from:'2026-12-12',to:'2026-12-13',expectedUpdatedAt:'b'},[],'c','2026-12-08');
 assert.equal(sch.lessonUnitsOn(moved,'2026-12-13'),2);
 const a={id:'p',active:true,planUnits:8,remaining:4,schedule};
 const dates=['2026-12-05','2026-12-12','2026-12-19'],ctx={positions:{p:4},cycleStarts:[]};
 const before=structuredClone({a,ctx});const r=forecast([a],[],[],ctx,dates,'2026-12-01');
 assert.equal(r.forecast.get('p_2026-12-05'),'5·6');assert.equal(r.forecast.get('p_2026-12-12'),'7·8');assert.equal(r.forecast.get('p_2026-12-19'),'1·2');assert.deepEqual({a,ctx},before);
 const legacySave=sch.changeSchedule(schedule,{start:'2026-12-08',weekdays:[6],expectedUpdatedAt:'b'},'d');assert.equal(sch.lessonUnitsOn(legacySave,'2026-12-12'),2);
 for(const n of [0,1.5,11,'2'])assert.throws(()=>sch.changeSchedule(original,{start:'2026-12-01',weekdays:[6],unitsByWeekday:{6:n},expectedUpdatedAt:'a'},'b'));
});
test('double scheduled kiosk arrivals charge twice exactly once and manual two lessons are not recharged',async()=>{
 const s=setup();await s.seed('double',8);const day=s.load('model').seoulDay(),weekday=new Date(day+'T00:00:00Z').getUTCDay();
 const a=s.records.get('opsAccounts/double');a.schedule={rules:[{start:day,weekdays:[weekday],unitsByWeekday:{[weekday]:2}}],moves:[],updatedAt:'a'};
 await s.service.checkIn('double','1234','device:test');await s.service.checkIn('double','1234','device:test');
 assert.equal(s.records.get('opsAttendance/double_'+day).units,2);assert.equal(s.records.get('opsAccounts/double').remaining,6);
 await s.seed('manual-double',8);await s.service.recordAttendance({studentId:'manual-double',day,status:'present',units:2,expectedUpdatedAt:''},'owner');
 await s.service.checkIn('manual-double','1234','device:test');assert.equal(s.records.get('opsAccounts/manual-double').remaining,6);
});
test('recognized illness defers both canonical and legacy pairs without creating makeup or charging',()=>{
 const s=setup(),{attendanceInput}=s.load('model'),{projectLessonLedger}=s.load('lesson-ledger');
 assert.throws(()=>attendanceInput({day:'2026-12-01',status:'excused_sick',units:1}));
 assert.equal(attendanceInput({day:'2027-01-01',status:'excused_sick',units:0}).status,'excused_sick');
 const account={id:'p',active:true,planUnits:8,remaining:4,schedule:{rules:[{start:'2026-12-01',weekdays:[6],unitsByWeekday:{6:2}}],moves:[]}};
 const seed={version:2,from:'2026-12-01',passes:[{id:'a',invoiceId:'',start:'2026-12-01',units:8,amount:160000,openingUsed:4,openingOrdinal:4}],archived:[],adjustments:[]};
 const row=(day,status,units)=>({id:'p_'+day,studentId:'p',day,status,units});
 const records=[row('2026-12-05','excused_sick',0),row('2026-12-12','present',2)];const before=structuredClone(records);
 const p=projectLessonLedger(account,seed,records,[],'2026-12-12');
 assert.equal(p.labels['p_2026-12-05'],undefined);assert.equal(p.labels['p_2026-12-12'],'5·6');assert.equal(p.currentRemaining,2);assert.equal(p.currentMakeups,0);assert.deepEqual(records,before);
 const legacy=s.load('attendance-forecast').attendanceForecastSequence([account],[records[0]],[],{positions:{p:4},cycleStarts:[]},['2026-12-05','2026-12-12'],'2026-12-01');assert.equal(legacy.forecast.get('p_2026-12-12'),'5·6');
 const options=s.load('makeup-options').makeupSourceOptions({accounts:[account],attendance:records},'p','2026-12-13',{'p_2026-12-05':'5·6'});assert.equal(options.length,0);
});
test('illness date ranges preserve existing attendance and keep zero deductions',()=>{
 const {rangeAttendance}=setup().load('attendance-range');const input={start:'2026-12-01',end:'2026-12-03',status:'excused_sick',rangeId:'illness',revisions:{}};
 const rows=rangeAttendance(input,{id:'p',name:'test'},[],new Set(),'a');assert.equal(rows.length,3);assert.ok(rows.every(r=>r.status==='excused_sick'&&r.units===0));
 assert.throws(()=>rangeAttendance(input,{id:'p',name:'test'},[{id:'p_2026-12-02',day:'2026-12-02',status:'present',units:2}],new Set(),'a'),/개별/);
});

test('owner closures are atomic, skip lessons for every course and reopen without changing records',async()=>{
 const s=setup(), {academyClosed,calendarPath,withCalendar}=s.load('academy-calendar');
 const {attendanceForecast}=s.load('attendance-forecast'), {dailyExpectedLessons}=s.load('daily-roster');
 const now=s.load('model').seoulDay(), offset=n=>new Date(Date.parse(now)+86400000*n).toISOString().slice(0,10);
 const day=offset(7), next=offset(14), weekday=new Date(day).getUTCDay();
 const schedule={rules:[{start:now,weekdays:[weekday]}],moves:[],updatedAt:'a'};
 const a={id:'one',planUnits:8,remaining:4,active:true,schedule};
 const b={...a,id:'two',schedule:{...schedule,rules:[{start:now,weekdays:[weekday],unitsByWeekday:{[weekday]:2}}]}};
 const courses=[a,b],students=courses.map(({id})=>({id}));
 for(const account of courses)s.records.set('opsAccounts/'+account.id,structuredClone(account));
 s.records.set('opsPayments/p',{amount:160000,studentId:'one'});
 s.records.set('opsAttendance/one_'+now,{studentId:'one',day:now,status:'present',units:1});
 const original=structuredClone(s.records);
 const input={day,closed:true,expectedUpdatedAt:''};
 const set=values=>s.service.setAcademyClosure(values,'owner');
 await assert.rejects(set({...input,day:'2027-02-30'}),/날짜/);
 await assert.rejects(set({...input,day:offset(-1)}),/지난 날짜/);
 await assert.rejects(set({...input,closed:'false'}),/휴원/);
 const {academyCalendar:calendar}=await set(input);
 assert.equal(academyClosed(day,s.records.get(calendarPath)),true);
 const view=cal=>courses.map(c=>withCalendar(c,cal));
 const forecast=cal=>attendanceForecast(view(cal),[],[],{positions:{one:4,two:4},cycleStarts:[]},[day,next],day);
 assert.deepEqual(dailyExpectedLessons({accounts:view(calendar),students,attendance:[]},day),[]);
 assert.deepEqual([...forecast(calendar)],[['one_'+next,'5'],['two_'+next,'5·6']]);
 await assert.rejects(set({...input,closed:false}),/변경됐습니다/);
 await assert.rejects(s.service.saveSchedule({action:'moveLesson',studentId:'one',from:next,to:day,expectedUpdatedAt:'a'},'owner'),/휴원/);
 const {academyCalendar:reopened}=await set({...input,closed:false,expectedUpdatedAt:calendar.updatedAt});
 assert.equal(academyClosed(day,reopened),false);
 assert.equal(forecast(reopened).get('two_'+next),'7·8');
 for(const [key,value] of original)assert.deepEqual(s.records.get(key),value);
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsAudit/')).length,2);
});

test('closure protects reservations, manual attendance and concurrent nightly writes',async()=>{
 const s=setup();await s.seed('a',8);
 const day=s.load('model').seoulDay(),key='opsAttendance/a_'+day;
 const input={day,closed:true,expectedUpdatedAt:''};
 for(const row of [{status:'present',units:1},{status:'makeup_reserved',units:0},{status:'paused',units:0,additionalMakeups:[{status:'makeup_reserved'}]}]){
  s.records.set(key,{...row,day,studentId:'a'});
  await assert.rejects(s.service.setAcademyClosure(input,'owner'),/출결·보강/);
  assert.deepEqual(s.records.get(key),{...row,day,studentId:'a'});
 }
 s.records.delete(key);
 await s.service.setAcademyClosure(input,'owner');
 await assert.rejects(s.service.checkIn('a','1234','device:test'),/휴원일/);
 const attendance={studentId:'a',day,status:'present',units:1,expectedUpdatedAt:''};
 await assert.rejects(s.service.recordAttendance(attendance,'owner'),/휴원일/);
 assert.deepEqual((await s.service.recordAttendance({...attendance,status:'late_cancel'},'night','scheduled-close')).attendance,[]);
 assert.equal(s.records.has(key),false);
 assert.equal(s.records.get('opsAccounts/a').remaining,8);
});

test('built-in holiday exceptions can be reopened and closed again independently',()=>{
 const {changeCalendar,academyClosed}=setup().load('academy-calendar');
 const opened=changeCalendar(undefined,'2026-12-25',false,'','2026-12-21');
 assert.equal(academyClosed('2026-12-25',opened),false);
 assert.equal(academyClosed('2027-01-01',opened),true);
 const reset=changeCalendar(opened,'2026-12-25',true,opened.updatedAt,'2026-12-21');
 assert.deepEqual(reset.overrides,{});
 assert.equal(academyClosed('2026-12-25',reset),true);
});

function pairedFixture() {
  const {records:r,service,load}=setup();
  const studentId='course-a',date=d=>'2025-'+d, day=date('03-10'),makeupDay=date('04-12');
  const preview={action:'previewAttendancePair',studentId,day,makeupDay,expectedUpdatedAt:'v1',firstDay:date('03-03')};
  const run=input=>service.correctAttendancePair(input,'owner');
  r.set('opsAccounts/course-a',{id:studentId,name:'Test',active:true,remaining:3,planUnits:4,planAmount:120000,currentPassId:'c',currentPassStart:date('05-05'),openInvoiceId:'c',updatedAt:'v1'});
  for(const [id,d,paid] of [['a','04-14',0],['b','03-31',120000],['c','05-05',0]]){
    r.set('opsInvoices/'+id,{id,studentId,lessonDate:date(d),cycleStart:date(d),paid,amount:120000,status:paid?'paid':'open',units:4,passId:id,allocationState:'allocated',allocatedUnits:4,creditUnits:0});
  }
  r.set('opsPayments/received',{studentId,invoiceId:'b',amount:120000,method:'지역화폐',paymentDate:date('04-07')});
  for(const d of ['03-03','03-10','03-17','03-24','03-31','04-07','04-14','04-21','04-28','05-05']){
    const id=studentId+'_'+date(d);
    r.set('opsAttendance/'+id,{studentId,id,day:date(d),status:'present',units:1,arrivalAt:'old',note:'original',updatedAt:'v1'});
  }
  return {r,run,load,service,preview,confirm:token=>({...preview,action:'correctAttendancePair',token})};
}
test('paired correction keeps one charge across months, aligns existing passes and records an old receipt only once',async()=>{
  const {r,run,load,service,preview,confirm}=pairedFixture(),before=structuredClone(r);
  const result=await run(preview);
  assert.deepEqual(r,before);
  assert.deepEqual(result.preview.links.map(x=>x.to),['2025-03-03','2025-03-31','2025-04-28']);
  await run(confirm(result.token));
  const account=r.get('opsAccounts/course-a'),rows=[...r].filter(([p])=>p.startsWith('opsAttendance/')).map(([,r])=>r);
  assert.equal(account.remaining,2);
  assert.equal(account.currentPassStart,'2025-04-28');
  assert.equal(rows.reduce((n,r)=>n+r.units,0),10);
  const src=rows.find(r=>r.day===preview.day),dest=rows.find(r=>r.day===preview.makeupDay);
  assert.deepEqual([src.status,src.units,src.arrivalAt,src.note,dest.status,dest.relatedDay,dest.units,dest.passId],['absent',1,undefined,'original','makeup',src.day,0,'a']);
  const seq=load('attendance-sequence').attendanceSequence([account],rows,[]);
  assert.equal(seq.labels.get(dest.id),'2');
  assert.equal(seq.labels.get('course-a_2025-05-05'),'2');
  for(const key of ['opsPayments/received','opsInvoices/b'])assert.deepEqual(r.get(key),before.get(key));
  assert.equal([...r.keys()].filter(p=>p.startsWith('opsInvoices/')).length,3);
  await assert.rejects(run(confirm(result.token)));
  const payment={invoiceId:'a',requestId:'one',expectedInvoiceUpdatedAt:r.get('opsInvoices/a').updatedAt,method:'카드',paymentDate:'2025-03-06',amount:120000};
  await service.payment(payment,'owner');await service.payment(payment,'owner');
  assert.equal(r.get('opsAccounts/course-a').remaining,2);
  assert.equal(r.get('opsInvoices/c').paid,0);
  assert.equal([...r.keys()].filter(p=>p.startsWith('opsPayments/')).length,2);
  assert.ok(![...r.keys()].some(p=>p.startsWith('opsNotices/')));
});
test('paired correction without optional alignment preserves balance and contracts',async()=>{
  const {r,run,preview,confirm}=pairedFixture(),before=structuredClone(r);
  preview.firstDay='';
  const {token}=await run(preview);
  await run(confirm(token));
  for(const [p,v] of before)if(!p.startsWith('opsAttendance/'))assert.deepEqual(r.get(p),v);
});
test('paired correction rejects changed receipts, occupied days, stale reviews, reservations and closures atomically',async()=>{
  const {r,run,preview,confirm}=pairedFixture(),{token}=await run(preview);
  const reject=async (p,v)=>{
    const old=r.get(p);r.set(p,v);const before=structuredClone(r);
    await assert.rejects(run(confirm(token)));assert.deepEqual(r,before);
    if(old)r.set(p,old);else r.delete(p);
  };
  await reject('opsPayments/new',{studentId:preview.studentId,invoiceId:'a',amount:100});
  await reject('opsAccounts/course-a',{...r.get('opsAccounts/course-a'),remaining:4});
  await reject('opsAttendance/occupied',{studentId:preview.studentId,day:preview.makeupDay,status:'present',units:1});
  await reject('opsAttendance/booking',{studentId:preview.studentId,day:'2025-04-16',additionalMakeups:[{status:'makeup_reserved',relatedDay:preview.day}]});
  await reject('opsAcademyCalendar/days',{overrides:{[preview.makeupDay]:true}});
  await assert.rejects(run({...preview,makeupDay:'2099-01-01'}));
});
test('paired correction keeps the canonical balance and links a completed makeup to its original slot',async()=>{
  const {r,run,preview,confirm}=pairedFixture();
  preview.firstDay='';
  const start='2025-03-03';
  for(const [key,row] of r)if(key.startsWith('opsAttendance/')&&row.day>preview.day)r.delete(key);
  for(const id of ['b','c'])r.delete('opsInvoices/'+id);
  r.delete('opsPayments/received');
  Object.assign(r.get('opsInvoices/a'),{cycleStart:start,lessonDate:start});
  Object.assign(r.get('opsAccounts/course-a'),{ledgerVersion:2,currentPassId:'a',currentPassStart:start,remaining:2,openInvoiceId:'a'});
  const key='opsCourseLedgers/course-a';
  r.set(key,{version:2,seed:{version:2,from:start,history:[],passes:[{id:'a',invoiceId:'a',start,amount:120000,units:4}],archived:[],adjustments:[]}});
  const {token}=await run(preview);
  await run(confirm(token));
  const projection=r.get(key).projection;
  assert.equal(projection.currentRemaining,2);
  assert.equal(projection.labels['course-a_'+preview.makeupDay],'2');
  assert.equal(projection.currentMakeups,0);
});

function trialExample(t) {
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-24T08:00:00Z')});
  const s=setup();
  const input={action:'saveTrialLesson',operation:'create',id:'trial1',name:'체험 학생',group:'드럼',day:'2026-12-24',time:'16:00'};
  const act=async(patch={})=>(await s.service.saveTrialLesson({...input,...patch},'owner')).trialLesson;
  return {...s,input,act};
}
test('trial reservations require no enrollment and no receipt or deductions, even after attendance and undo',async t=>{
  const s=trialExample(t);
  const row=await s.act({units:9,status:'attended'});
  assert.equal(row.status,'booked');assert.equal(row.phone,'');assert.equal(row.units,undefined);
  await assert.rejects(s.act(),/바뀌/);
  const saved=await s.act({operation:'attend',expectedUpdatedAt:row.updatedAt});
  assert.equal(saved.status,'attended');
  await assert.rejects(s.act({operation:'miss',expectedUpdatedAt:row.updatedAt}),/바뀌/);
  const undone=await s.act({operation:'reopen',expectedUpdatedAt:saved.updatedAt});
  assert.equal(undone.status,'booked');
  const missed=await s.act({operation:'miss',expectedUpdatedAt:undone.updatedAt});
  assert.equal(missed.status,'missed');
  assert.ok([...s.records.keys()].every(p=>p.startsWith('opsAudit/')||p==='opsTrialLessons/trial1'));
});
test('trial dates, calendar closures, cancellation, duplicate prevention and rescheduling are transactional',async t=>{
  const s=trialExample(t),day='2026-12-26';
  for(const patch of [{day:'2026-12-23'},{day:'2026-12-25'},{phone:'abc'},{name:' '},{group:'unknown'},{time:'09:45'}])
    await assert.rejects(s.act(patch));
  const one=await s.act({phone:'010-0000-0100'});
  await assert.rejects(s.act({id:'other',name:'체험학생'}),/동명이인/);
  await s.act({id:'other',phone:'01000000200'});
  const moved=await s.act({operation:'edit',expectedUpdatedAt:one.updatedAt,day});
  const close=()=>s.service.setAcademyClosure({day,closed:true,expectedUpdatedAt:''},'owner');
  await assert.rejects(s.act({operation:'attend',expectedUpdatedAt:moved.updatedAt}),/미래/);
  await assert.rejects(close(),/시범/);
  const cancelled=await s.act({operation:'cancel',expectedUpdatedAt:moved.updatedAt});
  await close();
  await assert.rejects(s.act({operation:'reopen',expectedUpdatedAt:cancelled.updatedAt}),/휴원/);
  await assert.rejects(s.act({id:'new',day}),/휴원/);
  assert.equal(s.records.get('opsTrialLessons/trial1').status,'cancelled');
});
