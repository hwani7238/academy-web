import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
function setup() {
  const records = new Map();
  const reads = [], writes = [];
  const snapshot = (key, fields) => ({ id: key.split('/').at(-1), exists: records.has(key), data: () => {
    const data = records.get(key);
    return !data ? undefined : fields ? Object.fromEntries(fields.filter(field => field in data).map(field => [field, data[field]])) : structuredClone(data);
  } });
  const db = {
    doc: key => ({ key, get: async () => snapshot(key) }),
    getAll: async (...args) => { const options = args.pop(); return args.map(ref => snapshot(ref.key, options.fieldMask)); },
    collection: name => ({ where: (field, operator, value) => ({ select: (...fields) => ({ get: async () => {
      reads.push({ name, field, operator, value });
      return { docs: [...records].filter(([key, data]) => key.startsWith(name + '/') && data[field] === value).map(([key]) => snapshot(key, fields)) };
    } }) }) }),
  };
  const modules = new Map();
  function load(file) {
    if (modules.has(file)) return modules.get(file);
    const exports = {}; modules.set(file, exports);
    const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    new Function('require', 'exports', code)(id => id === 'next/server' ? {after:()=>{}} : id === '@/lib/operations/integrity-service' ? {scanBillingIntegrity:async()=>({})} : id === '@/lib/operations/service' ? {teacherCheckIn:async(input,actor)=>{writes.push({input,actor});return {duplicate:false};},correctTeacherAttendanceTime:async(input,actor)=>{writes.push({input,actor});}} : id === '@/lib/firebase-admin' ? { adminDb: db, adminAuth: { verifyIdToken: async (token, revoked) => { assert.equal(revoked, true); if (token === 'invalid') throw Error('invalid'); return { uid: token }; } } } : id.startsWith('@/') ? load(path.join('src', id.slice(2) + '.ts')) : id.startsWith('./') ? load(path.join(path.dirname(file), id + '.ts')) : require(id), exports);
    return exports;
  }
  const policy = load('src/lib/teacher-attendance.ts');
  const route = load('src/app/api/teacher/attendance/route.ts');
  const day = policy.koreaDay();
  const call = (actor, query = '') => route.GET(new Request('https://wheemusic.com/api/teacher/attendance' + query, { headers: actor ? { Authorization: `Bearer ${actor}` } : {} }));
  records.set('users/piano', { role: 'teacher', status: 'approved', subjects: ['피아노'] });
  return { records, reads, writes, call, route, policy, day };
}
test('only approved piano and drum staff and administrators can read; no attendance reads on rejection', async () => {
  const s = setup();
  for (const [id, profile] of Object.entries({ pending: { role: 'teacher', status: 'pending', subject: '피아노' }, rejected: { role: 'teacher', status: 'rejected', subject: '피아노' }, revoked: { role: 'teacher', status: 'disabled', subjects: ['피아노'] }, guitar: { role: 'teacher', subjects: ['기타'] }, staleSubject: { role: 'teacher', subjects: ['기타'], subject: '피아노' }, student: { role: 'student', subject: '피아노' } })) s.records.set('users/' + id, profile);
  for (const actor of [undefined, 'invalid', 'missing', 'pending', 'rejected', 'revoked', 'guitar', 'staleSubject', 'student']) assert.ok([401, 403].includes((await s.call(actor)).status));
  assert.equal(s.reads.length, 0);
  for (const profile of [{ role: 'admin' }, { role: 'wonjang' }, { role: 'siljang' }, { role: 'teacher', subject: '피아노' }, {role:'teacher',status:'approved',subjects:['드럼']}, { role: 'teacher', status: 'approved', subjects: ['드럼', '피아노'] }]) {
    s.records.set('users/allowed', profile); assert.equal((await s.call('allowed')).status, 200);
  }
  s.records.set('users/piano', { role: 'teacher', status: 'rejected', subjects: ['피아노'] });
  assert.equal((await s.call('piano')).status, 403);
});
test('today-only read returns all piano groups with an explicit privacy allowlist', async () => {
  const s = setup(), arrival = new Date(s.day + 'T15:20:00+09:00').toISOString();
  for (const [id, subject] of [['one', '어린이 피아노 (1관)'], ['two', '어린이 피아노 (2관)'], ['adult', '성인 피아노'], ['drum', '드럼'], ['guitar','기타']]) {
    s.records.set('opsAccounts/' + id, { name: '학생 · ' + subject, sourceStudentId: 'owner-' + id, subject, remaining: -2, planAmount: 180000, phone: 'secret' });
    s.records.set('students/owner-' + id, { name: '학생 ' + id, instruments: ['피아노', '드럼'], teachers: { 피아노: 'another-teacher' }, phone: 'secret' });
    s.records.set('opsAttendance/' + id, { studentId: id, day: s.day, source: 'kiosk', status: 'present', at: arrival, units: 1, note: 'private', phone: 'secret' });
  }
  const response = await s.call('piano', '?subject=드럼&studentId=drum');
  assert.equal(response.status, 200); assert.match(response.headers.get('cache-control'), /no-store/);
  const result = await response.json(); assert.equal(result.day, s.day); assert.equal(result.arrivals.length, 4);
  assert.equal(result.arrivals.filter(row=>row.course==='어린이 피아노').length,3); assert.equal(result.arrivals.filter(row=>row.course==='드럼').length,1);
  assert.deepEqual(Object.keys(result.arrivals[0]).sort(), ['arrivalAt', 'course', 'id', 'name', 'source', 'status', 'studentId', 'updatedAt']);
  assert.ok(!JSON.stringify(result).includes('secret')); assert.ok(!JSON.stringify(result).includes('private'));
  assert.deepEqual(s.reads, [{ name: 'opsAttendance', field: 'day', operator: '==', value: s.day }, {name:'opsAccounts',field:'active',operator:'==',value:true}]);
});
test('daily arrivals match the manager kiosk criteria and preserve corrected Korea time', () => {
  const s = setup(), at = s.day + 'T09:00:00+09:00', arrivalAt = s.day + 'T10:30:00+09:00';
  const account = { subject: '피아노' }, owner = { name: '학생', operationsCourseGroups: { 피아노: '어린이 피아노 (2관)' } };
  const base = { day: s.day, source: 'kiosk', status: 'present', at, arrivalAt };
  for (const changed of [{ source: 'unknown' }, { day: '2000-01-01' }, ...['cancelled', 'late_cancel', 'absent', 'travel', 'sick', 'paused', 'makeup_reserved'].map(status => ({ status }))]) assert.equal(s.policy.teacherArrival('id', { ...base, ...changed }, account, owner, s.day), null);
  assert.equal(s.policy.teacherArrival('id', base, account, owner, s.day).arrivalAt, new Date(arrivalAt).toISOString());
  assert.equal(s.policy.teacherArrival('id', { ...base, status: 'makeup' }, account, owner, s.day).status, 'makeup');
  assert.equal(s.policy.teacherArrival('id', base, { subject: '기타' }, owner, s.day), null);
  assert.equal(s.policy.teacherArrival('id', base, undefined, owner, s.day), null);
  assert.equal(s.policy.teacherArrival('id', { ...base, arrivalAt: 'invalid' }, account, owner, s.day).arrivalAt, '');
  assert.equal(s.policy.koreaDay(new Date('2026-10-28T15:00:00Z')), '2026-10-29');
  assert.equal(typeof s.route.POST, 'function'); assert.equal(s.route.PATCH, undefined); assert.equal(s.route.DELETE, undefined);
});

test('teacher writes require a valid role and same origin, and only expose success',async()=>{
 const s=setup(),input={action:'checkIn',day:s.day,studentId:'piano-a',time:'09:00'};
 const call=(actor,origin,body=input)=>s.route.POST(new Request('https://manage.wheemusic.com/api/teacher/attendance',{method:'POST',headers:{'Content-Type':'application/json',...(actor?{Authorization:`Bearer ${actor}`}:{ }),...(origin?{Origin:origin}:{})},body:JSON.stringify(body)}));
 for(const actor of [undefined,'invalid','missing'])assert.ok([401,403].includes((await call(actor,'https://manage.wheemusic.com')).status));
 s.records.set('users/guitar',{role:'teacher',subjects:['기타']});assert.equal((await call('guitar','https://manage.wheemusic.com')).status,403);
 assert.equal((await call('piano','https://evil.example')).status,403);assert.equal((await call('piano',undefined)).status,403);assert.equal(s.writes.length,0);
 const r=await call('piano','https://manage.wheemusic.com');assert.equal(r.status,200);assert.deepEqual(await r.json(),{ok:true,duplicate:false});assert.equal(s.writes[0].actor,'teacher:piano');
 assert.equal((await call('piano','https://manage.wheemusic.com',{...input,action:'payment'})).status,400);assert.equal(s.writes.length,1);
 s.records.set('users/drum',{role:'teacher',status:'approved',subjects:['드럼']});assert.equal((await call('drum','https://manage.wheemusic.com')).status,200);assert.equal(s.writes[1].actor,'teacher:drum');
});
test('teacher arrivals are visible and roster hides private data',async()=>{
 const s=setup();
 for(const[id,subject,state]of[['piano','피아노','active'],['drum','드럼','active'],['paused','피아노','paused']]){
  s.records.set('opsAccounts/'+id,{active:true,subject,sourceStudentId:id,name:'학생',phone:'private-phone',remaining:8});
  s.records.set('students/'+id,{name:id,instruments:[subject],lifecycle:{status:state,until:'2999-01-01'}});
 }
 s.records.set('opsAttendance/arrival',{studentId:'piano',day:s.day,source:'teacher',status:'present',arrivalAt:s.day+'T09:10:00+09:00',updatedAt:'revision'});
 const result=await(await s.call('piano')).json();assert.equal(result.arrivals.length,1);assert.equal(result.arrivals[0].source,'teacher');assert.equal(result.arrivals[0].updatedAt,'revision');
 const roster=await(await s.call('piano','?roster=1')).json();assert.deepEqual(roster.students,[{id:'drum',name:'drum',course:'드럼',attended:false},{id:'piano',name:'piano',course:'어린이 피아노',attended:true}]);assert.ok(!JSON.stringify(roster).includes('private-phone'));
});

test('expected piano roster follows schedules and turns into an arrival, then back after cancellation',async()=>{
 const s=setup(),weekday=new Date(s.day+'T00:00:00Z').getUTCDay();
 for(const [id,subject]of[['scheduled','피아노'],['extra','피아노'],['guitar','기타']]){
  s.records.set('opsAccounts/'+id,{active:true,subject,sourceStudentId:'owner-'+id,schedule:{rules:[{start:'2026-01-01',weekdays:id==='extra'?[]:[weekday],times:{[weekday]:{start:'15:00',end:''}}}],moves:[]},phone:'private',remaining:7,planAmount:160000});
  s.records.set('students/owner-'+id,{name:id,instruments:[subject],phone:'secret'});
 }
 let result=await(await s.call('piano')).json();
 assert.deepEqual(result.waiting,[{studentId:'scheduled',name:'scheduled',course:'어린이 피아노',lessonTime:'15:00',status:'waiting'}]);
 assert.deepEqual(result.arrivals,[]);assert.doesNotMatch(JSON.stringify(result),/private|secret|160000|"schedule"|sourceStudentId/);
 const row={studentId:'scheduled',day:s.day,status:'present',source:'kiosk',at:s.day+'T15:05:00+09:00',updatedAt:'one'};
 s.records.set('opsAttendance/scheduled',row);
 s.records.set('opsAttendance/extra',{...row,studentId:'extra',source:'teacher'});
 result=await(await s.call('piano')).json();assert.equal(result.waiting.length,0);assert.equal(result.arrivals.length,2);
 assert.equal(result.arrivals.find(r=>r.studentId==='scheduled').arrivalAt,new Date(row.at).toISOString());
 s.records.get('opsAttendance/scheduled').status='cancelled';
 result=await(await s.call('piano')).json();assert.equal(result.waiting.length,1);assert.equal(result.waiting[0].status,'waiting');assert.equal(result.arrivals.length,1);
 s.records.get('opsAttendance/scheduled').status='sick';
 result=await(await s.call('piano')).json();assert.equal(result.waiting[0].status,'sick');
});

test('monthly manual attendance becomes an arrival without treating its save time as arrival time',async()=>{
 const s=setup(),weekday=new Date(s.day+'T00:00:00Z').getUTCDay();
 s.records.set('opsAccounts/manual',{active:true,subject:'피아노',schedule:{rules:[{start:'2026-01-01',weekdays:[weekday]}],moves:[]}});
 s.records.set('students/manual',{name:'수동출석',instruments:['피아노']});
 let result=await(await s.call('piano')).json();assert.equal(result.waiting.length,1);
 const row={studentId:'manual',day:s.day,source:'manual',status:'present',at:s.day+'T15:00:00+09:00',updatedAt:'saved',units:1,note:'private'};
 s.records.set('opsAttendance/manual',row);
 result=await(await s.call('piano')).json();assert.equal(result.waiting.length,0);assert.equal(result.arrivals.length,1);
 assert.equal(result.arrivals[0].source,'manual');assert.equal(result.arrivals[0].arrivalAt,'');assert.doesNotMatch(JSON.stringify(result),/private|units/);
 assert.equal((await(await s.call('piano','?roster=1')).json()).students[0].attended,true);
 row.arrivalAt=s.day+'T13:15:00+09:00';row.status='makeup';
 result=await(await s.call('piano')).json();assert.equal(result.arrivals[0].arrivalAt,new Date(row.arrivalAt).toISOString());assert.equal(result.arrivals[0].status,'makeup');
 row.status='cancelled';
 result=await(await s.call('piano')).json();assert.equal(result.arrivals.length,0);assert.equal(result.waiting.length,1);
});

test('staff can read one selected past day and future schedules without enabling historical writes',async()=>{
 const s=setup(),past='2026-11-01',future='2999-01-01';
 s.records.set('opsAccounts/p',{active:true,subject:'피아노',schedule:{rules:[{start:'2026-01-01',weekdays:[0,1,2,3,4,5,6]}],moves:[]}});
 s.records.set('students/p',{name:'날짜 조회',instruments:['피아노']});
 for(const day of [past,s.day,future])s.records.set('opsAttendance/p_'+day,{studentId:'p',day,source:'manual',status:'present',at:day+'T10:00:00+09:00'});
 let result=await(await s.call('piano','?day='+past)).json();assert.equal(result.day,past);assert.equal(result.arrivals.length,1);assert.equal(result.arrivals[0].id,'p_'+past);
 assert.ok(s.reads.filter(r=>r.name==='opsAttendance').every(r=>r.field==='day'&&r.value===past));
 const before=structuredClone(s.records);
 result=await(await s.call('piano','?day='+future)).json();assert.equal(result.day,future);assert.equal(result.arrivals.length,0);assert.equal(result.waiting.length,1);
 assert.deepEqual(s.records,before);assert.equal(s.writes.length,0);
 // The separate editor roster always targets today.
 result=await(await s.call('piano','?roster=1&day='+past)).json();assert.equal(result.day,s.day);
});
test('invalid or normalized dates are rejected before any attendance read',async()=>{
 const s=setup();for(const day of ['','2026-02-30','2026-13-01','2026-1-01','not-a-date','2026-11-18T00:00:00Z'])assert.equal((await s.call('piano','?day='+encodeURIComponent(day))).status,400);
 assert.equal(s.reads.length,0);
});

test('drum staff see scheduled, manual and makeup drum arrivals alongside piano, scoped by enrollment',async()=>{
 const s=setup(),weekday=new Date(s.day+'T00:00:00Z').getUTCDay();
 s.records.set('users/drum',{role:'teacher',status:'approved',subjects:['드럼']});
 for(const [id,subject]of[['piano','피아노'],['drum','드럼'],['guitar','기타']]){
  s.records.set('opsAccounts/'+id,{active:true,subject,sourceStudentId:'same-owner',schedule:{rules:[{start:'2026-01-01',weekdays:[weekday]}],moves:[]}});
 }
 s.records.set('students/same-owner',{name:'두 과목 학생',instruments:['피아노','드럼','기타'],phone:'secret'});
 let result=await(await s.call('drum')).json();assert.deepEqual(result.waiting.map(r=>r.course).sort(),['드럼','어린이 피아노'].sort());
 s.records.set('opsAttendance/drum',{studentId:'drum',day:s.day,source:'manual',status:'makeup',arrivalAt:s.day+'T12:00:00+09:00'});
 result=await(await s.call('drum')).json();assert.equal(result.arrivals[0].course,'드럼');assert.equal(result.arrivals[0].status,'makeup');assert.equal(result.waiting.length,1);assert.equal(result.waiting[0].studentId,'piano');
 const roster=await(await s.call('drum','?roster=1')).json();assert.equal(roster.students.length,2);assert.equal(roster.students.find(r=>r.id==='drum').attended,true);assert.equal(roster.students.find(r=>r.id==='piano').attended,false);assert.doesNotMatch(JSON.stringify(result),/secret|phone/);
 s.records.get('users/drum').status='pending';const before=s.reads.length;assert.equal((await s.call('drum')).status,403);assert.equal(s.reads.length,before);
});

test('extra reservations stay waiting on teacher screen and count only after explicit completion',async()=>{
 const s=setup(),id='extra';s.records.set('opsAccounts/'+id,{name:'학생',subject:'피아노',active:true});s.records.set('students/'+id,{name:'학생',instruments:['피아노']});
 const row={studentId:id,day:s.day,status:'cancelled',source:'manual',additionalMakeups:[{id:'booking',status:'makeup_reserved',units:0}]};s.records.set('opsAttendance/'+id,row);
 let data=await (await s.call('piano')).json();assert.equal(data.arrivals.length,0);assert.equal(data.waiting.length,1);
 row.additionalMakeups[0].status='makeup';data=await (await s.call('piano')).json();assert.equal(data.arrivals.length,1);assert.equal(data.arrivals[0].status,'makeup');assert.equal(data.waiting.length,0);assert.ok(!JSON.stringify(data).includes('additionalMakeups'));
});
