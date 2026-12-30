import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import ts from 'typescript';
const require = createRequire(import.meta.url);
const root = path.resolve('src/lib/operations');
test('reserved 20-lesson pass previews from its dated start without changing ledger, balance or payments',()=>{
 const s=setup(),{attendanceForecastSequence:forecast}=s.load('attendance-forecast');
 const a={id:'p',active:true,planUnits:16,planAmount:200000,remaining:0,
  passHistory:[{start:'2026-10-01',units:16}],schedule:{rules:[{start:'2026-11-02',weekdays:[1,2,3,4,5]}],moves:[]},
  nextPass:{units:20,amount:220000,mode:'date',start:'2026-11-03',reservedOn:'2026-11-03',invoiceId:'next',note:''}};
 const records=[{studentId:'p',day:'2026-11-02',status:'late_cancel',units:1}];
 const context={positions:{p:15},cycleStarts:[],references:[{studentId:'p',day:'2026-11-03',value:'2',color:'#000000'}]};
 const dates=Array.from({length:30},(_,i)=>`2026-11-${String(i+1).padStart(2,'0')}`);
 const before=structuredClone({a,records,context});
 const result=forecast([a],records,[],context,dates,'2026-11-03');
 assert.equal(result.sequence.labels.get('p_2026-11-02'),'16');
 assert.equal(result.forecast.get('p_2026-11-03'),'1');
 assert.equal(result.forecast.get('p_2026-11-24'),'16');
 assert.equal(result.forecast.get('p_2026-11-25'),'17');
 assert.equal(result.forecast.get('p_2026-11-30'),'20');
 assert.deepEqual({a,records,context},before);
 const december=forecast([a],records,[],context,['2026-12-01','2026-12-02'],'2026-11-03');
 assert.equal(december.forecast.get('p_2026-12-01'),'1');
 assert.equal(december.forecast.get('p_2026-12-02'),'2');
 assert.equal(december.forecast.has('p_2026-11-03'),false);
 const cancelled=forecast([{...a,nextPass:null}],records,[],context,dates,'2026-11-03');
 assert.equal(cancelled.forecast.get('p_2026-11-03'),'2');
 const invoice={id:'next',studentId:'p',units:20,amount:220000,paid:0,status:'open',reservedPass:true,lessonDate:'2026-11-03',passId:'next',createdAt:'2026-11-03T00:00:00Z'};
 const billing=s.load('upcoming-billing').billingProjection({day:'2026-11-03',accounts:[a],students:[{id:'p'}],attendance:records,invoices:[invoice],sequenceContext:context},'2026-11-03');
 assert.equal(billing.invoiceDates.next,'2026-11-03');assert.equal(billing.upcoming.length,0);assert.equal(invoice.paid,0);
});
test('reserved forecast waits through leave, pause, makeup and moved lessons before starting the new pass',()=>{
 const {attendanceForecastSequence:forecast}=setup().load('attendance-forecast');
 const a={id:'p',active:true,planUnits:16,remaining:0,schedule:{rules:[{start:'2026-11-02',weekdays:[1,2,3,4,5]}],moves:[{from:'2026-11-06',to:'2026-11-07'}]},
  nextPass:{units:20,amount:220000,mode:'date',start:'2026-11-03',reservedOn:'2026-11-03'}};
 const records=[{studentId:'p',day:'2026-11-03',status:'travel',units:0},{studentId:'p',day:'2026-11-04',status:'paused',units:0},
 {studentId:'p',day:'2026-11-05',status:'makeup_reserved',units:0,relatedDay:'2026-11-03'},{studentId:'p',day:'2026-11-10',status:'travel',units:0}];
 const dates=Array.from({length:12},(_,i)=>`2026-11-${String(i+1).padStart(2,'0')}`);
 const result=forecast([a],records,[],{positions:{p:15},cycleStarts:[]},dates,'2026-11-03');
 assert.equal(result.forecast.has('p_2026-11-06'),false);
 assert.equal(result.forecast.get('p_2026-11-07'),'1');
 assert.equal(result.forecast.get('p_2026-11-09'),'2');
 assert.equal(result.sequence.labels.get('p_2026-11-10'),'3');
 assert.equal(result.forecast.get('p_2026-11-11'),'4');
 assert.equal(result.sequence.labels.get('p_2026-11-05'),'16');
 assert.equal(result.sequence.labels.has('p_2026-11-04'),false);
});
test('depletion reservations preview after the remaining regular lessons and stay scoped to the course',()=>{
 const {attendanceForecast:forecast}=setup().load('attendance-forecast');
 const a={id:'p',active:true,planUnits:16,remaining:2,schedule:{rules:[{start:'2026-11-02',weekdays:[1,2,3,4,5]}],moves:[]},
  nextPass:{units:20,amount:220000,mode:'depleted',start:'',reservedOn:'2026-11-03'}};
 const other={...a,id:'d',nextPass:null};
 const dates=['2026-11-03','2026-11-04','2026-11-05','2026-11-06'];
 const result=forecast([a,other],[],[],{positions:{p:14,d:14},cycleStarts:[]},dates,'2026-11-03');
 assert.equal(result.get('p_2026-11-03'),'15');assert.equal(result.get('p_2026-11-04'),'16');
 assert.equal(result.get('p_2026-11-05'),'1');assert.equal(result.get('p_2026-11-06'),'2');
 assert.equal(result.get('d_2026-11-04'),'16');assert.equal(a.remaining,2);
 const same=forecast([{...a,nextPass:{...a.nextPass,units:16,mode:'date',start:'2026-11-03'}}],[],[],{positions:{p:14},cycleStarts:[],references:[{studentId:'p',day:'2026-11-03',value:'15',color:'#000000'}]},dates,'2026-11-03');
 assert.equal(same.get('p_2026-11-03'),'1');
});
test('future leave ranges are atomic, idempotent, course-scoped and do not charge or send notices',async()=>{
 const s=setup();await s.seed('piano',8);await s.seed('drums',4);
 const input={studentId:'piano',start:'2998-12-30',end:'2999-01-02',status:'travel',rangeId:'trip-1',note:'가족 여행',revisions:{}};
 const before=structuredClone(s.records.get('opsAccounts/piano'));
 const result=await s.service.recordAttendanceRange(input,'owner');assert.equal(result.attendance.length,4);
 for(const r of result.attendance){assert.equal(r.status,'travel');assert.equal(r.units,0);assert.equal(r.range.id,'trip-1');}
 await s.service.recordAttendanceRange(input,'owner');
 assert.equal([...s.records.values()].filter(r=>r.action==='attendance-range').length,1);
 assert.deepEqual(s.records.get('opsAccounts/piano'),before);assert.equal(s.records.get('opsAccounts/drums').remaining,4);
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsNotices/')||k.startsWith('opsInvoices/')).length,0);
 const day='2999-01-01',old=s.records.get(`opsAttendance/piano_${day}`);
 await s.service.recordAttendance({studentId:'piano',day,status:'sick',units:0,expectedUpdatedAt:old.updatedAt},'owner');
 assert.equal(s.records.get(`opsAttendance/piano_${day}`).range,undefined);
 await s.service.recordAttendanceRange({...input,status:'cancelled'},'owner');
 assert.equal(s.records.get(`opsAttendance/piano_${day}`).status,'sick');
 assert.equal(s.records.get('opsAttendance/piano_2998-12-30').status,'cancelled');
 await s.service.recordAttendanceRange({...input,status:'cancelled'},'owner');
 assert.equal([...s.records.values()].filter(r=>r.action==='attendance-range').length,2);
});
test('range conflicts reject every write and preserve charged and imported records',async()=>{
 const s=setup();await s.seed('student-a',8);
 const input={studentId:'student-a',start:'2026-09-01',end:'2026-09-03',status:'absent',rangeId:'absence-1',revisions:{}};
 await s.service.recordAttendance({studentId:'student-a',day:'2026-09-02',status:'present',units:1},'owner');
 await assert.rejects(s.service.recordAttendanceRange(input,'owner'),/출석/);
 assert.equal(s.records.has('opsAttendance/student-a_2026-09-01'),false);assert.equal(s.records.get('opsAccounts/student-a').remaining,7);
 const r=s.records.get('opsAttendance/student-a_2026-09-02');
 await s.service.recordAttendance({studentId:'student-a',day:r.day,status:'cancelled',units:0,expectedUpdatedAt:r.updatedAt},'owner');
 await assert.rejects(s.service.recordAttendanceRange(input,'owner'),/변경/);
 const revision=s.records.get('opsAttendance/student-a_2026-09-02').updatedAt;
 s.records.get('opsAccounts/student-a').importId='import-a';
 s.records.set('opsImports/import-a',{matchedStudentId:'student-a',asOf:'2026-09-03',history:[{cells:[{day:'2026-09-03',value:'3'}]}]});
 await assert.rejects(s.service.recordAttendanceRange({...input,revisions:{'2026-09-02':revision}},'owner'),/이전 장부/);
 assert.equal(s.records.has('opsAttendance/student-a_2026-09-01'),false);
 for(const patch of [{start:'invalid'},{end:'2026-08-31'},{end:'2027-09-01'},{status:'present'},{rangeId:''}])await assert.rejects(s.service.recordAttendanceRange({...input,...patch},'owner'));
});
test('cancelled leave and mistaken attendance allow checking in again without duplicate notices',async()=>{
 const s=setup();await s.seed('student-a',8);const day=s.load('model').seoulDay();
 await s.service.recordAttendance({studentId:'student-a',day,status:'travel',units:0},'owner');
 let old=s.records.get(`opsAttendance/student-a_${day}`);
 await s.service.recordAttendance({studentId:'student-a',day,status:'cancelled',units:0,expectedUpdatedAt:old.updatedAt},'owner');
 await s.service.checkIn('student-a','1234','device');
 assert.equal(s.records.get('opsAccounts/student-a').remaining,7);
 old=s.records.get(`opsAttendance/student-a_${day}`);
 await s.service.recordAttendance({studentId:'student-a',day,status:'cancelled',units:0,expectedUpdatedAt:old.updatedAt},'owner');
 await s.service.checkIn('student-a','1234','device');
 assert.equal(s.records.get('opsAccounts/student-a').remaining,7);
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsNotices/attendance_')).length,1);
});
test('lesson sequence follows imported counts, rolls per course and recalculates corrections chronologically',()=>{
 const {attendanceSequence: sequence}=setup().load('attendance-sequence');
 const accounts=[{id:'piano',planUnits:8},{id:'drums',planUnits:4}];
 const legacy=[{studentId:'piano',day:'2026-09-18',value:'5',color:''},{studentId:'piano',day:'2026-09-19',value:'6',color:'FFCCCCCC'}];
 const row=(studentId,day,units=1,status='present')=>({studentId,day,units,status});
 const records=[row('piano','2026-09-30'),row('piano','2026-09-20'),row('piano','2026-09-22',0,'absent'),row('piano','2026-09-23',2,'makeup'),row('drums','2026-09-20')];
 const result=sequence(accounts,records,legacy);
 assert.equal(result.labels.get('piano_2026-09-20'),'7');
 assert.equal(result.labels.has('piano_2026-09-23'),false);
 assert.equal(result.labels.get('piano_2026-09-30'),'1');
 assert.equal(result.labels.get('piano_2026-09-22'),'8');
 assert.equal(result.labels.get('drums_2026-09-20'),'1');
 const cancelled=records.map(r=>r.day==='2026-09-20'&&r.studentId==='piano'?{...r,units:0,status:'cancelled'}:r);
 assert.equal(sequence(accounts,cancelled,legacy).labels.get('piano_2026-09-30'),'8');
 // A backdated lesson updates later numbers; input array order does not matter.
 assert.equal(sequence(accounts,[...records,row('piano','2026-09-21')],legacy).labels.get('piano_2026-09-30'),'2');
 // Makeup never advances the regular sequence; illness and late cancellation reserve a slot.
 const extra=[row('drums','2026-09-21',0,'makeup'),row('drums','2026-09-22',0,'sick'),row('drums','2026-09-23',1,'late_cancel')];
 assert.equal(sequence(accounts,[...records,...extra],legacy).labels.get('drums_2026-09-23'),'3');
});
test('lesson sequence carries across months and explicit renewal dates, independent of payments and balances',()=>{
 const {attendanceSequence: sequence}=setup().load('attendance-sequence');
 const accounts=[{id:'p',planUnits:8,remaining:100}];
 const prior=sequence(accounts,[{studentId:'p',day:'2026-09-30',units:1}], [{studentId:'p',day:'2026-09-29',value:'5',color:''}]);
 const rows=[{studentId:'p',day:'2026-10-01',units:1},{studentId:'p',day:'2026-10-03',units:1}];
 const context={positions:prior.positions,cycleStarts:[{studentId:'p',day:'2026-10-02'}]};
 const result=sequence(accounts,rows,[],context);
 assert.equal(result.labels.get('p_2026-10-01'),'7');
 assert.equal(result.labels.get('p_2026-10-03'),'2');
 assert.equal(sequence(accounts,[{studentId:'p',day:'2026-10-02',units:1},...rows],[],context).labels.get('p_2026-10-03'),'2');
 assert.deepEqual(sequence([{...accounts[0],remaining:0}],rows,[],context),result);
 assert.equal(context.positions.p,6);
 // A modern cancelled record overrides an imported cell on the same date.
 assert.equal(sequence(accounts,[{studentId:'p',day:'2026-09-29',units:0,status:'cancelled'},rows[0]], [{studentId:'p',day:'2026-09-29',value:'5',color:''}]).labels.get('p_2026-10-01'),'1');
});
test('student rename updates all owned course accounts while keeping identities, balances and historical records',async()=>{
 const s=setup();
 s.records.set('students/person',{name:'기존 이름',instruments:['피아노','드럼'],phone:'01000001234'});
 const ids=['피아노','드럼'].map(subject=>s.service.enrollmentId('person',subject));
 for(const [i,subject] of ['피아노','드럼'].entries())await s.service.configure({studentId:ids[i],sourceStudentId:'person',subject,planUnits:8,planAmount:160000,remaining:6-i,phone:'01000001234',phones:['1234'],active:true},'owner');
 await s.seed('other',4);
 const before=ids.map(id=>structuredClone(s.records.get(`opsAccounts/${id}`))),other=structuredClone(s.records.get('opsAccounts/other'));
 s.records.set('opsAttendance/past',{id:'past',studentId:ids[0],name:'기존 이름 · 피아노',units:1});
 const input={studentId:ids[0],sourceStudentId:'person',name:'새 이름',expectedName:'기존 이름',expectedUpdatedAt:''};
 await s.service.renameStudent(input,'owner');
 assert.equal(s.records.get('students/person').name,'새 이름');
 for(const [i,id] of ids.entries()){
  const a=s.records.get(`opsAccounts/${id}`);assert.equal(a.name,`새 이름 · ${before[i].subject}`);
  for(const field of ['id','sourceStudentId','subject','remaining','planUnits','planAmount','phone','openInvoiceId'])assert.deepEqual(a[field],before[i][field]);
 }
 assert.deepEqual(s.records.get('opsAccounts/other'),other);
 assert.equal(s.records.get('opsAttendance/past').name,'기존 이름 · 피아노');
 await s.service.renameStudent(input,'owner');
 assert.equal([...s.records.values()].filter(v=>v.action==='rename-student').length,1);
 await assert.rejects(s.service.renameStudent({...input,name:'다른 이름'},'owner'));
 await assert.rejects(s.service.renameStudent({...input,studentId:'other',name:'잘못된 학생'},'owner'));
 for(const name of ['', ' '.repeat(3), '가'.repeat(101),'줄\n바꿈'])await assert.rejects(s.service.renameStudent({...input,name},'owner'));
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsNotices/')||k.startsWith('opsPayments/')).length,0);
});
test('student rename also works before course setup and for legacy single accounts',async()=>{
 const s=setup();s.records.set('students/unconfigured',{name:'미설정',instruments:['피아노']});
 await s.service.renameStudent({sourceStudentId:'unconfigured',studentId:s.service.enrollmentId('unconfigured','피아노'),name:'이름 정정',expectedName:'미설정'},'owner');
 assert.equal(s.records.get('students/unconfigured').name,'이름 정정');
 await s.seed('legacy',7);
 await s.service.renameStudent({sourceStudentId:'legacy',studentId:'legacy',name:'통합 학생',expectedName:'가상 학생'},'owner');
 assert.equal(s.records.get('opsAccounts/legacy').name,'통합 학생');assert.equal(s.records.get('opsAccounts/legacy').remaining,7);
});
test('daily attendance toggles arrival direction and Korean names using corrected times with unknown times last',()=>{
 const s=setup(),{orderDailyAttendance}=s.load('attendance-order');
 const base={day:'2026-09-29',at:'2026-09-29T05:00:00Z',status:'present',source:'kiosk'};
 const rows=[{...base,id:'hong',name:'홍길동',arrivalAt:'2026-09-29T01:00:00Z'},{...base,id:'kim',name:'김가람'},{...base,id:'kang',name:'강하늘',at:'2026-09-29T06:00:00Z'},{...base,id:'manual',name:'가나다',source:'manual'},{...base,id:'invalid',name:'나나',at:'invalid'}];
 const ids=order=>orderDailyAttendance(rows,order).map(r=>r.id);
 assert.deepEqual(ids('earliest'),['hong','kim','kang','manual','invalid']);
 assert.deepEqual(ids('latest'),['kang','kim','hong','manual','invalid']);
 assert.deepEqual(ids('name'),['manual','kang','kim','invalid','hong']);
 assert.equal(rows[0].id,'hong');
 assert.deepEqual(orderDailyAttendance([{...base,id:'b',name:'동명'},{...base,id:'a',name:'동명'}],'latest').map(r=>r.id),['a','b']);
});
test('attendance time correction preserves attendance day, source, units, balance and original timestamp',async()=>{
 const s=setup();await s.seed('student-a',8);
 const day=s.load('model').seoulDay();
 await s.service.recordAttendance({studentId:'student-a',day,status:'present',units:2,note:'기존 비고'},'owner');
 const id=`student-a_${day}`,before=structuredClone(s.records.get(`opsAttendance/${id}`)),account=structuredClone(s.records.get('opsAccounts/student-a'));
 const input={attendanceId:id,time:'00:05',expectedUpdatedAt:before.updatedAt};
 const result=await s.service.correctAttendanceTime(input,'owner');
 const row=result.attendance[0];
 assert.equal(row.at,before.at);assert.equal(row.day,day);assert.equal(row.source,'manual');assert.equal(row.units,2);assert.equal(row.note,'기존 비고');
 assert.equal(s.load('attendance-time').attendanceClock(row),'00:05');
 assert.ok(s.load('attendance-order').arrivalsOnDay({attendance:[row]},day).get('student-a').time);
 assert.deepEqual(s.records.get('opsAccounts/student-a'),account);
 await s.service.correctAttendanceTime(input,'owner');
 await assert.rejects(s.service.correctAttendanceTime({...input,time:'12:34',expectedUpdatedAt:'stale'},'owner'));
 for(const time of ['24:00','12:60','3:10','',null,'12:30:00'])await assert.rejects(s.service.correctAttendanceTime({...input,time,expectedUpdatedAt:row.updatedAt},'owner'));
 await assert.rejects(s.service.correctAttendanceTime({...input,attendanceId:'missing'},'owner'));
 const audit=[...s.records].filter(([k,v])=>k.startsWith('opsAudit/')&&v.action==='correct-attendance-time');
 assert.equal(audit.length,1);assert.equal(audit[0][1].detail.before,before.at);
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsNotices/')||k.startsWith('opsInvoices/')||k.startsWith('opsPayments/')).length,0);
 assert.equal(s.load('attendance-time').attendanceClock(before),'');
 assert.equal(s.load('attendance-time').attendanceClock({...before,source:'kiosk',at:new Date(`${day}T15:20:00+09:00`).toISOString()}),'15:20');
});
test('monthly roster sorts all rows by Korean name or payment priority without merging courses',()=>{
 const s=setup(),{arrivalsOnDay,orderAttendanceStudents}=s.load('attendance-order');
 const students=Array.from({length:195},(_,i)=>({id:`s${i}`,name:`학생${i}`,phone:''}));
 students[0].name='홍길동 · 피아노';students[1].name='강하늘 · 보컬';students[2].name='김가람 · 드럼';students[3].name='김가람 · 피아노';
 const day='2026-09-29';
 const record=(id,status,at,source='kiosk')=>({studentId:id,day,status,at,source});
 const arrivals=arrivalsOnDay({attendance:[record('s0','present','2026-09-29T05:00:00Z'),record('s2','makeup','2026-09-29T04:00:00Z'),record('s3','cancelled','2026-09-29T03:00:00Z'),record('s4','absent','2026-09-29T02:00:00Z'),record('s5','present','2026-09-29T01:00:00Z','manual'),{...record('s6','present','2026-09-28T01:00:00Z'),day:'2026-09-28'}],legacyAttendance:[{studentId:'s3',day,value:'3',color:''},{studentId:'s7',day,value:'2',color:'FFCCCCCC'},{studentId:'s8',day,value:'2',color:'FFFF00FF'},{studentId:'s9',day,value:'병가',color:''}]},day);
 assert.deepEqual([...arrivals.keys()],['s0','s2','s5','s8']);
 assert.equal(arrivals.get('s5').time,undefined);
 const paymentDue=new Set(['s0','s2']);
 const ordered=orderAttendanceStudents(students,'payment',paymentDue);
 assert.equal(ordered.length,195);assert.deepEqual(ordered.slice(0,3).map(s=>s.id),['s2','s0','s1']);
 assert.ok(ordered.findIndex(s=>s.id==='s3')>2);
 assert.equal(orderAttendanceStudents(students,'name',paymentDue)[0].id,'s1');
 assert.equal(students[0].id,'s0');
 assert.equal(arrivalsOnDay({attendance:[record('s0','present','invalid')],legacyAttendance:[]},day).get('s0').time,undefined);
});
test('attendance cancellation restores all deducted units once, preserves history and rejects stale edits',async()=>{
 const s=setup();await s.seed('student-a',2);
 const day=s.load('model').seoulDay();
 await s.service.recordAttendance({studentId:'student-a',day,status:'present',units:2,note:'',expectedUpdatedAt:''},'owner');
 const id=`student-a_${day}`,before=s.records.get(`opsAttendance/${id}`);
 const input={studentId:'student-a',day,status:'cancelled',units:0,note:'잘못 선택',expectedUpdatedAt:before.updatedAt};
 const cancelled=await s.service.recordAttendance(input,'owner');
 assert.equal(cancelled.accounts[0].remaining,2);
 assert.equal(cancelled.attendance[0].status,'cancelled');
 assert.equal(cancelled.attendance[0].at,before.at);
 assert.equal(cancelled.attendance[0].note,'잘못 선택');
 assert.equal(cancelled.invoices[0].needsReview,true);
 await s.service.recordAttendance(input,'owner');
 assert.equal(s.records.get('opsAccounts/student-a').remaining,2);
 await assert.rejects(s.service.recordAttendance({...input,status:'present',units:1,expectedUpdatedAt:'stale'},'owner'));
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsNotices/')).length,0);
});
test('check-in labels use the registered piano group and preserve separate siblings',()=>{
 const s=setup(),{checkInName}=s.load('course-label');
 const a={name:'가상 유민 · 피아노',subject:'피아노'};
 assert.equal(checkInName({...a,attendanceGroup:'어린이 피아노(1관)'},{}),'가상 유민 · 어린이 피아노 (1관)');
 assert.equal(checkInName({...a,attendanceGroup:'어린이 피아노(1관)'},{operationsCourseGroups:{피아노:'어린이 피아노(2관)'}}),'가상 유민 · 어린이 피아노 (2관)');
 assert.equal(checkInName({...a,subject:'성인 피아노'},{}),'가상 유민 · 성인 피아노');
 const source={subject:'어린이 피아노',asOf:'2026-09-23',history:[{section:'피아노(어린이)2관',cells:[{day:'2026-08-01'}]},{section:'피아노(어린이)',cells:[{day:'2026-09-01'}]}]};
 assert.equal(checkInName(a,{},source),'가상 유민 · 어린이 피아노 (1관)');
 assert.equal(checkInName({...a,name:'가상 유나 · 어린이 피아노',subject:'어린이 피아노'},{},source),'가상 유나 · 어린이 피아노 (1관)');
 source.history.push({section:'피아노(어린이)2관',cells:[{day:'2026-09-02'}]});
 assert.equal(checkInName(a,{},source),'가상 유민 · 피아노 · 반 확인 필요');
 assert.equal(checkInName({...a,subject:'드럼',name:'가상 유민 · 드럼'},{}),'가상 유민 · 드럼');
});
test('check-in success and duplicate responses use the same imported campus without extra deductions',async()=>{
 const s=setup();await s.seed('student-a',6);
 const account=s.records.get('opsAccounts/student-a');
 Object.assign(account,{name:'가상 학생 · 피아노',subject:'피아노',importId:'source'});
 s.records.set('opsImports/source',{matchedStudentId:'student-a',subject:'어린이 피아노',asOf:'2026-09-23',history:[{section:'피아노(어린이)2관',cells:[{day:'2026-09-01'}]}]});
 const result=await s.service.checkIn('student-a','1234','device');
 assert.equal(result.name,'가상 학생 · 어린이 피아노 (2관)');
 assert.equal((await s.service.checkIn('student-a','1234','device')).name,result.name);
 assert.equal(s.records.get('opsAccounts/student-a').remaining,5);
});
test('pause and withdrawal preserve balances; expiry and reinstatement restore check-in',async()=>{
 const s=setup();await s.seed('student-a',8);const today=s.load('model').seoulDay();
 await s.service.changeLifecycle({studentId:'student-a',sourceStudentId:'student-a',status:'paused',until:today,expectedUpdatedAt:''},'owner');
 const life=s.records.get('students/student-a').courseLifecycles['student-a'];
 assert.equal(s.load('lifecycle').enrollmentState(life,today),'paused');
 const tomorrow=new Date(today);tomorrow.setUTCDate(tomorrow.getUTCDate()+1);
 assert.equal(s.load('lifecycle').enrollmentState(life,tomorrow.toISOString().slice(0,10)),'active');
 await assert.rejects(s.service.checkIn('student-a','1234','device'));
 await assert.rejects(s.service.changeLifecycle({studentId:'student-a',sourceStudentId:'student-a',status:'active',expectedUpdatedAt:''},'owner'));
 await s.service.changeLifecycle({studentId:'student-a',sourceStudentId:'student-a',status:'withdrawn',expectedUpdatedAt:life.updatedAt},'owner');
 await assert.rejects(s.service.checkIn('student-a','1234','device'));
 assert.equal(s.records.get('opsAccounts/student-a').remaining,8);
 await s.service.changeLifecycle({studentId:'student-a',sourceStudentId:'student-a',status:'active',expectedUpdatedAt:s.records.get('students/student-a').courseLifecycles['student-a'].updatedAt},'owner');
 assert.equal(s.records.get('opsAccounts/student-a').remaining,8);
 await s.service.checkIn('student-a','1234','device');assert.equal(s.records.get('opsAccounts/student-a').remaining,7);
});
test('new registration creates exactly one first invoice and keeps lessons unchanged when it is paid',async()=>{
 const s=setup();const input={requestId:'request-new',name:'신규 학생',phone:'010-0000-1234',personalPhone:'010-0000-5678',group:'어린이 피아노(2관)',planUnits:8,planAmount:170000,remaining:8,firstLessonDate:'2026-10-01'};
 const results=await Promise.all([s.service.registerStudent(input,'owner'),s.service.registerStudent(input,'owner')]);
 assert.equal(results.filter(r=>r.duplicate).length,1);
 const students=[...s.records].filter(([k])=>k.startsWith('students/'));assert.equal(students.length,1);
 assert.equal(students[0][1].status,'등록');assert.equal(students[0][1].phoneLast4,'1234');
 const a=s.records.get(`opsAccounts/${results[0].studentId}`);assert.equal(a.ledgerVersion,2);assert.equal(s.records.get(`opsCourseLedgers/${a.id}`).version,2);assert.equal(a.attendanceGroup,'어린이 피아노(2관)');assert.equal(a.remaining,8);assert.deepEqual(a.checkinSuffixes,['1234','5678']);
 const invoice=s.records.get(`opsInvoices/${a.openInvoiceId}`);
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsInvoices/')).length,1);
 assert.equal(invoice.amount,170000);assert.equal(invoice.units,8);assert.equal(invoice.creditUnits,0);assert.equal(invoice.cycleStart,input.firstLessonDate);assert.equal(invoice.status,'open');
 assert.equal([...s.records.keys()].some(k=>k.startsWith('opsPayments/')||k.startsWith('opsNotices/')),false);
 await assert.rejects(s.service.registerStudent({...input,requestId:'other'},'owner'));
 await assert.rejects(s.service.registerStudent({...input,planAmount:190000},'owner'));
 await testPayment(s,{invoiceId:invoice.id,requestId:'new-partial',amount:70000,method:'현금'},'owner');
 assert.equal(s.records.get(`opsAccounts/${a.id}`).remaining,8);
 await s.service.checkIn(a.id,'5678','device');assert.equal(s.records.get(`opsAccounts/${a.id}`).remaining,7);
 const payment={invoiceId:invoice.id,requestId:'new-final',amount:100000,method:'카드'};
 await Promise.all([testPayment(s,payment,'owner'),testPayment(s,payment,'owner')]);
 assert.equal(s.records.get(`opsAccounts/${a.id}`).remaining,7);assert.equal(s.records.get(`opsAccounts/${a.id}`).openInvoiceId,null);
 assert.equal(s.records.get(`opsInvoices/${invoice.id}`).status,'paid');
 await s.service.registerStudent(input,'owner');
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsInvoices/')).length,1);
});
test('first configuration of an existing student can create a first invoice without duplicate credit or messages',async()=>{
 const s=setup();s.records.set('students/new-course',{name:'새 수강생',phone:'01000001234'});
 const input={studentId:'new-course',planUnits:12,planAmount:180000,remaining:12,phone:'01000001234',phones:['1234'],active:true,autoBilling:true,firstBilling:true,firstLessonDate:'2999-01-02'};
 await Promise.all([s.service.configure(input,'owner'),s.service.configure(input,'owner')]);
 const a=s.records.get('opsAccounts/new-course'),invoice=s.records.get(`opsInvoices/${a.openInvoiceId}`);
 assert.equal(invoice.cycleStart,'2999-01-02');assert.equal(invoice.creditUnits,0);assert.equal(invoice.amount,180000);
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsInvoices/')).length,1);
 assert.equal([...s.records.keys()].some(k=>k.startsWith('opsNotices/')),false);
 await s.service.editInvoice({invoiceId:invoice.id,kind:'current',cycleStart:'2999-01-03',units:12,amount:180000},'owner');
 const revised=s.records.get(`opsInvoices/${invoice.id}`);assert.equal(revised.cycleStart,'2999-01-03');assert.equal(revised.creditUnits,0);
 await testPayment(s,{invoiceId:invoice.id,requestId:'new-course-paid',amount:180000,method:'현금',expectedInvoiceUpdatedAt:revised.updatedAt},'owner');
 assert.equal(s.records.get('opsAccounts/new-course').remaining,12);
 await s.service.configure(input,'owner');
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsInvoices/')).length,1);
 s.records.set('students/old-paid',{name:'기존 수납 학생',phone:'01000005678'});
 await s.service.configure({...input,studentId:'old-paid',firstBilling:false},'owner');
 assert.equal(s.records.get('opsAccounts/old-paid').openInvoiceId,null);
});
test('invalid first lesson dates never leave a partially registered student or account',async()=>{
 const s=setup(),input={requestId:'bad-first',name:'검증 학생',phone:'01000001234',group:'드럼',planUnits:4,planAmount:180000,remaining:4,firstLessonDate:'2026-02-30'};
 await assert.rejects(s.service.registerStudent(input,'owner'),/날짜/);assert.equal(s.records.size,0);
 s.records.set('students/new-course',{name:'검증 학생',phone:'01000001234'});
 await assert.rejects(s.service.configure({...input,studentId:'new-course',phones:['1234'],firstBilling:true},'owner'),/날짜/);
 assert.equal(s.records.size,1);
});
test('a missed first invoice can be added for an upcoming lesson without changing existing credit',async()=>{
 const s=setup();await s.seed('missed-first',8);const account=s.records.get('opsAccounts/missed-first');
 const input={studentId:account.id,kind:'first',cycleStart:'2999-01-02',expectedUpdatedAt:account.updatedAt};
 await s.service.createCurrentCycleInvoice(input,'owner');
 const invoice=s.records.get('opsInvoices/first_missed-first');assert.equal(invoice.creditUnits,0);assert.equal(invoice.cycleStart,input.cycleStart);
 assert.equal(s.records.get('opsAccounts/missed-first').remaining,8);
 await assert.rejects(s.service.createCurrentCycleInvoice(input,'owner'),/이미/);
 assert.equal([...s.records.keys()].some(k=>k.startsWith('opsNotices/')),false);
});
test('a missed initial invoice can await its first lesson date without inventing a date or adding credit',async()=>{
 const s=setup();await s.seed('undated-new',12);const account=s.records.get('opsAccounts/undated-new');
 await s.service.createCurrentCycleInvoice({studentId:account.id,kind:'first',cycleStart:'',expectedUpdatedAt:account.updatedAt},'owner');
 const invoice=s.records.get('opsInvoices/first_undated-new');assert.equal(invoice.cycleStart,undefined);assert.equal(invoice.creditUnits,0);
 assert.equal(s.load('billing-display').invoiceCycleStart(invoice,{}),undefined);
 const today=s.load('model').seoulDay();
 assert.equal(s.load('billing-display').invoiceCycleStart(invoice,{[account.id]:[today]}),today);
 assert.equal(s.load('billing-display').invoiceCycleStart({...invoice,id:'renewal'},{[account.id]:[today]}),undefined);
 await testPayment(s,{invoiceId:invoice.id,requestId:'undated-paid',amount:160000,method:'현금'},'owner');
 assert.equal(s.records.get('opsAccounts/undated-new').remaining,12);
});
test('registration rejects existing legacy students and invalid input before creating records',async()=>{
 const s=setup();s.records.set('students/legacy',{name:'기존 학생',phone:'010-0000-1234'});
 const input={requestId:'new',name:'기존학생',phone:'01000001234',group:'드럼',planUnits:4,planAmount:180000,remaining:4};
 await assert.rejects(s.service.registerStudent(input,'owner'));
 for(const patch of [{phone:'1234'},{planAmount:0},{remaining:5},{group:'없는 과목'}])await assert.rejects(s.service.registerStudent({...input,...patch},'owner'));
 assert.equal(s.records.size,1);
});
test('quick attendance reasons save without notes, preserve balance on retries and block kiosk false success',async()=>{
 for(const status of ['late_cancel','travel','sick']){
  const s=setup();await s.seed('student-a',8);const day=s.load('model').seoulDay();
  const units=s.load('model').defaultAttendanceUnits(status,'드럼');
  const input={studentId:'student-a',day,status,units,note:'',expectedUpdatedAt:''};
  await s.service.recordAttendance(input,'owner');await s.service.recordAttendance(input,'owner');
  assert.equal(s.records.get('opsAccounts/student-a').remaining,8-units);
  assert.equal(s.records.get(`opsAttendance/student-a_${day}`).status,status);
  await assert.rejects(s.service.checkIn('student-a','1234','device'));
  const revision=s.records.get(`opsAttendance/student-a_${day}`).updatedAt;
  await s.service.recordAttendance({...input,status:'present',units:1,expectedUpdatedAt:revision},'owner');
  assert.equal(s.records.get('opsAccounts/student-a').remaining,7);
 }
 const s=setup();assert.equal(s.load('model').defaultAttendanceUnits('late_cancel','어린이 피아노(1관)'),0);
});
test('guardian phone updates all owned courses and lookups without changing siblings, balances or history',async()=>{
 const s=setup(),source='person';
 s.records.set(`students/${source}`,{name:'다과목 학생',phone:'010-0000-1234',instruments:['피아노','드럼']});
 const ids=['피아노','드럼'].map(subject=>s.service.enrollmentId(source,subject));
 for(const [i,subject] of ['피아노','드럼'].entries())await s.service.configure({studentId:ids[i],sourceStudentId:source,subject,planUnits:8,planAmount:160000,remaining:6-i,phone:'01000001234',phones:['1234','5678'],active:true},'owner');
 await s.seed('sibling',4);const other=structuredClone(s.records.get('opsAccounts/sibling'));
 // An account may still have an old, different guardian contact from per-course setup.
 Object.assign(s.records.get(`opsAccounts/${ids[1]}`),{phone:'01000008888',checkinSuffixes:['8888','5678']});
 const before=ids.map(id=>structuredClone(s.records.get(`opsAccounts/${id}`)));
 s.records.set('opsAttendance/history',{studentId:ids[0],status:'travel',units:0});
 s.records.set('opsInvoices/history',{studentId:ids[0],status:'open',paid:0,amount:160000});
 s.records.set('opsNotices/history',{studentId:ids[0],phone:'01000001234',status:'submitted'});
 const history=['opsAttendance/history','opsInvoices/history','opsNotices/history'].map(k=>structuredClone(s.records.get(k)));
 const input={studentId:ids[0],sourceStudentId:source,phone:'010-1111-0012',expectedPhone:'010-0000-1234',expectedUpdatedAt:''};
 const changes=await s.service.updateStudentPhone(input,'owner');
 assert.equal(s.records.get('students/person').phone,'01011110012');assert.equal(s.records.get('students/person').phoneLast4,'0012');
 for(const [i,id] of ids.entries()){
  const a=s.records.get(`opsAccounts/${id}`);assert.equal(a.phone,'01011110012');assert.deepEqual(a.checkinSuffixes,['0012','5678']);
  for(const field of ['id','sourceStudentId','subject','name','remaining','planUnits','planAmount','openInvoiceId','active'])assert.deepEqual(a[field],before[i][field]);
  await assert.rejects(s.service.checkIn(id,i===0?'1234':'8888','device'));
 }
 assert.deepEqual(s.records.get('opsAccounts/sibling'),other);
 assert.deepEqual(['opsAttendance/history','opsInvoices/history','opsNotices/history'].map(k=>s.records.get(k)),history);
 const lookup=async digits=>(await (await s.checkInPost({action:'lookup',digits})).json()).matches.map(m=>m.id);
 assert.deepEqual((await lookup('0012')).sort(),[...ids].sort());assert.deepEqual(await lookup('1234'),['sibling']);
 assert.deepEqual(await s.service.updateStudentPhone(input,'owner'),changes);
 assert.equal([...s.records.values()].filter(v=>v.action==='update-student-phone').length,1);
 const students=ids.map(id=>({id,sourceStudentId:source,phone:'01000001234'})).concat([{id:'sibling',phone:'01000001234'}]);
 const snapshot=s.load('snapshot-changes').applySnapshotChanges({students,accounts:before,attendance:[],invoices:[],day:'2026-10-01'},changes);
 assert.deepEqual(snapshot.students.map(v=>v.phone),['01011110012','01011110012','01000001234']);
 await s.service.checkIn(ids[0],'0012','device');assert.equal(s.records.get(`opsAccounts/${ids[0]}`).remaining,5);
 assert.equal([...s.records.entries()].find(([k,v])=>k.startsWith('opsNotices/attendance_')&&v.studentId===ids[0])[1].phone,'01011110012');
});
test('guardian edits reject stale or unrelated targets and work before enrollment or on legacy accounts',async()=>{
 const s=setup();await s.seed();await s.seed('other');
 const input={studentId:'student-a',sourceStudentId:'student-a',phone:'01022220012',expectedPhone:'01000001234'};
 for(const patch of [{phone:''},{phone:'1234'},{phone:'abc01022220012'},{studentId:'other'},{expectedPhone:'01099999999'}])await assert.rejects(s.service.updateStudentPhone({...input,...patch},'owner'));
 const simultaneous=await Promise.allSettled([s.service.updateStudentPhone(input,'owner'),s.service.updateStudentPhone({...input,phone:'01033339999'},'owner')]);
 assert.equal(simultaneous.filter(r=>r.status==='fulfilled').length,1);
 assert.equal(s.records.get('opsAccounts/student-a').remaining,1);assert.equal(s.records.get('opsAccounts/other').phone,'01000001234');
 s.records.set('students/unconfigured',{name:'미등록',phone:'',instruments:['피아노']});
 const id=s.service.enrollmentId('unconfigured','피아노');
 await s.service.updateStudentPhone({studentId:id,sourceStudentId:'unconfigured',phone:'010-1234-0000',expectedPhone:''},'owner');
 assert.equal(s.records.get('students/unconfigured').phoneLast4,'0000');assert.equal(s.records.has(`opsAccounts/${id}`),false);
});
test('pending attendance notices use the new guardian phone while sent notices stay unchanged',async()=>{
 const s=setup();await s.seed('student-a',8);await s.service.checkIn('student-a','1234','device');
 const sent={studentId:'student-a',phone:'01000001234',status:'submitted',kind:'attendance'};s.records.set('opsNotices/sent',sent);
 await s.service.updateStudentPhone({studentId:'student-a',sourceStudentId:'student-a',phone:'01011110012',expectedPhone:'01000001234'},'owner');
 const keys=['NHN_APP_KEY','NHN_SECRET_KEY','NHN_SENDER_KEY','NHN_ATTENDANCE_TEMPLATE'],env={...process.env},original=global.fetch,bodies=[];
 for(const k of keys)process.env[k]='test';
 global.fetch=async(_,options)=>{bodies.push(JSON.parse(options.body));return {ok:true,json:async()=>({header:{isSuccessful:true},message:{requestId:"test-request",sendResults:[{resultCode:0,recipientSeq:1}]}})};};
 try{
  await s.load('notices').processNotices();assert.equal(bodies.length,1);assert.equal(bodies[0].recipientList[0].recipientNo,'01011110012');
  assert.deepEqual(s.records.get('opsNotices/sent'),sent);
  assert.equal([...s.records.entries()].find(([k])=>k.startsWith('opsNotices/attendance_'))[1].phone,'01011110012');
 }finally{global.fetch=original;for(const k of keys){if(env[k]===undefined)delete process.env[k];else process.env[k]=env[k];}}
});
test('single student save atomically changes name, guardian and one course while keeping lesson and financial records',async()=>{
 const s=setup();s.records.set('students/person',{name:'기존 학생',phone:'01000001234',instruments:['피아노','드럼']});
 const ids=['피아노','드럼'].map(subject=>s.service.enrollmentId('person',subject));
 for(const [i,subject] of ['피아노','드럼'].entries())await s.service.configure({studentId:ids[i],sourceStudentId:'person',subject,planUnits:8,planAmount:160000,remaining:6-i,phone:'01000001234',phones:['1234','5678'],active:true},'owner');
 await s.seed('other',4);const other=structuredClone(s.records.get('opsAccounts/other'));
 const before=ids.map(id=>structuredClone(s.records.get(`opsAccounts/${id}`)));
 s.records.set('opsAttendance/history',{studentId:ids[0],name:'기존 학생 · 피아노',units:1});
 s.records.set('opsInvoices/history',{studentId:ids[0],amount:160000,status:'open'});
 const history=['opsAttendance/history','opsInvoices/history'].map(k=>structuredClone(s.records.get(k)));
 await s.service.saveStudentInfo({sourceStudentId:'person',studentId:ids[0],name:'수정 학생',phone:'010-1111-0012',subject:'피아노',mode:'change',group:'어린이 피아노(2관)',expectedName:'기존 학생',expectedPhone:'01000001234'},'owner');
 const student=s.records.get('students/person');assert.equal(student.name,'수정 학생');assert.equal(student.phone,'01011110012');assert.equal(student.phoneLast4,'0012');assert.equal(student.operationsCourseGroups['피아노'],'어린이 피아노(2관)');
 for(const [i,id] of ids.entries()){
  const a=s.records.get(`opsAccounts/${id}`);assert.equal(a.name,`수정 학생 · ${a.subject}`);assert.equal(a.phone,'01011110012');assert.deepEqual(a.checkinSuffixes,['0012','5678']);
  for(const field of ['id','subject','sourceStudentId','remaining','planUnits','planAmount','openInvoiceId','active'])assert.deepEqual(a[field],before[i][field]);
 }
 assert.equal(s.records.get(`opsAccounts/${ids[0]}`).attendanceGroup,'어린이 피아노(2관)');assert.equal(s.records.get(`opsAccounts/${ids[1]}`).attendanceGroup,undefined);
 assert.deepEqual(s.records.get('opsAccounts/other'),other);assert.deepEqual(['opsAttendance/history','opsInvoices/history'].map(k=>s.records.get(k)),history);
 assert.equal([...s.records.values()].filter(v=>v.action==='save-student-info').length,1);
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsNotices/')).length,0);
 // Adding another course in the same save leaves existing course balances alone.
 await s.service.saveStudentInfo({sourceStudentId:'person',studentId:ids[0],name:'최종 학생',subject:'피아노',mode:'add',group:'보컬',expectedName:'수정 학생',expectedCourseUpdatedAt:student.courseUpdatedAt},'owner');
 assert.deepEqual(s.records.get('students/person').instruments,['피아노','드럼','보컬']);assert.equal(s.records.get('students/person').name,'최종 학생');
 assert.equal(s.records.has(`opsAccounts/${s.service.enrollmentId('person','보컬')}`),false);
 assert.equal(s.records.get(`opsAccounts/${ids[0]}`).remaining,6);
});
test('invalid combined course or stale phone edits cannot partially save names or contacts',async()=>{
 const s=setup();s.records.set('students/person',{name:'기존 학생',phone:'01000001234',instruments:['피아노','드럼']});
 const id=s.service.enrollmentId('person','피아노');
 await s.service.configure({studentId:id,sourceStudentId:'person',subject:'피아노',planUnits:8,planAmount:160000,remaining:6,phone:'01000001234',phones:['1234'],active:true},'owner');
 const initial=structuredClone([...s.records]);
 const input={sourceStudentId:'person',studentId:id,name:'변경 학생',phone:'01011110012',subject:'피아노',mode:'change',group:'어린이 피아노(2관)',expectedName:'기존 학생',expectedPhone:'01000001234'};
 for(const patch of [{group:'드럼'},{expectedPhone:'01099999999'},{expectedCourseUpdatedAt:'stale'},{phone:'1234'},{name:''},{studentId:'unrelated'}]){
  await assert.rejects(s.service.saveStudentInfo({...input,...patch},'owner'));assert.deepEqual([...s.records],initial);
 }
});
test('partial student save preserves fields not edited and does not require missing legacy phone or course setup',async()=>{
 const s=setup();await s.seed('legacy',5);
 Object.assign(s.records.get('students/legacy'),{phone:'',name:'번호 없는 학생'});
 await s.service.saveStudentInfo({studentId:'legacy',sourceStudentId:'legacy',name:'이름만 수정',expectedName:'번호 없는 학생'},'owner');
 assert.equal(s.records.get('students/legacy').phone,'');assert.equal(s.records.get('opsAccounts/legacy').phone,'01000001234');
 const before=structuredClone([...s.records]);await s.service.saveStudentInfo({studentId:'legacy',sourceStudentId:'legacy'},'owner');assert.deepEqual([...s.records],before);
 // A phone-only edit must keep an unrelated name change made after opening the form.
 await s.service.saveStudentInfo({studentId:'legacy',sourceStudentId:'legacy',phone:'01011110012',expectedPhone:'',expectedName:'번호 없는 학생'},'owner');
 assert.equal(s.records.get('students/legacy').name,'이름만 수정');assert.equal(s.records.get('opsAccounts/legacy').remaining,5);
});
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
test('concurrent duplicate check-ins deduct once and create one invoice/outbox', async () => {
  const s = setup(); await s.seed();
  const results = await Promise.all([s.service.checkIn('student-a','1234','device'),s.service.checkIn('student-a','1234','device')]);
  assert.equal(results.filter(r => r.duplicate).length,1);
  assert.equal(s.records.get('opsAccounts/student-a').remaining,0);
  assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsInvoices/')).length,1);
  assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsNotices/')).length,1);
});
test('unregistered code cannot attend; dual configured numbers accepted', async () => {
  const s=setup(); await s.seed();
  await assert.rejects(s.service.checkIn('student-a','9999','device'));
  assert.equal(s.records.get('opsAccounts/student-a').remaining,1);
  assert.equal((await s.service.checkIn('student-a','5678','device')).duplicate,false);
});
test('adjust to two lessons and reverse to zero preserves accounting and flags invoice', async () => {
  const s=setup(); await s.seed(); await s.service.checkIn('student-a','1234','device');
  const attendanceId=[...s.records.keys()].find(k=>k.startsWith('opsAttendance/')).split('/')[1];
  await s.service.adjust({attendanceId,units:2,note:'연속 수업'},'owner'); assert.equal(s.records.get('opsAccounts/student-a').remaining,-1);
  await s.service.adjust({attendanceId,units:0,note:'출석 취소'},'owner'); assert.equal(s.records.get('opsAccounts/student-a').remaining,1);
  const invoiceId=s.records.get('opsAccounts/student-a').openInvoiceId; assert.equal(s.records.get(`opsInvoices/${invoiceId}`).needsReview,true);
  await assert.rejects(testPayment(s,{invoiceId,requestId:'p1',amount:160000,method:'현금'},'owner'));
});
test('partial then concurrent duplicate final payment leaves a pending pass unallocated', async () => {
  const s=setup(); await s.seed(); await s.service.checkIn('student-a','1234','device');
  const invoiceId=s.records.get('opsAccounts/student-a').openInvoiceId;
  await testPayment(s,{invoiceId,requestId:'part',amount:60000,method:'현금'},'owner'); assert.equal(s.records.get('opsAccounts/student-a').remaining,0);
  const request={invoiceId,requestId:'finish',amount:100000,method:'지역화폐'};
  await Promise.all([testPayment(s,request,'owner'),testPayment(s,request,'owner')]);
  assert.equal(s.records.get('opsAccounts/student-a').remaining,0); assert.equal(s.records.get('opsAccounts/student-a').openInvoiceId,null);
  assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsPayments/')).length,2);
});
test('overpayment and duplicate id with changed amount fail without writes', async () => {
  const s=setup();await s.seed();await s.service.createInvoice('student-a','owner');const invoiceId=s.records.get('opsAccounts/student-a').openInvoiceId;
  await assert.rejects(testPayment(s,{invoiceId,requestId:'bad',amount:170000,method:'카드'},'owner'));
  assert.equal(s.records.has('opsPayments/bad'),false);
  await testPayment(s,{invoiceId,requestId:'same',amount:10000,method:'카드'},'owner');
  await assert.rejects(testPayment(s,{invoiceId,requestId:'same',amount:20000,method:'카드'},'owner'));
});
test('fee changes require an effective next-pass reservation and reuse an unused claim',async()=>{
 const s=setup();await s.seed();await s.service.createInvoice('student-a','owner');
 const a=s.records.get('opsAccounts/student-a'),id=a.openInvoiceId,before=structuredClone([...s.records]);
 await assert.rejects(s.service.configure({studentId:a.id,planUnits:8,planAmount:230000,phone:'01000005678',phones:['5678']},'owner'),/수강권 관리/);
 assert.deepEqual([...s.records],before);
 await s.service.saveNextPass({studentId:a.id,expectedUpdatedAt:a.updatedAt,units:8,amount:230000,mode:'depleted'},'owner');
 const next=s.records.get('opsAccounts/student-a');assert.equal(next.remaining,1);assert.equal(next.planAmount,160000);assert.equal(next.nextPass.invoiceId,id);
 assert.equal(s.records.get('opsInvoices/'+id).amount,230000);assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsInvoices/')).length,1);
});
test('prepayment reserves a pass without changing current remaining lessons', async () => {
  const s=setup();await s.seed('student-a',3);await s.service.createInvoice('student-a','owner');const invoiceId=s.records.get('opsAccounts/student-a').openInvoiceId;
  await testPayment(s,{invoiceId,requestId:'prepay',amount:160000,method:'계좌이체'},'owner');
  assert.equal(s.records.get('opsAccounts/student-a').remaining,3);
});
test('pairing is one-use and expired code is rejected', async () => {
  const s=setup(); const {code}=await s.service.issuePair('owner');const token=await s.service.pair(code);assert.equal(token.length,64);await assert.rejects(s.service.pair(code));
  const second=await s.service.issuePair('owner'); const pairKey=[...s.records.keys()].find(k=>k.startsWith('opsPairing/')&&!s.records.get(k).used);s.records.get(pairKey).expiresAt=0;await assert.rejects(s.service.pair(second.code));
});
test('invoice cancellation clears pending claim; partial payments block cancellation',async()=>{
 const s=setup();await s.seed();await s.service.createInvoice('student-a','owner');const invoiceId=s.records.get('opsAccounts/student-a').openInvoiceId;
 await s.service.invoiceAction({invoiceId,action:'cancelInvoice'},'owner');assert.equal(s.records.get('opsAccounts/student-a').openInvoiceId,null);
 await s.service.createInvoice('student-a','owner');const next=s.records.get('opsAccounts/student-a').openInvoiceId;await testPayment(s,{invoiceId:next,requestId:'partial',amount:1000,method:'현금'},'owner');await assert.rejects(s.service.invoiceAction({invoiceId:next,action:'cancelInvoice'},'owner'));
});
test('NHN timeout becomes unknown and is never automatically resent',async()=>{
 const s=setup();await s.seed();await s.service.checkIn('student-a','1234','device');
 const saved={...process.env};for(const k of ['NHN_APP_KEY','NHN_SECRET_KEY','NHN_SENDER_KEY','NHN_ATTENDANCE_TEMPLATE'])process.env[k]='test';
 const original=global.fetch;let calls=0;global.fetch=async()=>{calls++;throw new Error('timeout');};
 try{const worker=s.load('notices');await worker.processNotices();await worker.processNotices();assert.equal(calls,1);assert.equal([...s.records.values()].filter(x=>x.status==='unknown').length,1);}finally{global.fetch=original;for(const k of ['NHN_APP_KEY','NHN_SECRET_KEY','NHN_SENDER_KEY','NHN_ATTENDANCE_TEMPLATE']){if(saved[k]===undefined)delete process.env[k];else process.env[k]=saved[k];}}
});
test('missing NHN config preserves blocked notice without sending',async()=>{
 const s=setup();await s.seed();await s.service.checkIn('student-a','1234','device');const previous=process.env.NHN_APP_KEY;delete process.env.NHN_APP_KEY;
 const original=global.fetch;global.fetch=()=>{throw Error('must not send');};
 try{await s.load('notices').processNotices();assert.equal([...s.records.values()].filter(x=>x.status==='blocked').length,1);}finally{global.fetch=original;if(previous!==undefined)process.env.NHN_APP_KEY=previous;}
});

test('billing stays blocked even with NHN billing credentials configured', async () => {
 const s=setup(); await s.seed(); await s.service.createInvoice('student-a','owner');
 const invoiceId=s.records.get('opsAccounts/student-a').openInvoiceId;
 await s.service.invoiceAction({invoiceId,action:'sendInvoice'},'owner');
 const keys=['NHN_APP_KEY','NHN_SECRET_KEY','NHN_SENDER_KEY','NHN_BILLING_TEMPLATE'];
 const saved={...process.env}; for(const key of keys) process.env[key]='test';
 const original=global.fetch; let calls=0; global.fetch=async()=>{calls++;throw Error('must not send');};
 try {
  await s.load('notices').processNotices(); assert.equal(calls,0);
  assert.equal(s.records.get(`opsNotices/billing_${invoiceId}`).status,'blocked');
  assert.match(s.records.get(`opsNotices/billing_${invoiceId}`).error,/결제선생/);
 } finally { global.fetch=original; for(const key of keys){if(saved[key]===undefined)delete process.env[key];else process.env[key]=saved[key];} }
});
test('manual absence, makeup and repeated saves preserve lesson balances', async()=>{
 const s=setup();await s.seed();const day=s.load('model').seoulDay();
 const input={studentId:'student-a',day,status:'absent',units:0,note:'결석',expectedUpdatedAt:''};
 await s.service.recordAttendance(input,'owner');
 assert.equal(s.records.get('opsAccounts/student-a').remaining,1);
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsNotices/')).length,0);
 const ref=`opsAttendance/student-a_${day}`;
 const makeup={...input,status:'makeup',units:1,note:'보강',expectedUpdatedAt:s.records.get(ref).updatedAt};
 await s.service.recordAttendance(makeup,'owner');await s.service.recordAttendance(makeup,'owner');
 assert.equal(s.records.get('opsAccounts/student-a').remaining,0);
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsInvoices/')).length,1);
 await assert.rejects(s.service.recordAttendance({...makeup,units:2,expectedUpdatedAt:'stale'},'owner'));
 await s.service.recordAttendance({...makeup,units:0,note:'이미 차감한 수업',expectedUpdatedAt:s.records.get(ref).updatedAt},'owner');
 assert.equal(s.records.get('opsAccounts/student-a').remaining,1);
 assert.equal([...s.records.values()].filter(x=>x.needsReview).length,1);
});
test('invalid dates, future charged attendance and nonzero cancellation are rejected', async()=>{
 const s=setup();await s.seed();const input={studentId:'student-a',day:'2026-02-30',status:'absent',units:0,note:'test'};
 for(const patch of [{},{day:'2999-01-01',status:'present',units:1},{day:'2999-01-01',status:'absent',units:1},{day:s.load('model').seoulDay(),status:'cancelled',units:1},{day:s.load('model').seoulDay(),status:'invalid'}]) await assert.rejects(s.service.recordAttendance({...input,...patch},'owner'));
 assert.equal(s.records.get('opsAccounts/student-a').remaining,1);
});
test('kiosk does not report absence as successful attendance',async()=>{
 const s=setup();await s.seed();await s.service.recordAttendance({studentId:'student-a',day:s.load('model').seoulDay(),status:'absent',units:0,note:'결석'},'owner');
 await assert.rejects(s.service.checkIn('student-a','1234','device'),{status:409});
 assert.equal(s.records.get('opsAccounts/student-a').remaining,1);
});
test('two courses for one student deduct and settle independently',async()=>{
 const s=setup();s.records.set('students/person',{name:'테스트',phone:'01000001234',instruments:['피아노','보컬']});
 const piano=s.service.enrollmentId('person','피아노');const vocal=s.service.enrollmentId('person','보컬');
 for(const [id,subject,remaining] of [[piano,'피아노',1],[vocal,'보컬',3]]) await s.service.configure({studentId:id,sourceStudentId:'person',subject,planUnits:4,planAmount:160000,remaining,phone:'01000001234',phones:['1234']},'owner');
 await s.service.checkIn(piano,'1234','device');await s.service.checkIn(vocal,'1234','device');
 assert.equal(s.records.get(`opsAccounts/${piano}`).remaining,0);assert.equal(s.records.get(`opsAccounts/${vocal}`).remaining,2);
 const invoiceId=s.records.get(`opsAccounts/${piano}`).openInvoiceId;
 await testPayment(s,{invoiceId,requestId:'course-payment',amount:160000,method:'현금'},'owner');
 assert.equal(s.records.get(`opsAccounts/${piano}`).remaining,0);assert.equal(s.records.get(`opsAccounts/${vocal}`).remaining,2);
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsAttendance/')).length,2);
 await assert.rejects(s.service.configure({studentId:piano,sourceStudentId:'person',subject:'보컬',planUnits:4,planAmount:160000,phone:'01000001234',phones:['1234']},'owner'));
});

test('opening balance import is idempotent and does not send notices or duplicate billing', async()=>{
 const s=setup();const id='a'.repeat(64);
 s.records.set('students/person',{name:'가상',phone:'01000001234',instruments:['보컬']});
 s.records.set(`opsImports/${id}`,{matchedStudentId:'person',subject:'보컬',phone:'01000001234',remainingCandidate:3,planUnits:8,planAmount:170000,issues:['잔여 후보 확인 필요'],asOf:s.load('model').seoulDay(),status:'review'});
 assert.equal((await s.importPost({action:'activate',id})).status,200);
 assert.equal((await s.importPost({action:'activate',id})).status,200);
 const account=s.records.get(`opsAccounts/${s.service.enrollmentId('person','보컬')}`);
 assert.equal(account.remaining,3);assert.equal(account.autoBilling,false);
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsAccounts/')).length,1);
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsInvoices/')||k.startsWith('opsNotices/')).length,0);
});
test('opening import blocks unresolved, stale, and existing accounts',async()=>{
 for(const change of [{issues:['전화번호 확인 필요']},{asOf:'2020-01-01'},{subject:'드럼'},{remainingCandidate:null},{existing:true}]){
 const s=setup();const id='b'.repeat(64);s.records.set('students/person',{name:'가상',instruments:['보컬']});
 s.records.set(`opsImports/${id}`,{matchedStudentId:'person',subject:'보컬',phone:'01000001234',remainingCandidate:3,planUnits:8,planAmount:170000,issues:['잔여 후보 확인 필요'],asOf:s.load('model').seoulDay(),status:'review',...change});
 if(change.existing)s.records.set(`opsAccounts/${s.service.enrollmentId('person','보컬')}`,{remaining:9});
 assert.equal((await s.importPost({action:'activate',id})).status,400);
 if(change.existing)assert.equal(s.records.get(`opsAccounts/${s.service.enrollmentId('person','보컬')}`).remaining,9);
 }
});

test('attendance already included in imported opening balance is not deducted again',async()=>{
 const s=setup();await s.seed();const day=s.load('model').seoulDay();
 const a=s.records.get('opsAccounts/student-a');s.records.set('opsAccounts/student-a',{...a,importId:'legacy',openingAsOf:day});
 s.records.set('opsImports/legacy',{history:[{cells:[{day,value:'7'}]}]});
 assert.equal((await s.service.checkIn('student-a','1234','device')).duplicate,true);
 assert.equal(s.records.get('opsAccounts/student-a').remaining,1);
 assert.equal([...s.records.keys()].some(k=>k.startsWith('opsNotices/')),false);
});

test('archive refresh preserves live attendance and balances, backs up source and is idempotent',async()=>{
 const s=setup();await s.seed();const day=s.load('model').seoulDay();const month=day.slice(0,7);const id='a'.repeat(64);
 const history={name:'가상 학생',subject:'보컬',sheet:'이번 달',row:3,section:'보컬',note:'',cells:[{day,value:'4',color:'FF000000'}]};
 const oldHistory={...history,cells:[{day,value:'3',color:'FF000000'}]};
 s.records.set(`opsImports/${id}`,{name:'가상 학생',subject:'보컬',asOf:day,remainingCandidate:5,status:'activated',history:[oldHistory]});
 s.records.set('opsAttendance/live',{day,units:1});
 const before=structuredClone([...s.records].filter(([k])=>!k.startsWith('opsImports/')));
 const payload={action:'refresh-attendance',month,asOf:day,rows:[{id,revision:0,history:[history]}]};
 assert.equal((await s.importPost(payload)).status,200);
 const imported=s.records.get(`opsImports/${id}`);
 assert.equal(imported.attendanceRevision,1);assert.equal(imported.remainingCandidate,5);assert.equal(imported.asOf,day);
 assert.deepEqual(s.records.get(`opsImports/${id}/revisions/1`).history,[oldHistory]);
 for(const [k,v] of before)assert.deepEqual(s.records.get(k),v);
 assert.equal([...s.records.keys()].some(k=>k.startsWith('opsInvoices/')||k.startsWith('opsNotices/')),false);
 assert.equal((await (await s.importPost(payload)).json()).results[0].duplicate,true);
 const changed=structuredClone(payload);changed.rows[0].history[0].cells[0].value='5';
 assert.equal((await s.importPost(changed)).status,400);
 changed.rows[0].revision=1;changed.rows[0].history[0].subject='드럼';
 assert.equal((await s.importPost(changed)).status,400);
 assert.equal(s.records.get(`opsImports/${id}`).attendanceRevision,1);
});

test('archive refresh rejects future cells, duplicate days and ambiguous source rows',async()=>{
 const s=setup();const day=s.load('model').seoulDay(),month=day.slice(0,7),id='b'.repeat(64);
 const h={name:'학생',subject:'보컬',sheet:'이번 달',row:2,section:'보컬',note:'',cells:[{day,value:'1',color:''}]};
 s.records.set(`opsImports/${id}`,{name:'학생',subject:'보컬',asOf:day,history:[h,h]});
 const p={action:'refresh-attendance',month,asOf:day,rows:[{id,revision:0,history:[h]}]};
 assert.equal((await s.importPost(p)).status,400);
 s.records.get(`opsImports/${id}`).history=[];
 const duplicate=structuredClone(p);duplicate.rows[0].history[0].cells.push(h.cells[0]);assert.equal((await s.importPost(duplicate)).status,400);
 const future=structuredClone(p);future.asOf='2099-09-23';future.month='2099-09';assert.equal((await s.importPost(future)).status,400);
 assert.equal(s.records.get(`opsImports/${id}`).attendanceRevision,undefined);
});

test('save response contains committed attendance, balance and invoice including retries',async()=>{
 const s=setup();await s.seed();const day=s.load('model').seoulDay();
 const input={studentId:'student-a',day,status:'present',units:1,note:''};
 const changes=await s.service.recordAttendance(input,'owner');
 assert.deepEqual(changes.attendance[0],s.records.get(`opsAttendance/student-a_${day}`));
 assert.deepEqual(changes.accounts[0],s.records.get('opsAccounts/student-a'));
 const invoice=s.records.get(`opsInvoices/${changes.invoices[0].id}`);
 for(const [key,value] of Object.entries(changes.invoices[0]))assert.deepEqual(value,invoice[key]);
 const retry=await s.service.recordAttendance(input,'owner');
 assert.deepEqual(retry.accounts,changes.accounts);
 const correction=await s.service.recordAttendance({...input,status:'absent',units:0,expectedUpdatedAt:changes.attendance[0].updatedAt},'owner');
 assert.equal(correction.accounts[0].remaining,1);assert.equal(correction.invoices[0].needsReview,true);
});
test('confirmed patches preserve other data, update only the selected course, and respect selected month',async()=>{
 const s=setup();await s.seed();const day=s.load('model').seoulDay();
 const changes=await s.service.changeLifecycle({studentId:'student-a',sourceStudentId:'student-a',status:'paused',until:day},'owner');
 assert.deepEqual(changes.lifecycle.value,s.records.get('students/student-a').courseLifecycles['student-a']);
 const current={day,students:[{id:'student-a',sourceStudentId:'student-a'},{id:'course2',sourceStudentId:'student-a'},{id:'other'}],attendance:[],accounts:[{id:'other',remaining:8}],invoices:[{id:'paid',status:'open'}],payments:[],notices:[],legacyAttendance:[]};
 const next=s.load('snapshot-changes').applySnapshotChanges(current,{...changes,attendance:[{id:'past',day:'2020-01-01'}],accounts:[{id:'new',remaining:2}],invoices:[{id:'paid',status:'paid'}]});
 assert.equal(next.students[0].lifecycle.status,'paused');assert.equal(next.students[1].lifecycle,undefined);assert.equal(next.students[2].lifecycle,undefined);
 assert.equal(next.attendance.length,0);assert.equal(next.accounts.length,2);assert.equal(next.invoices.length,0);
 assert.equal(next.legacyAttendance,current.legacyAttendance);assert.equal(next.payments,current.payments);
});

test('remaining correction is audited, course-scoped, retry-safe and never sends notices',async()=>{
 const s=setup();await s.seed();await s.seed('student-b',6);
 const old=s.records.get('opsAccounts/student-a');old.autoBilling=true;
 const input={studentId:'student-a',requestId:'balance-test',remaining:0,note:'',expectedUpdatedAt:old.updatedAt,expectedRemaining:old.remaining};
 const changes=await s.service.correctRemaining(input,'owner');
 assert.equal(changes.accounts[0].remaining,0);assert.equal(changes.invoices.length,1);
 assert.equal(s.records.get('opsAccounts/student-b').remaining,6);
 assert.deepEqual(s.records.get('opsAudit/balance_balance-test').detail,{before:1,after:0,note:''});
 assert.equal([...s.records.keys()].some(k=>k.startsWith('opsNotices/')||k.startsWith('opsAttendance/')||k.startsWith('opsPayments/')),false);
 await s.service.correctRemaining(input,'owner');
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsInvoices/')).length,1);
 await assert.rejects(s.service.correctRemaining({...input,remaining:8},'owner'));
 await assert.rejects(s.service.correctRemaining({...input,requestId:'stale',remaining:8},'owner'));
 const current=s.records.get('opsAccounts/student-a');
 const next=await s.service.correctRemaining({...input,requestId:'restore',remaining:5,expectedUpdatedAt:current.updatedAt,expectedRemaining:0},'owner');
 assert.equal(next.accounts[0].remaining,5);assert.equal(next.invoices[0].needsReview,true);
 // Retrying the earlier request must not undo a subsequent correction.
 const retry=await s.service.correctRemaining(input,'owner');assert.equal(retry.accounts[0].remaining,5);
});
test('remaining correction rejects invalid counts and stale balances after check-in',async()=>{
 const s=setup();await s.seed();const a=s.records.get('opsAccounts/student-a');
 const input={studentId:'student-a',requestId:'invalid',remaining:4,expectedUpdatedAt:a.updatedAt,expectedRemaining:a.remaining};
 for(const remaining of [1.5,1001,-1001,'',NaN])await assert.rejects(s.service.correctRemaining({...input,remaining},'owner'));
 await s.service.checkIn('student-a','1234','device');
 await assert.rejects(s.service.correctRemaining(input,'owner'));
 assert.equal(s.records.get('opsAccounts/student-a').remaining,0);
 assert.equal(s.records.has('opsAudit/balance_invalid'),false);
});

test('withdrawal date is recorded and date-only changes are not ignored',async()=>{
 const s=setup();await s.seed();
 const first=await s.service.changeLifecycle({studentId:'student-a',sourceStudentId:'student-a',status:'withdrawn',withdrawnOn:'2026-01-01'},'owner');
 assert.equal(first.lifecycle.value.withdrawnOn,'2026-01-01');
 const next=await s.service.changeLifecycle({studentId:'student-a',sourceStudentId:'student-a',status:'withdrawn',withdrawnOn:'2026-01-02',expectedUpdatedAt:first.lifecycle.value.updatedAt},'owner');
 assert.equal(next.lifecycle.value.withdrawnOn,'2026-01-02');
 assert.equal(s.records.get('opsAccounts/student-a').remaining,1);
 for(const withdrawnOn of ['bad','2026-02-30','2999-01-01'])await assert.rejects(s.service.changeLifecycle({studentId:'student-a',sourceStudentId:'student-a',status:'withdrawn',withdrawnOn},'owner'));
});
test('pause end date edits preserve balances and use the new expiry',async()=>{
 const s=setup();await s.seed();const today=s.load('model').seoulDay();
 const first=await s.service.changeLifecycle({studentId:'student-a',sourceStudentId:'student-a',status:'paused',until:'2099-01-01',note:'기존 비고'},'owner');
 const result=await s.service.changeLifecycle({studentId:'student-a',sourceStudentId:'student-a',status:'paused',until:today,note:'기존 비고',expectedUpdatedAt:first.lifecycle.value.updatedAt},'owner');
 assert.equal(result.lifecycle.value.until,today);assert.equal(result.lifecycle.value.note,'기존 비고');
 assert.equal(s.load('lifecycle').enrollmentState(result.lifecycle.value,today),'paused');
 assert.equal(s.load('lifecycle').enrollmentState(result.lifecycle.value,'2099-01-02'),'active');
 assert.equal(s.records.get('opsAccounts/student-a').remaining,1);
});

test('current-cycle debt preserves credited lessons through partial and final payment',async()=>{
 const s=setup();await s.seed('student-a',6);s.records.get('opsAccounts/student-a').autoBilling=true;
 const input={studentId:'student-a',cycleStart:s.load('model').seoulDay(),expectedUpdatedAt:s.records.get('opsAccounts/student-a').updatedAt};
 const changes=await s.service.createCurrentCycleInvoice(input,'owner');const inv=changes.invoices[0];
 assert.equal(inv.creditUnits,0);assert.equal(inv.units,8);assert.equal(inv.cycleStart,input.cycleStart);assert.equal(changes.accounts[0].remaining,6);
 assert.equal([...s.records.keys()].some(k=>k.startsWith('opsNotices/')),false);
 await assert.rejects(s.service.createCurrentCycleInvoice(input,'owner'));
 await testPayment(s,{invoiceId:inv.id,requestId:'part',amount:60000,method:'현금'},'owner');
 assert.equal(s.records.get('opsAccounts/student-a').remaining,6);
 const final={invoiceId:inv.id,requestId:'final',amount:100000,method:'현금'};
 await testPayment(s,final,'owner');await testPayment(s,final,'owner');
 assert.equal(s.records.get('opsAccounts/student-a').remaining,6);assert.equal(s.records.get('opsAccounts/student-a').openInvoiceId,null);
 await assert.rejects(s.service.createCurrentCycleInvoice(input,'owner'));
});
test('current-cycle invoice rejects invalid date, stale settings and existing debt',async()=>{
 const s=setup();await s.seed();const a=s.records.get('opsAccounts/student-a');
 for(const patch of [{cycleStart:'2999-01-01'},{cycleStart:'bad'},{expectedUpdatedAt:'stale'}])await assert.rejects(s.service.createCurrentCycleInvoice({studentId:'student-a',cycleStart:s.load('model').seoulDay(),expectedUpdatedAt:a.updatedAt,...patch},'owner'));
 await s.service.createInvoice('student-a','owner');
 await assert.rejects(s.service.createCurrentCycleInvoice({studentId:'student-a',cycleStart:s.load('model').seoulDay(),expectedUpdatedAt:a.updatedAt},'owner'));
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsInvoices/')).length,1);
});

test('course group change preserves enrollment and history; adding a course keeps existing courses',async()=>{
 const s=setup();s.records.set('students/person',{name:'가상',instruments:['피아노','드럼']});
 const id=s.service.enrollmentId('person','피아노');
 await s.service.configure({studentId:id,sourceStudentId:'person',subject:'피아노',planUnits:8,planAmount:160000,remaining:6,phone:'01000001234',phones:['1234']},'owner');
 s.records.set('opsAttendance/history',{studentId:id,units:1});
 const input={sourceStudentId:'person',studentId:id,subject:'피아노',mode:'change',group:'어린이 피아노(1관)',expectedUpdatedAt:''};
 await s.service.manageCourse(input,'owner');
 assert.equal(s.records.get(`opsAccounts/${id}`).remaining,6);assert.equal(s.records.get(`opsAccounts/${id}`).attendanceGroup,'어린이 피아노(1관)');
 assert.deepEqual(s.records.get('opsAttendance/history'),{studentId:id,units:1});
 await assert.rejects(s.service.manageCourse({...input,group:'드럼',expectedUpdatedAt:s.records.get('students/person').courseUpdatedAt},'owner'));
 await s.service.manageCourse({...input,mode:'add',group:'보컬',expectedUpdatedAt:s.records.get('students/person').courseUpdatedAt},'owner');
 assert.deepEqual(s.records.get('students/person').instruments,['피아노','드럼','보컬']);
 assert.equal(s.records.has(`opsAccounts/${s.service.enrollmentId('person','보컬')}`),false);
 await assert.rejects(s.service.manageCourse({...input,group:'어린이 피아노(2관)'},'owner'));
});
test('unconfigured course can move to a campus and keeps its group when configured',async()=>{
 const s=setup();s.records.set('students/person',{name:'가상',instruments:['피아노','드럼']});const id=s.service.enrollmentId('person','피아노');
 await s.service.manageCourse({sourceStudentId:'person',studentId:id,subject:'피아노',mode:'change',group:'어린이 피아노(1관)'},'owner');
 await s.service.configure({studentId:id,sourceStudentId:'person',subject:'피아노',planUnits:8,planAmount:160000,remaining:6,phone:'01000001234',phones:['1234']},'owner');
 assert.equal(s.records.get(`opsAccounts/${id}`).attendanceGroup,'어린이 피아노(1관)');
 assert.deepEqual(s.records.get('students/person').instruments,['피아노','드럼']);
});

test('withdrawing drums leaves piano active; course pause dates and reinstatement are independent',async()=>{
 const s=setup();s.records.set('students/person',{name:'가상',instruments:['피아노','드럼']});
 const piano=s.service.enrollmentId('person','피아노'),drums=s.service.enrollmentId('person','드럼');
 for(const [id,subject] of [[piano,'피아노'],[drums,'드럼']])await s.service.configure({studentId:id,sourceStudentId:'person',subject,planUnits:8,planAmount:160000,remaining:6,phone:'01000001234',phones:['1234']},'owner');
 const withdrawn=await s.service.changeLifecycle({sourceStudentId:'person',studentId:drums,status:'withdrawn'},'owner');
 await s.service.checkIn(piano,'1234','device');await assert.rejects(s.service.checkIn(drums,'1234','device'));
 assert.equal(s.records.get(`opsAccounts/${piano}`).remaining,5);assert.equal(s.records.get(`opsAccounts/${drums}`).remaining,6);
 const paused=await s.service.changeLifecycle({sourceStudentId:'person',studentId:piano,status:'paused',until:s.load('model').seoulDay()},'owner');
 await s.service.changeLifecycle({sourceStudentId:'person',studentId:drums,status:'active',expectedUpdatedAt:withdrawn.lifecycle.value.updatedAt},'owner');
 assert.equal(s.records.get('students/person').courseLifecycles[piano].status,'paused');
 await s.service.checkIn(drums,'1234','device');
 await assert.rejects(s.service.checkIn(piano,'1234','device'));
 await assert.rejects(s.service.changeLifecycle({sourceStudentId:'person',status:'withdrawn'},'owner'));
 await assert.rejects(s.service.changeLifecycle({sourceStudentId:'person',studentId:'stranger',status:'withdrawn'},'owner'));
});
test('legacy whole-student withdrawal is preserved until each course is explicitly restored',async()=>{
 const s=setup();const life={status:'withdrawn',until:'',note:'기존 기록',updatedAt:'2026-09-01T00:00:00Z'};
 s.records.set('students/person',{name:'가상',instruments:['피아노','드럼'],lifecycle:life});
 const piano=s.service.enrollmentId('person','피아노'),drums=s.service.enrollmentId('person','드럼');
 await s.service.changeLifecycle({sourceStudentId:'person',studentId:piano,status:'active',expectedUpdatedAt:life.updatedAt},'owner');
 const owner=s.records.get('students/person'),get=s.load('lifecycle').courseLifecycle;
 assert.equal(get(owner,piano).status,'active');assert.equal(get(owner,drums).status,'withdrawn');assert.deepEqual(owner.lifecycle,life);
});

test('common announcements deduplicate phones and respect per-course lifecycle and missing contacts',async()=>{
 const s=setup();const a=s.load('announcements');
 const students=[{id:'p',name:'학생 · 피아노',phone:'010-0000-1234'},{id:'d',name:'학생 · 드럼',phone:'01000001234',lifecycle:{status:'withdrawn'}},{id:'v',name:'형제 · 보컬',phone:'01000001234'},{id:'bad',name:'연락처 없음',phone:'1234'}];
 const result=a.announcementRecipients(students,[],['p','d','v','bad']);
 assert.equal(result.recipients.length,1);assert.deepEqual(result.recipients[0].ids,['p','v']);assert.equal(result.excluded.length,2);
 assert.throws(()=>a.announcementRecipients(students,[],['forged']));
});
async function announcementSetup(){
 const s=setup();await s.seed('student-a',8);await s.seed('student-b',8);
 const a=s.load('announcements');const service=s.load('announcement-service');
 const input={requestId:'notice-test',title:'가상 휴강 공지',templateCode:a.ANNOUNCEMENT_TEMPLATES[0].code,parameters:{대상:'가상 재원생',기간:'10월 9일',사유:'공휴일',재개일:'10월 10일'},studentIds:['student-a','student-b']};
 return {...s,a,noticeService:service,input};
}
function fakeAnnouncementNhn(t,s,send){
 const original=globalThis.fetch;const env={};for(const k of ['NHN_APP_KEY','NHN_SECRET_KEY','NHN_SENDER_KEY']){env[k]=process.env[k];process.env[k]='test-only';}
 t.after(()=>{globalThis.fetch=original;for(const [k,v] of Object.entries(env)){if(v===undefined)delete process.env[k];else process.env[k]=v;}});
 globalThis.fetch=async(url,init)=>url.includes('/templates/')?Response.json({header:{isSuccessful:true},templates:{templateCode:s.input.templateCode,templateContent:s.a.ANNOUNCEMENT_TEMPLATES[0].content,status:'TSC03',templateMessageType:'BA',templateEmphasizeType:'NONE',buttons:[]}}):send(url,init);
}
test('announcement drafts send nothing; owner confirmation sends once with immutable content and no SMS fallback',async t=>{
 const s=await announcementSetup();let sends=0;
 fakeAnnouncementNhn(t,s,async(url,init)=>{sends++;const body=JSON.parse(init.body);assert.equal(body.recipientList.length,1);assert.equal(body.recipientList[0].resendParameter.isResend,false);assert.equal(body.recipientList[0].templateParameter.사유,'공휴일');assert.ok(init.headers['X-NC-API-IDEMPOTENCY-KEY']);return Response.json({header:{isSuccessful:true},message:{requestId:'nhn-test',sendResults:[{recipientNo:'01000001234',resultCode:0}]}});});
 const draft=await s.noticeService.saveAnnouncement(s.input,'owner');assert.equal(sends,0);
 assert.equal((await s.noticeService.saveAnnouncement(s.input,'owner')).id,draft.id);
 await assert.rejects(s.noticeService.saveAnnouncement({...s.input,title:'changed'},'owner'));
 await assert.rejects(s.noticeService.sendAnnouncement({id:draft.id},'owner'));
 await Promise.all([s.noticeService.sendAnnouncement({id:draft.id,confirmed:true},'owner'),s.noticeService.sendAnnouncement({id:draft.id,confirmed:true},'owner')]);
 assert.equal(sends,1);assert.equal((await s.noticeService.getAnnouncement(draft.id)).status,'submitted');
 assert.equal(s.records.get('opsAccounts/student-a').remaining,8);
 await s.noticeService.sendAnnouncement({id:draft.id,confirmed:true},'owner');assert.equal(sends,1);
});
test('unapproved templates, altered contacts, stale drafts and arbitrary template codes cannot send',async t=>{
 const s=await announcementSetup();let sends=0;fakeAnnouncementNhn(t,s,async()=>{sends++;throw Error('must not send');});
 const draft=await s.noticeService.saveAnnouncement(s.input,'owner');
 const old=s.records.get('opsAccounts/student-a');s.records.set('opsAccounts/student-a',{...old,phone:'01000005678'});
 await assert.rejects(s.noticeService.sendAnnouncement({id:draft.id,confirmed:true},'owner'),/연락처/);
 s.records.set('opsAccounts/student-a',old);
 const originalFetch=globalThis.fetch;globalThis.fetch=async()=>Response.json({header:{isSuccessful:true},templates:{status:'TSC02'}});
 await assert.rejects(s.noticeService.sendAnnouncement({id:draft.id,confirmed:true},'owner'),/승인/);
 globalThis.fetch=originalFetch;s.records.get(`opsAnnouncements/${draft.id}`).createdAt='2020-01-01T00:00:00Z';
 await assert.rejects(s.noticeService.sendAnnouncement({id:draft.id,confirmed:true},'owner'),/하루/);
 await assert.rejects(s.noticeService.saveAnnouncement({...s.input,templateCode:'FEEDBACK_LOG_V2'},'owner'));
 assert.equal(sends,0);
});
test('ambiguous announcement responses remain unknown and never auto retry',async t=>{
 const s=await announcementSetup();let sends=0;fakeAnnouncementNhn(t,s,async()=>{sends++;return Response.json({header:{isSuccessful:true}});});
 const draft=await s.noticeService.saveAnnouncement(s.input,'owner');
 assert.equal((await s.noticeService.sendAnnouncement({id:draft.id,confirmed:true},'owner')).status,'unknown');
 await s.noticeService.sendAnnouncement({id:draft.id,confirmed:true},'owner');assert.equal(sends,1);
});
test('announcement delivery lookup distinguishes provider acceptance from delivered and failed recipients',async t=>{
 const s=await announcementSetup();let sends=0;
 s.records.get('opsAccounts/student-b').phone='01000005678';
 fakeAnnouncementNhn(t,s,async(url,init)=>{
  if(init.method==='POST'){sends++;return Response.json({header:{isSuccessful:true},message:{requestId:'nhn-test',sendResults:[{recipientNo:'01000001234',resultCode:0},{recipientNo:'01000005678',resultCode:0}]}});}
  return Response.json({header:{isSuccessful:true},messageSearchResultResponse:{messages:[{recipientNo:'01000001234',messageStatus:'COMPLETED',resultCode:'MRC01'},{recipientNo:'01000005678',messageStatus:'FAILED',resultCode:'MRC02'}]}});
 });
 const draft=await s.noticeService.saveAnnouncement(s.input,'owner');await s.noticeService.sendAnnouncement({id:draft.id,confirmed:true},'owner');
 const result=await s.noticeService.refreshAnnouncement(draft.id);assert.equal(result.status,'partial');assert.deepEqual(result.recipients.map(r=>r.status),['delivered','failed']);assert.equal(sends,1);
});

test('effective-dated weekday changes preserve history, scheduled changes and one-off moves',()=>{
 const {changeSchedule,plannedLesson,ruleOn,moveLesson}=setup().load('schedule');
 const today='2026-09-30';
 let s=changeSchedule(undefined,{start:'2026-10-01',weekdays:[2,4]},'a',today);
 assert.deepEqual(ruleOn(s,'2026-10-06').weekdays,[2,4]);
 assert.ok(plannedLesson(s,'2026-10-01'));assert.equal(plannedLesson(s,'2026-10-02'),null);
 s=moveLesson(s,{from:'2026-10-01',to:'2026-10-02',expectedUpdatedAt:'a'},[],'b',today);
 assert.equal(plannedLesson(s,'2026-10-01'),null);assert.equal(plannedLesson(s,'2026-10-02').origin,'2026-10-01');
 s=changeSchedule(s,{start:'2026-10-12',weekdays:[1,3,5],expectedUpdatedAt:'b'},'c',today);
 s=changeSchedule(s,{start:'2026-11-01',weekdays:[2,4],expectedUpdatedAt:'c'},'d',today);
 assert.deepEqual(ruleOn(s,'2026-10-08').weekdays,[2,4]);assert.deepEqual(ruleOn(s,'2026-10-15').weekdays,[1,3,5]);assert.deepEqual(ruleOn(s,'2026-11-03').weekdays,[2,4]);
 assert.equal(plannedLesson(s,'2026-10-02').origin,'2026-10-01');
 s=changeSchedule(s,{start:'2026-10-12',remove:true,expectedUpdatedAt:'d'},'e',today);
 assert.deepEqual(ruleOn(s,'2026-10-15').weekdays,[2,4]);assert.deepEqual(ruleOn(s,'2026-11-03').weekdays,[2,4]);
 s=moveLesson(s,{from:'2026-10-02',to:'2026-10-01',expectedUpdatedAt:'e'},[],'f',today);
 assert.equal(s.moves.length,0);assert.equal(plannedLesson(s,'2026-10-01').moved,false);
 assert.deepEqual(ruleOn(changeSchedule(s,{start:'2026-09-01',weekdays:[1],expectedUpdatedAt:'f'},'x',today),'2026-09-20').weekdays,[1]);
 assert.throws(()=>changeSchedule(s,{start:'2026-10-01',weekdays:[7],expectedUpdatedAt:'f'},'x',today),/요일/);
 assert.throws(()=>changeSchedule(s,{start:'2026-10-01',weekdays:[1],expectedUpdatedAt:'old'},'x',today),/변경/);
});
test('moving planned lessons rejects occupied, attended, unavailable or stale dates without changing the schedule',()=>{
 const {changeSchedule,moveLesson}=setup().load('schedule'),today='2026-09-30';
 const old=changeSchedule(undefined,{start:'2026-10-01',weekdays:[2,4]},'a',today);
 const input={from:'2026-10-01',to:'2026-10-02',expectedUpdatedAt:'a'};
 for(const patch of [{to:'2026-10-06'},{from:'2026-10-03'},{to:'2026-09-29'},{to:'2026-10-01'},{expectedUpdatedAt:'stale'}])assert.throws(()=>moveLesson(old,{...input,...patch},[],'b',today));
 assert.throws(()=>moveLesson(old,input,[{day:input.from,status:'present',units:1}],'b',today),/출석/);
 assert.throws(()=>moveLesson(old,input,[{day:input.to,status:'travel',units:0}],'b',today),/여행/);
 const next=moveLesson(old,input,[{day:input.from,status:'travel',units:0}],'b',today);
 assert.equal(next.moves.length,1);assert.equal(old.moves.length,0);
});
test('schedule service is course-scoped, audited, concurrency-safe and preserved by tuition configuration',async()=>{
 const s=setup();await s.seed('piano',8);await s.seed('drums',4);
 const {seoulDay}=s.load('model');const start='2999-01-01';
 await s.service.saveSchedule({action:'saveSchedule',studentId:'piano',start,weekdays:[0,1,2,3,4,5,6]},'owner');
 let a=s.records.get('opsAccounts/piano');const revision=a.schedule.updatedAt;
 assert.equal(a.remaining,8);assert.equal(a.planUnits,8);assert.equal(a.planAmount,160000);assert.equal(s.records.get('opsAccounts/drums').schedule,undefined);
 const move={action:'moveLesson',studentId:'piano',from:start,to:seoulDay(),expectedUpdatedAt:revision};
 const results=await Promise.allSettled([s.service.saveSchedule(move,'owner'),s.service.saveSchedule(move,'owner')]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 a=s.records.get('opsAccounts/piano');assert.equal(a.schedule.moves.length,1);
 assert.equal([...s.records.keys()].filter(k=>/^ops(Attendance|Invoices|Payments|Notices)\//.test(k)).length,0);
 const schedule=structuredClone(a.schedule);
 await s.service.configure({studentId:'piano',planUnits:8,planAmount:160000,remaining:99,phone:'01000001234',phones:['1234']},'owner');
 assert.deepEqual(s.records.get('opsAccounts/piano').schedule,schedule);assert.equal(s.records.get('opsAccounts/piano').remaining,8);
 const changes={accounts:[s.records.get('opsAccounts/piano')]};
 const applied=s.load('snapshot-changes').applySnapshotChanges({day:'2026-10-01',accounts:[],students:[],attendance:[],invoices:[]},changes);
 assert.deepEqual(applied.accounts[0].schedule,schedule);
 assert.equal([...s.records.values()].filter(v=>['lesson-schedule','move-lesson'].includes(v.action)).length,2);
});
test('returning an individually moved lesson after changing weekdays preserves the lesson',()=>{
 const {changeSchedule,moveLesson,plannedLesson}=setup().load('schedule'),today='2026-09-30';
 let s=changeSchedule(undefined,{start:'2026-10-01',weekdays:[4]},'a',today);
 s=moveLesson(s,{from:'2026-10-01',to:'2026-10-02',expectedUpdatedAt:'a'},[],'b',today);
 s=changeSchedule(s,{start:'2026-10-01',weekdays:[1],expectedUpdatedAt:'b'},'c',today);
 s=moveLesson(s,{from:'2026-10-02',to:'2026-10-01',expectedUpdatedAt:'c'},[],'d',today);
 assert.ok(plannedLesson(s,'2026-10-01'));assert.equal(plannedLesson(s,'2026-10-02'),null);
});

test('balance review detects missing imported lessons without double deducting live attendance or prepaid credits',()=>{
 const {reviewBalance}=setup().load('balance-review');
 const a={id:'p',name:'피아노',planUnits:12,remaining:15,openingAsOf:'2026-09-21',importId:'i',updatedAt:'u'};
 const source={id:'i',asOf:'2026-09-21',attendanceAsOf:'2026-09-23',attendanceCutoffs:{'2026-09':'2026-09-23'},remainingCandidate:4,planUnits:12,history:[{cells:[{day:'2026-09-19',value:'8',color:''},{day:'2026-09-23',value:'9',color:''}]}]};
 const audits=[{id:'a',studentId:'p',action:'import-opening-balance',at:'2026-09-21T00:00:00Z',detail:{remaining:4,asOf:'2026-09-21'}},{id:'b',studentId:'p',action:'payment',at:'2026-09-24T00:00:00Z',detail:{complete:true,invoiceId:'invoice'}},{id:'c',studentId:'p',action:'check-in',at:'2026-09-29T00:00:00Z',detail:{units:1,remaining:15}}];
 const records=[{studentId:'p',day:'2026-09-29',units:1,status:'present'}],invoices=[{id:'invoice',studentId:'p',units:12,status:'paid'}];
 let r=reviewBalance(a,source,audits,records,invoices);assert.equal(r.status,'correct');assert.equal(r.expected,14);assert.deepEqual(r.missingDays,['2026-09-23']);
 // A live record on the imported date is already included in the audit deductions.
 r=reviewBalance(a,source,audits,[{...records[0],day:'2026-09-23'}],invoices);assert.equal(r.status,'verified');assert.equal(r.expected,15);
});
test('balance review preserves explicit corrections and refuses ambiguous gaps, renewals and changed plans',()=>{
 const {reviewBalance}=setup().load('balance-review');
 const a={id:'p',name:'학생',planUnits:12,remaining:4,openingAsOf:'2026-09-21',importId:'i',updatedAt:'u'};
 const source={id:'i',asOf:'2026-09-23',remainingCandidate:4,planUnits:12,history:[{cells:[{day:'2026-09-19',value:'8',color:''},{day:'2026-09-23',value:'9',color:''}]}]};
 const audit={id:'a',studentId:'p',action:'import-opening-balance',at:'2026-09-21T00:00:00Z',detail:{remaining:4,asOf:'2026-09-21'}};
 const corrected={id:'b',studentId:'p',action:'correct-remaining',at:'2026-09-29T00:00:00Z',detail:{before:4,after:20,note:'원장 확인'}};
 const r=reviewBalance({...a,remaining:20},source,[audit,corrected],[],[]);assert.equal(r.status,'confirmed');assert.equal(r.expected,20);
 for(const value of ['1','11','보강','8']){const other=structuredClone(source);other.history[0].cells[1].value=value;assert.equal(reviewBalance(a,other,[audit],[],[]).status,'review');}
 assert.equal(reviewBalance({...a,planUnits:8},source,[audit],[],[]).status,'review');
 assert.equal(reviewBalance(a,source,[audit],[{studentId:'p',day:'2026-09-23',units:0,status:'cancelled'}],[]).status,'review');
 assert.equal(reviewBalance({...a,remaining:3},source,[audit],[],[]).status,'review');
});
test('reconciliation rechecks evidence atomically and cannot apply the same missing lesson twice',async()=>{
 const s=setup();await s.seed('p',4);
 const a=s.records.get('opsAccounts/p');Object.assign(a,{planUnits:12,openingAsOf:'2026-09-21',importId:'i'});
 s.records.set('opsAudit/opening',{studentId:'p',action:'import-opening-balance',at:'2026-09-21T00:00:00Z',detail:{remaining:4,asOf:'2026-09-21'}});
 // Remove seed configure audit so the fixture starts at its real opening event.
 for(const [k,v] of s.records)if(k.startsWith('opsAudit/')&&v.action==='configure')s.records.delete(k);
 const source={asOf:'2026-09-23',remainingCandidate:4,planUnits:12,attendanceRevision:1,history:[{cells:[{day:'2026-09-19',value:'8',color:''},{day:'2026-09-23',value:'9',color:''}]}]};s.records.set('opsImports/i',source);
 const report=()=>s.load('balance-review').reviewBalance(s.records.get('opsAccounts/p'),{...s.records.get('opsImports/i'),id:'i'},[...s.records].filter(([k])=>k.startsWith('opsAudit/')).map(([k,v])=>({...v,id:k.split('/')[1]})),[],[]);
 const r=report(),input={studentId:'p',remaining:3,expectedRemaining:4,expectedUpdatedAt:a.updatedAt,requestId:'reconcile-1',reconciliationFingerprint:r.fingerprint,note:r.reason};
 assert.equal(r.status,'correct');
 s.records.get('opsImports/i').attendanceRevision=2;
 await assert.rejects(s.service.correctRemaining(input,'owner'),/근거가 변경/);
 input.reconciliationFingerprint=report().fingerprint;
 await s.service.correctRemaining(input,'owner');await s.service.correctRemaining(input,'owner');
 assert.equal(s.records.get('opsAccounts/p').remaining,3);assert.equal(report().status,'confirmed');
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsNotices/')||k.startsWith('opsAttendance/')).length,0);
});
test('balance review uses archived opening history for late entries before the import cutoff and paid renewal cycles',()=>{
 const {reviewBalance}=setup().load('balance-review');
 const cell=(day,n)=>({day,value:String(n),color:'FF000000'});
 const source={id:'i',asOf:'2026-09-21',attendanceCutoffs:{'2026-09':'2026-09-23'},remainingCandidate:1,planUnits:12,openingHistory:[{cells:[cell('2026-09-18',11)]}],history:[{cells:[cell('2026-09-18',11),cell('2026-09-21',12),cell('2026-09-23',1)]}]};
 const a={id:'p',name:'학생',planUnits:12,remaining:12,openingAsOf:'2026-09-21',importId:'i',updatedAt:'u'};
 const audits=[{id:'a',studentId:'p',action:'import-opening-balance',at:'2026-09-21T00:00:00Z',detail:{remaining:1,asOf:'2026-09-21'}},{id:'b',studentId:'p',action:'check-in',at:'2026-09-28T00:00:00Z',detail:{units:1,remaining:0}},{id:'c',studentId:'p',action:'payment',at:'2026-09-30T00:00:00Z',detail:{complete:true,invoiceId:'paid'}}];
 const records=[{studentId:'p',day:'2026-09-28',units:1,status:'present'}];
 const r=reviewBalance(a,source,audits,records,[{id:'paid',studentId:'p',status:'paid',units:12}]);
 assert.equal(r.status,'correct');assert.equal(r.expected,10);assert.deepEqual(r.missingDays,['2026-09-21','2026-09-23']);
 const noPayment=reviewBalance({...a,remaining:0},source,audits.slice(0,2),records,[]);assert.equal(noPayment.status,'review');
 const single={...source,planUnits:8,remainingCandidate:5,openingHistory:[{cells:[cell('2026-09-19',3)]}],history:[{cells:[cell('2026-09-19',3),cell('2026-09-21',4)]}]};
 const b={...a,planUnits:8,remaining:5};const events=[{...audits[0],detail:{remaining:5,asOf:'2026-09-21'}}];
 assert.equal(reviewBalance(b,single,events,[],[]).expected,4);
});

test('all matched imports resolve kiosk groups without a balance importId, with course and student isolation',async()=>{
 const s=setup();await s.seed('student-a',6);await s.seed('student-b',7);
 Object.assign(s.records.get('students/student-a'),{instruments:['피아노','드럼']});
 Object.assign(s.records.get('opsAccounts/student-a'),{subject:'피아노',name:'가상 학생 · 피아노'});
 const source={matchedStudentId:'student-a',subject:'어린이 피아노',asOf:'2026-09-23',history:[{section:'피아노(어린이)',cells:[{day:'2026-09-01'}]}]};
 s.records.set('opsImports/unlinked',source);
 s.records.set('opsImports/sibling',{...source,matchedStudentId:'student-b',history:[{section:'피아노(어린이)2관',cells:[{day:'2026-09-01'}]}]});
 const {courseGroup,checkInName}=s.load('course-label');
 const owner=s.records.get('students/student-a'),account=s.records.get('opsAccounts/student-a');
 assert.equal(courseGroup(account,owner,[source]),'어린이 피아노(1관)');
 assert.equal(checkInName({...account,subject:'드럼'},owner,[source]),'가상 학생 · 드럼');
 const lookup=await (await s.checkInPost({action:'lookup',digits:'1234'})).json();
 assert.equal(lookup.matches.find(m=>m.id==='student-a').name,'가상 학생 · 어린이 피아노 (1관)');
 const result=await s.service.checkIn('student-a','1234','device');
 assert.equal(result.name,'가상 학생 · 어린이 피아노 (1관)');
 assert.equal((await s.service.checkIn('student-a','1234','device')).name,result.name);
 assert.equal(s.records.get('opsAccounts/student-a').remaining,5);
 assert.equal(s.records.get('opsAccounts/student-b').remaining,7);
 owner.operationsCourseGroups={피아노:'어린이 피아노(2관)'};
 assert.equal((await s.service.checkIn('student-a','1234','device')).name,'가상 학생 · 어린이 피아노 (2관)');
 assert.equal(s.records.get('opsAccounts/student-a').remaining,5);
});
test('conflicting import campuses remain unresolved and explicit manager assignments win',()=>{
 const s=setup(),{courseGroup,checkInName}=s.load('course-label');
 const account={subject:'피아노',name:'가상 학생 · 피아노'},owner={instruments:['피아노']};
 const source=section=>({subject:'어린이 피아노',asOf:'2026-09-23',history:[{section,cells:[{day:'2026-09-01'}]}]});
 const sources=[source('피아노(어린이)'),source('피아노(어린이)2관')];
 assert.equal(courseGroup(account,owner,sources),undefined);
 assert.equal(checkInName(account,owner,sources),'가상 학생 · 피아노 · 반 확인 필요');
 assert.equal(checkInName(account,{...owner,operationsCourseGroups:{피아노:'어린이 피아노(1관)'}},sources),'가상 학생 · 어린이 피아노 (1관)');
 assert.equal(courseGroup(account,{instruments:['피아노','어린이 피아노']},[sources[0]]),undefined);
});

test('unpaid invoice can change from 170000/8 to 230000/12 without duplicating an already reflected balance',async()=>{
 const s=setup();await s.seed('student-a',11);
 const account=s.records.get('opsAccounts/student-a');Object.assign(account,{planUnits:12,planAmount:230000});
 await s.service.createInvoice('student-a','owner');const id=account.openInvoiceId||s.records.get('opsAccounts/student-a').openInvoiceId;
 Object.assign(s.records.get(`opsInvoices/${id}`),{units:8,amount:170000});
 const before=structuredClone(s.records.get('opsAccounts/student-a')),cycleStart=s.load('model').seoulDay();
 await s.service.editInvoice({invoiceId:id,units:12,amount:230000,kind:'current',cycleStart,expectedUpdatedAt:'',note:'콩쿨반 전환'},'owner');
 const invoice=s.records.get(`opsInvoices/${id}`);
 assert.equal(invoice.amount,230000);assert.equal(invoice.units,12);assert.equal(invoice.creditUnits,0);assert.equal(invoice.cycleStart,cycleStart);
 assert.deepEqual(s.records.get('opsAccounts/student-a'),before);
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsPayments/')||k.startsWith('opsNotices/')).length,0);
 const audit=[...s.records.values()].find(v=>v.action==='edit-invoice');assert.equal(audit.detail.before.amount,170000);assert.equal(audit.detail.after.amount,230000);
 await assert.rejects(testPayment(s,{invoiceId:id,requestId:'stale',expectedInvoiceUpdatedAt:'',amount:170000,method:'카드'},'owner'),/청구 내용이 변경/);
 const payment={invoiceId:id,requestId:'new-payment',amount:230000,method:'카드',expectedInvoiceUpdatedAt:invoice.updatedAt};
 await testPayment(s,payment,'owner');await testPayment(s,payment,'owner');
 assert.equal(s.records.get('opsAccounts/student-a').remaining,11);
 assert.equal(s.records.get(`opsInvoices/${id}`).status,'paid');
 await assert.rejects(s.service.createCurrentCycleInvoice({studentId:'student-a',cycleStart,expectedUpdatedAt:s.records.get('opsAccounts/student-a').updatedAt},'owner'),/이미 있습니다/);
});
test('editing a new-pass invoice credits only its revised units and rejects stale edits or partial payments',async()=>{
 const s=setup();await s.seed('student-a',0);await s.service.createInvoice('student-a','owner');
 Object.assign(s.records.get('opsAccounts/student-a'),{planUnits:12,planAmount:230000});
 const id=s.records.get('opsAccounts/student-a').openInvoiceId;
 const input={invoiceId:id,units:12,amount:230000,kind:'next',expectedUpdatedAt:''};
 await s.service.editInvoice(input,'owner');const invoice=s.records.get(`opsInvoices/${id}`);
 assert.equal(invoice.creditUnits,0);
 await assert.rejects(s.service.editInvoice({...input,amount:240000},'owner'),/변경/);
 await testPayment(s,{invoiceId:id,requestId:'part-edit',amount:100000,method:'현금',expectedInvoiceUpdatedAt:invoice.updatedAt},'owner');
 await assert.rejects(s.service.editInvoice({...input,expectedUpdatedAt:invoice.updatedAt},'owner'),/수납하지 않은/);
 await testPayment(s,{invoiceId:id,requestId:'rest-edit',amount:130000,method:'현금',expectedInvoiceUpdatedAt:s.records.get(`opsInvoices/${id}`).updatedAt},'owner');
 assert.equal(s.records.get('opsAccounts/student-a').remaining,0);
});
test('invoice edits update unsent billing amounts without sending and reject uncertain delivery or invalid input',async()=>{
 const s=setup();await s.seed();await s.service.createInvoice('student-a','owner');
 Object.assign(s.records.get('opsAccounts/student-a'),{planUnits:12,planAmount:230000});
 const id=s.records.get('opsAccounts/student-a').openInvoiceId;
 const input={invoiceId:id,units:12,amount:230000,kind:'next',expectedUpdatedAt:''};
 const noticeId=`opsNotices/billing_${id}`;
 s.records.set(noticeId,{status:'blocked',parameters:{amount:'160000',lesson_count:'8',student_name:'가상 학생'}});
 await s.service.editInvoice(input,'owner');assert.equal(s.records.get(noticeId).status,'blocked');assert.equal(s.records.get(noticeId).parameters.amount,'230000');assert.equal(s.records.get(noticeId).parameters.lesson_count,'12');
 const revision=s.records.get(`opsInvoices/${id}`).updatedAt;
 for(const status of ['processing','submitted','unknown','failed']){
  s.records.get(noticeId).status=status;
  await assert.rejects(s.service.editInvoice({...input,expectedUpdatedAt:revision},'owner'),/발송 결과/);
 }
 for(const patch of [{amount:0},{units:-1},{kind:'bad'},{kind:'current',cycleStart:'bad'},{kind:'current',cycleStart:'2999-01-01'}])await assert.rejects(s.service.editInvoice({...input,...patch,expectedUpdatedAt:revision},'owner'));
 assert.equal(s.records.get(`opsInvoices/${id}`).amount,230000);
});
test('a payment racing an invoice edit cannot settle using obsolete terms',async()=>{
 const s=setup();await s.seed('student-a',0);await s.service.createInvoice('student-a','owner');Object.assign(s.records.get('opsAccounts/student-a'),{planUnits:12,planAmount:230000});const id=s.records.get('opsAccounts/student-a').openInvoiceId;
 const results=await Promise.allSettled([
  s.service.editInvoice({invoiceId:id,units:12,amount:230000,kind:'next',expectedUpdatedAt:''},'owner'),
  testPayment(s,{invoiceId:id,requestId:'racing-payment',amount:160000,method:'현금'},'owner'),
 ]);
 assert.equal(results[0].status,'fulfilled');assert.equal(results[1].status,'rejected');
 assert.equal(s.records.get(`opsInvoices/${id}`).paid,0);assert.equal(s.records.get('opsAccounts/student-a').remaining,0);
});

test('monthly attendance restores imported status colors without dimming normal lessons',()=>{
 const {legacyAttendanceAppearance: appearance}=setup().load('attendance-appearance');
 const row=(color,value='3')=>({studentId:'p',day:'2026-09-30',value,color});
 assert.equal(appearance(row('FF000000')).tone,'present');
 assert.equal(appearance(row('')).tone,'present');
 for(const color of ['FFCCCCCC','FFD9D9D9','FFB7B7B7'])assert.equal(appearance(row(color)).tone,'absent');
 assert.equal(appearance(row('FFFF9900')).tone,'makeup');
 for(const color of ['FFFF00FF','FF9900FF'])assert.equal(appearance(row(color)).tone,'payment-due');
 assert.equal(appearance(row('','결석')).tone,'absent');
 assert.equal(appearance(row('','보강')).tone,'makeup');
});
test('monthly payment color excludes completed passes and clears when settled',()=>{
 const {attendancePaymentDue: due}=setup().load('attendance-appearance');
 const a={remaining:-2};
 const inv={status:'open',amount:230000,paid:0,createdAt:'2026-09-28T15:30:00Z'};
 const row=(day,status='present',units=1)=>({day,status,units});
 assert.equal(due(row('2026-09-28'),a,inv),false);
 assert.equal(due(row('2026-09-29'),a,inv),false); // Last paid lesson, in Seoul time.
 assert.equal(due(row('2026-09-30'),a,inv),true);
 assert.equal(due(row('2026-09-30'),{remaining:3},inv),false); // Advance renewal.
 assert.equal(due(row('2026-09-30'),a,{...inv,paid:100000}),true);
 assert.equal(due(row('2026-09-30'),a,{...inv,status:'paid',paid:230000}),false);
 assert.equal(due(row('2026-09-30'),a,{...inv,status:'cancelled'}),false);
 const current={...inv,creditUnits:0,cycleStart:'2026-09-30'};
 assert.equal(due(row('2026-09-29'),{remaining:11},current),false);
 assert.equal(due(row('2026-09-30'),{remaining:11},current),true);
 assert.equal(due(row('2026-09-30','makeup'),{remaining:11},current),true);
 for(const status of ['absent','late_cancel','sick','travel','cancelled'])assert.equal(due(row('2026-09-30',status),a,current),false);
 assert.equal(due(row('2026-09-30','makeup',0),a,current),false);
 assert.equal(due(row('2026-09-30'),a,undefined),false);
});

test('paid first lessons are pink while unpaid first lessons stay purple',()=>{
 const {paidFirstLesson:first,importedAttendanceAppearance:appearance}=setup().load('attendance-appearance');
 assert.equal(first('1','present',false),false);
 assert.equal(first('1','present',false,true),true);
 assert.equal(first('8·1','present',false,true),true);
 assert.equal(first('1','makeup',false,true),false);
 assert.equal(first('1','present',true),false);
 assert.equal(first('11','present',false),false);
 assert.equal(first(undefined,'present',false),false);
 for(const status of ['absent','late_cancel','cancelled','travel','sick'])assert.equal(first('1',status,false),false);
 const row={studentId:'p',day:'2026-09-15',value:'1.0',color:'FFFF00FF'};
 const inv={status:'open',amount:230000,paid:100000,cycleStart:'2026-09-15',createdAt:'2026-09-15T00:00:00Z'};
 assert.equal(appearance(row,{remaining:11},inv).tone,'payment-due');
 assert.equal(appearance(row,{remaining:11},{...inv,status:'paid',paid:230000},true).tone,'paid-first');
 assert.equal(appearance(row,{remaining:11},undefined).tone,'payment-due');
 assert.equal(appearance(row,{remaining:11},{...inv,cycleStart:'2026-09-30'}).tone,'payment-due');
 assert.equal(appearance({...row,color:'FFD9D9D9'},{remaining:11},inv).tone,'absent');
 assert.equal(appearance({...row,value:'2',color:'FFFF9900'},{remaining:11},undefined).tone,'makeup');
});

test('October forecasts follow weekday rules and academy operating exceptions without changing balances',()=>{
 const {attendanceForecast:forecast}=setup().load('attendance-forecast');
 const schedule={rules:[{start:'2026-10-01',weekdays:[1,3,5,6]}],moves:[],updatedAt:'a'};
 const a={id:'p',active:true,planUnits:8,remaining:2,schedule};
 const dates=Array.from({length:31},(_,i)=>`2026-10-${String(i+1).padStart(2,'0')}`);
 const context={positions:{p:6},cycleStarts:[]};
 const before=structuredClone(a);
 const result=forecast([a],[],[],context,dates,'2026-09-30');
 assert.equal(result.get('p_2026-10-02'),'7');
 assert.equal(result.get('p_2026-10-03'),'8');
 assert.equal(result.has('p_2026-10-05'),false);
 assert.equal(result.get('p_2026-10-07'),'1');
 assert.equal(result.has('p_2026-10-09'),false);
 assert.equal(result.get('p_2026-10-10'),'2');
 assert.deepEqual(a,before);assert.deepEqual(context.positions,{p:6});
 assert.equal(forecast([{...a,schedule:undefined}],[],[],context,dates,'2026-09-30').size,0);
 assert.equal(forecast([{...a,active:false}],[],[],context,dates,'2026-09-30').size,0);
 const changed={...a,schedule:{...schedule,rules:[schedule.rules[0],{start:'2026-10-12',weekdays:[2,4]}],moves:[{from:'2026-10-02',to:'2026-10-01'}]}};
 const moved=forecast([changed],[],[],context,dates,'2026-09-30');
 assert.equal(moved.get('p_2026-10-01'),'7');assert.equal(moved.has('p_2026-10-02'),false);
 assert.equal(moved.has('p_2026-10-12'),false);assert.equal(moved.has('p_2026-10-13'),true);
});
test('actual attendance replaces forecasts and later forecasts use real deductions, leave, and renewal dates',()=>{
 const s=setup(),{attendanceForecast:forecast}=s.load('attendance-forecast'),{attendanceSequence:sequence}=s.load('attendance-sequence');
 const a={id:'p',active:true,planUnits:8,remaining:2,schedule:{rules:[{start:'2026-10-01',weekdays:[1,3,5,6]}],moves:[]}};
 const dates=Array.from({length:15},(_,i)=>`2026-10-${String(i+1).padStart(2,'0')}`),context={positions:{p:6},cycleStarts:[]};
 const row=(day,units,status)=>({studentId:'p',day,units,status});
 const records=[row('2026-10-02',2,'present'),row('2026-10-03',0,'absent'),row('2026-10-07',0,'travel')];
 const result=forecast([a],records,[],context,dates,'2026-10-02');
 for(const r of records)assert.equal(result.has(`p_${r.day}`),false);
 assert.equal(sequence([a],records,[],context).labels.get('p_2026-10-02'),'7·8');
 assert.equal(result.get('p_2026-10-10'),'3');
 // Unrecorded past lessons are never counted as if the student attended.
 assert.equal(forecast([a],[],[],context,dates,'2026-10-10').get('p_2026-10-10'),'7');
 const renewed=forecast([a],records,[],{...context,cycleStarts:[{studentId:'p',day:'2026-10-12'}]},dates,'2026-10-02');
 assert.equal(renewed.get('p_2026-10-12'),'1');
 const imported=forecast([a],[],[{studentId:'p',day:'2026-10-02',value:'4',color:''}],context,dates,'2026-10-02');
 assert.equal(imported.has('p_2026-10-02'),false);assert.equal(imported.get('p_2026-10-03'),'5');
});
test('academy closure suppresses even moved lessons and rejects new moves to closed days',()=>{
 const {plannedLesson,moveLesson}=setup().load('schedule');
 const schedule={rules:[{start:'2026-10-01',weekdays:[1,4,6]}],moves:[],updatedAt:'a'};
 assert.ok(plannedLesson(schedule,'2026-10-03'));
 assert.equal(plannedLesson(schedule,'2026-10-05'),null);
 assert.equal(plannedLesson({...schedule,moves:[{from:'2026-10-01',to:'2026-10-05'}]},'2026-10-05'),null);
 assert.throws(()=>moveLesson(schedule,{from:'2026-10-01',to:'2026-10-05',expectedUpdatedAt:'a'},[],'b','2026-09-30'),/휴원/);
});

test('roster and monthly summaries retain current weekdays when viewing a month before setup', () => {
 const {scheduleSummary,plannedLesson}=setup().load('schedule');
 const schedule={rules:[{start:'2026-09-30',weekdays:[2,4]}],moves:[],updatedAt:'a'};
 assert.deepEqual(scheduleSummary(schedule,'2026-10-01'),{label:'주 2회 · 화·목',upcoming:[]});
 // Showing current weekdays must not backfill earlier calendar cells.
 assert.equal(plannedLesson(schedule,'2026-09-29'),null);
 assert.ok(plannedLesson(schedule,'2026-10-01'));
 const future={...schedule,rules:[{start:'2026-10-12',weekdays:[1,3,5]},...schedule.rules]};
 assert.deepEqual(scheduleSummary(future,'2026-10-01'),{label:'주 2회 · 화·목',upcoming:[{start:'2026-10-12',label:'주 3회 · 월·수·금'}]});
 assert.equal(scheduleSummary(future,'2026-10-12').label,'주 3회 · 월·수·금');
 assert.deepEqual(scheduleSummary({rules:[{start:'2026-10-12',weekdays:[2,4]}],moves:[]},'2026-10-01'),{label:'적용 예정',upcoming:[{start:'2026-10-12',label:'주 2회 · 화·목'}]});
 assert.equal(scheduleSummary(undefined,'2026-10-01').label,'요일 설정');
 assert.equal(scheduleSummary({...schedule,rules:[{start:'2026-09-30',weekdays:[]}]},'2026-10-01').label,'정규 수업 없음');
});

test('weekday edits from either list update only that course in the shared snapshot', () => {
 const s=setup(),{applySnapshotChanges,reconcileSnapshot}=s.load('snapshot-changes');
 const piano={id:'piano',schedule:{rules:[{start:'2026-09-30',weekdays:[2,4]}],moves:[],updatedAt:'a'}};
 const drums={id:'drums',schedule:{rules:[{start:'2026-09-30',weekdays:[3]}],moves:[],updatedAt:'b'}};
 const snapshot={day:'2026-09-01',accounts:[piano,drums],students:[],attendance:[],invoices:[]};
 const changed={...piano,schedule:{...piano.schedule,rules:[...piano.schedule.rules,{start:'2026-10-01',weekdays:[1,3,5]}],updatedAt:'c'}};
 const next=applySnapshotChanges(snapshot,{accounts:[changed]});
 assert.equal(next.accounts.find(a=>a.id==='piano').schedule,changed.schedule);
 assert.equal(next.accounts.find(a=>a.id==='drums'),drums);
 assert.equal(next.day,'2026-09-01');assert.equal(next.attendance,snapshot.attendance);
 assert.equal(reconcileSnapshot(next,structuredClone(next)),next);
});

test('snapshot revision detects schedule-only edits and removal without attendance changes', async () => {
 const {operationsRevision}=setup().load('revision');
 const state={opsInvoices:[],opsLessonReferences:[],opsAttendance:[],opsAccounts:[],opsTrialLessons:[],opsLegacyCorrections:[]},queries=[];
 const db={collection(name){const query={orderBy(field,dir){queries.push([name,field,dir]);return query},limit(n){assert.equal(n,1);return query},select(){return query},async get(){return {docs:state[name]}}};return query}};
 const doc=(id,value,updateTime)=>({id,data:()=>value,updateTime});
 const empty=await operationsRevision(db);
 state.opsAccounts=[doc('piano',{schedule:{updatedAt:'2026-10-01T01:00:00Z'}},'1')];
 const saved=await operationsRevision(db);assert.notEqual(saved,empty);assert.equal(await operationsRevision(db),saved);
 state.opsAccounts=[doc('piano',{schedule:{updatedAt:'2026-10-01T01:01:00Z'}},'2')];
 const removed=await operationsRevision(db);assert.notEqual(removed,saved);
 state.opsAttendance=[doc('arrival',{updatedAt:'2026-10-01T01:02:00Z'},'3')];
 assert.notEqual(await operationsRevision(db),removed);
 assert.ok(queries.some(q=>q[0]==='opsAccounts'&&q[1]==='schedule.updatedAt'));
});

test('inactive course deletion and restoration preserve other courses, balances and financial history', async () => {
 const s=setup();s.records.set('students/person',{name:'가상',instruments:['피아노','드럼']});
 const piano=s.service.enrollmentId('person','피아노'),drums=s.service.enrollmentId('person','드럼');
 for(const [id,subject] of [[piano,'피아노'],[drums,'드럼']])await s.service.configure({studentId:id,sourceStudentId:'person',subject,planUnits:8,planAmount:160000,remaining:6,phone:'01000001234',phones:['1234']},'owner');
 const withdrawn=await s.service.changeLifecycle({sourceStudentId:'person',studentId:drums,status:'withdrawn',withdrawnOn:'2026-01-01',note:'시간 변경'},'owner');
 s.records.set('opsAttendance/old',{studentId:drums,day:'2026-01-01',units:1});
 s.records.set('opsInvoices/open',{studentId:drums,status:'open',amount:160000,paid:0});
 s.records.set('opsPayments/old',{studentId:drums,amount:160000});
 const ledger=()=>[...s.records].filter(([p])=>/^ops(Accounts|Attendance|Invoices|Payments|Notices)\//.test(p));
 const before=structuredClone(ledger());
 const input={action:'deleteEnrollment',sourceStudentId:'person',studentId:drums,expectedUpdatedAt:withdrawn.lifecycle.value.updatedAt};
 const deleted=await s.service.deleteEnrollment(input,'owner');
 assert.ok(deleted.lifecycle.value.deletedAt);assert.deepEqual(ledger(),before);
 assert.equal(s.load('lifecycle').enrollmentState(s.load('lifecycle').courseLifecycle(s.records.get('students/person'),piano)),'active');
 await assert.rejects(s.service.checkIn(drums,'1234','device'));
 await assert.rejects(s.service.changeLifecycle({...input,status:'active',expectedUpdatedAt:deleted.lifecycle.value.updatedAt},'owner'),/복원/);
 await assert.rejects(s.service.deleteEnrollment(input,'owner'),/변경/);
 const restored=await s.service.deleteEnrollment({...input,action:'restoreEnrollment',expectedUpdatedAt:deleted.lifecycle.value.updatedAt},'owner');
 assert.equal(restored.lifecycle.value.deletedAt,undefined);assert.equal(restored.lifecycle.value.status,'withdrawn');
 assert.equal(restored.lifecycle.value.withdrawnOn,'2026-01-01');assert.equal(restored.lifecycle.value.note,'시간 변경');assert.deepEqual(ledger(),before);
 assert.deepEqual([...s.records.values()].filter(v=>['delete-enrollment','restore-enrollment'].includes(v.action)).map(v=>v.action),['delete-enrollment','restore-enrollment']);
});

test('deletion rejects active, expired, foreign, stale and ambiguous courses', async () => {
 const s=setup();await s.seed('student-a',8);
 const base={action:'deleteEnrollment',sourceStudentId:'student-a',studentId:'student-a'};
 await assert.rejects(s.service.deleteEnrollment(base,'owner'),/휴원·퇴원/);
 await assert.rejects(s.service.deleteEnrollment({...base,studentId:'foreign'},'owner'),/과목/);
 s.records.get('students/student-a').instruments=['피아노','드럼'];
 await assert.rejects(s.service.deleteEnrollment(base,'owner'),/분리/);
 const {deleteOrRestoreEnrollment,enrollmentState}=s.load('lifecycle');
 const paused={status:'paused',until:'2026-10-02',note:'보관',updatedAt:'a'};
 await assert.rejects(s.service.deleteEnrollment({...base,sourceStudentId:'missing'},'owner'),/학생/);
 assert.throws(()=>deleteOrRestoreEnrollment(paused,{action:'deleteEnrollment',expectedUpdatedAt:'wrong'},'b','2026-10-01'),/변경/);
 assert.throws(()=>deleteOrRestoreEnrollment(paused,{action:'deleteEnrollment',expectedUpdatedAt:'a'},'b','2026-10-03'),/휴원·퇴원/);
 const deleted=deleteOrRestoreEnrollment(paused,{action:'deleteEnrollment',expectedUpdatedAt:'a'},'b','2026-10-01');
 assert.notEqual(enrollmentState(deleted,'2026-10-03'),'active');
 const restored=deleteOrRestoreEnrollment(deleted,{action:'restoreEnrollment',expectedUpdatedAt:'b'},'c','2026-10-03');
 assert.equal(enrollmentState(restored,'2026-10-03'),'active');assert.equal(restored.until,paused.until);
 assert.throws(()=>deleteOrRestoreEnrollment(restored,{action:'restoreEnrollment',expectedUpdatedAt:'c'},'d'),/삭제된/);
});

test('legacy corrections edit ordinal, status and note without charging imported lessons again', async () => {
 const s=setup(),sourceId='person',subject='피아노',id=s.service.enrollmentId(sourceId,subject),day='2026-09-19';
 s.records.set('students/person',{name:'가상',instruments:[subject,'드럼']});
 await s.service.configure({studentId:id,sourceStudentId:sourceId,subject,planUnits:8,planAmount:160000,remaining:2,phone:'01000001234',phones:['1234']},'owner');
 const raw={studentId:id,day,value:'5.0',color:''};
 const source={matchedStudentId:sourceId,subject,asOf:'2026-09-22',history:[{cells:[raw]}]};
 s.records.set('opsImports/piano',source);
 const before=structuredClone([...s.records]);
 const {correctedLegacy}=s.load('legacy-correction');
 const input={studentId:id,day,status:'present',ordinal:4,note:'회차 정정',expectedRevision:correctedLegacy(raw).revision};
 await s.service.correctLegacyAttendance(input,'owner');
 const saved=s.records.get(`opsLegacyCorrections/${id}_${day}`);
 assert.equal(saved.value,'4');assert.equal(saved.note,'회차 정정');
 for(const [path,value] of before)assert.deepEqual(s.records.get(path),value);
 assert.equal([...s.records.keys()].some(p=>/^ops(Attendance|Notices|Invoices)\//.test(p)),false);
 await assert.rejects(s.service.correctLegacyAttendance(input,'owner'),/변경/);
 const cancelled={...input,status:'cancelled',ordinal:'',expectedRevision:correctedLegacy(raw,saved).revision};
 await s.service.correctLegacyAttendance(cancelled,'owner');
 const removed=s.records.get(`opsLegacyCorrections/${id}_${day}`);
 assert.equal(removed.value,'');assert.equal(removed.status,'cancelled');
 await s.service.correctLegacyAttendance({...input,expectedRevision:correctedLegacy(raw,removed).revision},'owner');
 assert.equal(s.records.get(`opsLegacyCorrections/${id}_${day}`).status,'present');
 // Refreshing the spreadsheet source does not erase the correction; its new revision rejects stale editors.
 const changedOriginal={...raw,value:'6.0'};
 assert.equal(correctedLegacy(changedOriginal,saved).value,'4');
 assert.notEqual(correctedLegacy(changedOriginal,saved).revision,correctedLegacy(raw,saved).revision);
 const drums=s.service.enrollmentId(sourceId,'드럼');
 await s.service.configure({studentId:drums,sourceStudentId:sourceId,subject:'드럼',planUnits:4,planAmount:160000,remaining:2,phone:'01000001234',phones:['1234']},'owner');
 await assert.rejects(s.service.correctLegacyAttendance({...input,studentId:drums},'owner'),/이전 장부/);
 s.records.set(`opsAttendance/${id}_${day}`,{studentId:id,day,units:1});
 await assert.rejects(s.service.correctLegacyAttendance(input,'owner'),/직접 입력/);
});

test('corrected legacy cells reserve missed lessons while cancelled cells do not advance', () => {
 const s=setup(),{correctedLegacy,legacyCorrectionInput}=s.load('legacy-correction');
 const {attendanceSequence}=s.load('attendance-sequence');
 const raw={studentId:'p',day:'2026-09-19',value:'5.0',color:''};
 const next={studentId:'p',day:'2026-09-21',units:1,status:'present'};
 const corrected=correctedLegacy(raw,{...raw,...legacyCorrectionInput({status:'present',ordinal:4}),updatedAt:'a'});
 assert.equal(attendanceSequence([{id:'p',planUnits:8}],[next],[corrected]).labels.get('p_2026-09-21'),'5');
 for(const status of ['cancelled','absent','travel','sick']){
  const cell=correctedLegacy(raw,{...raw,...legacyCorrectionInput({status,ordinal:''}),updatedAt:'b'});
  assert.equal(attendanceSequence([{id:'p',planUnits:8}],[next],[cell],{positions:{p:3},cycleStarts:[]}).labels.get('p_2026-09-21'),status==='cancelled'?'4':'5');
 }
 const {importedAttendanceAppearance}=s.load('attendance-appearance');
 assert.equal(importedAttendanceAppearance({...corrected,status:'cancelled'}).tone,'cancelled');
 for(const ordinal of [0,-1,1.5,201])assert.throws(()=>legacyCorrectionInput({status:'present',ordinal}));
 assert.throws(()=>legacyCorrectionInput({status:'present',ordinal:''}));assert.throws(()=>legacyCorrectionInput({status:'unknown',ordinal:1}));
});


test('gray imported absences anchor the next lesson for every course, independent of balance',()=>{
 const {attendanceSequence:sequence}=setup().load('attendance-sequence');
 for(const color of ['FFCCCCCC','FFD9D9D9','FFB7B7B7','#cccccc']){
  const accounts=[{id:'osw',planUnits:4,remaining:3},{id:'other',planUnits:8}];
  const legacy=[{studentId:'osw',day:'2026-09-11',value:'1.0',color:''},{studentId:'osw',day:'2026-09-18',value:'2.0',color},{studentId:'other',day:'2026-09-18',value:'8',color}];
  const rows=accounts.map(a=>({studentId:a.id,day:'2026-10-02',units:1}));
  const before=JSON.stringify({accounts,legacy,rows});
  const prior=sequence(accounts,[],legacy);
  const result=sequence(accounts,rows,[],{...prior,cycleStarts:[]});
  assert.equal(result.labels.get('osw_2026-10-02'),'3');
  assert.equal(result.labels.get('other_2026-10-02'),'1');
  assert.equal(JSON.stringify({accounts,legacy,rows}),before);
 }
});

test('makeup fills a missed ordinal across months and renewal without shifting regular lessons',()=>{
 const {attendanceSequence:sequence}=setup().load('attendance-sequence');
 const accounts=[{id:'p',planUnits:4}];
 const prior=sequence(accounts,[{studentId:'p',day:'2026-09-30',units:0,status:'absent'}],[{studentId:'p',day:'2026-09-29',value:'3',color:''}]);
 assert.equal(prior.labels.get('p_2026-09-30'),'4');
 for(const units of [0,1]){
  const rows=[{studentId:'p',day:'2026-10-01',units:1,status:'present'},{studentId:'p',day:'2026-10-02',units,status:'makeup',relatedDay:'2026-09-30'},{studentId:'p',day:'2026-10-03',units:1,status:'present'}];
  const result=sequence(accounts,rows,[],{...prior,cycleStarts:[{studentId:'p',day:'2026-10-01'}]});
  assert.equal(result.labels.get('p_2026-10-01'),'1');
  assert.equal(result.labels.get('p_2026-10-02'),'4');
  assert.equal(result.labels.get('p_2026-10-03'),'2');
  rows[1].relatedDay='2026-09-29';
  assert.equal(sequence(accounts,rows,[],{...prior,cycleStarts:[]}).labels.has('p_2026-10-02'),false);
 }
 // Orange imported makeup cannot overwrite the regular ordinal.
 const legacy=[{studentId:'p',day:'2026-09-28',value:'3',color:''},{studentId:'p',day:'2026-09-29',value:'1',color:'FFFF9900'}];
 assert.equal(sequence(accounts,[{studentId:'p',day:'2026-09-30',units:1}],legacy).labels.get('p_2026-09-30'),'4');
});

test('vacation ranges reserve only actual class days, including moves and excluding academy closures',()=>{
 const s=setup(),{attendanceSequence:sequence}=s.load('attendance-sequence'),{attendanceForecast:forecast}=s.load('attendance-forecast');
 const account={id:'p',planUnits:8,active:true,schedule:{rules:[{start:'2026-09-01',weekdays:[2,4]}],moves:[{from:'2026-10-06',to:'2026-10-07'}],updatedAt:'a'}};
 const dates=Array.from({length:8},(_,i)=>`2026-10-0${i+1}`);
 const records=dates.slice(0,7).map(day=>({studentId:'p',day,units:0,status:'travel',range:{id:'r',start:dates[0],end:dates[6]}}));
 const result=sequence([account],records,[],{positions:{p:2},cycleStarts:[]});
 assert.equal(result.labels.get('p_2026-10-01'),'3');
 assert.equal(result.labels.get('p_2026-10-07'),'4');
 assert.equal(result.labels.size,2);
 assert.equal(forecast([account],records,[],{positions:{p:2},cycleStarts:[]},dates,'2026-10-01').get('p_2026-10-08'),'5');
 const closed={...account,schedule:{...account.schedule,rules:[{start:'2026-09-01',weekdays:[1]}],moves:[]}};
 assert.equal(sequence([closed],records,[]).labels.size,0); // October 5 is closed.
 // Removing a reservation removes its ordinal and recalculates the next class.
 const cancelled=records.map(r=>({...r,status:'cancelled'}));
 assert.equal(forecast([account],cancelled,[],{positions:{p:2},cycleStarts:[]},dates,'2026-10-01').get('p_2026-10-08'),'3');
});


test('first-lesson colors require full payment for that course and that cycle, never absence of an invoice',()=>{
 const s=setup(),{confirmedFirstLessons:confirmed,importedAttendanceAppearance:appearance}=s.load('attendance-appearance');
 const cycles={drums:['2026-08-31','2026-09-28','2026-10-26'],piano:['2026-09-28']};
 const invoice={id:'i',studentId:'drums',amount:160000,paid:0,status:'open',createdAt:'2026-09-21T02:00:00Z',needsReview:false};
 assert.equal(confirmed([invoice],cycles).size,0);
 assert.equal(confirmed([{...invoice,paid:80000}],cycles).size,0);
 const paid={...invoice,status:'paid',paid:160000,lessonDate:'2026-09-28'};
 assert.deepEqual([...confirmed([paid],cycles)],['drums_2026-09-28']);
 assert.equal(confirmed([paid],cycles).has('drums_2026-10-26'),false);
 assert.equal(confirmed([paid],cycles).has('piano_2026-09-28'),false);
 for(const patch of [{status:'cancelled'},{paid:80000},{needsReview:true}])assert.equal(confirmed([{...paid,...patch}],cycles).size,0);
 assert.equal(confirmed([paid,{...invoice,id:'other',cycleStart:'2026-09-28'}],cycles).size,0);
 // Explicit late collection marks the intended earlier cycle, not the next one.
 assert.deepEqual([...confirmed([{...paid,createdAt:'2026-10-02T00:00:00Z',lessonDate:undefined,cycleStart:'2026-09-28'}],cycles)],['drums_2026-09-28']);
 for(const color of ['', 'FFFF00FF']){
  const row={studentId:'drums',day:'2026-09-28',value:'1.0',color};
  assert.equal(appearance(row).tone,'payment-due');
  assert.equal(appearance(row,undefined,undefined,true).tone,'paid-first');
  assert.equal(appearance({...row,status:'absent'},undefined,undefined,true).tone,'absent');
 }
});

test('cycle dates survive month changes so old payments cannot confirm a later first lesson',()=>{
 const s=setup(),{attendanceSequence:sequence}=s.load('attendance-sequence'),{confirmedFirstLessons:confirmed}=s.load('attendance-appearance');
 const a=[{id:'drums',planUnits:4}];
 const prior=sequence(a,[],[{studentId:'drums',day:'2026-09-01',value:'1',color:''},{studentId:'drums',day:'2026-09-28',value:'4',color:''}]);
 const next=sequence(a,[{studentId:'drums',day:'2026-10-01',units:1,status:'present'}],[],{...prior,cycleStarts:[]});
 assert.deepEqual(next.cycleFirstDays.drums,['2026-09-01','2026-10-01']);
 const invoice={id:'i',studentId:'drums',lessonDate:'2026-09-01',createdAt:'2026-08-28T00:00:00Z',status:'paid',amount:160000,paid:160000,needsReview:false};
 assert.deepEqual([...confirmed([invoice],next.cycleFirstDays)],['drums_2026-09-01']);
 assert.deepEqual(prior.cycleFirstDays.drums,['2026-09-01']);
});


test('unpaid attendance loop: mark, edit, repeat, cancel and later collect without duplicate deductions',async()=>{
 const s=setup();await s.seed('student-a',8);
 const day='2026-09-01';
 const base={studentId:'student-a',day,status:'present',units:1,note:'',relatedDay:'',unpaidCycleStart:day};
 const first=await s.service.recordAttendance(base,'owner');
 assert.equal(first.accounts[0].remaining,7);
 assert.equal(first.attendance[0].status,'present');
 assert.equal(first.attendance[0].unpaidCycleStart,day);
 await s.service.recordAttendance({...base,expectedUpdatedAt:first.attendance[0].updatedAt},'owner');
 assert.equal(s.records.get('opsAccounts/student-a').remaining,7);
 // Marking an existing two-lesson attendance must keep both existing deductions.
 const two=await s.service.recordAttendance({...base,units:2,unpaidCycleStart:'',expectedUpdatedAt:first.attendance[0].updatedAt},'owner');
 const marked=await s.service.recordAttendance({...base,units:2,expectedUpdatedAt:two.attendance[0].updatedAt},'owner');
 assert.equal(marked.accounts[0].remaining,6);
 const cancelled=await s.service.recordAttendance({...base,status:'cancelled',units:0,expectedUpdatedAt:marked.attendance[0].updatedAt},'owner');
 assert.equal(cancelled.accounts[0].remaining,8);assert.equal(cancelled.attendance[0].unpaidCycleStart,'');
 const restored=await s.service.recordAttendance({...base,expectedUpdatedAt:cancelled.attendance[0].updatedAt},'owner');
 await s.service.createCurrentCycleInvoice({studentId:'student-a',cycleStart:day,expectedUpdatedAt:restored.accounts[0].updatedAt},'owner');
 const invoice=[...s.records.values()].find(r=>r.cycleStart===day && r.status==='open');
 await testPayment(s,{invoiceId:invoice.id,requestId:'partial-unpaid',amount:80000,method:'현금'},'owner');
 assert.equal(s.records.get('opsAccounts/student-a').remaining,7);
 await testPayment(s,{invoiceId:invoice.id,requestId:'full-unpaid',amount:80000,method:'현금',duplicateReceiptIds:'partial-unpaid',duplicateReceiptReason:'같은 날 두 번째 분할 납부'},'owner');
 assert.equal(s.records.get('opsAccounts/student-a').remaining,7);
 const {confirmedFirstLessons,unpaidAttendanceCycles}=s.load('attendance-appearance');
 const confirmed=confirmedFirstLessons([s.records.get(`opsInvoices/${invoice.id}`)],{'student-a':[day]});
 assert.equal(unpaidAttendanceCycles([restored.attendance[0]],confirmed).size,0);
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsNotices/')).length,0);
});

test('unpaid flags last across months, partial payment and other courses; cancellation and matching full payment clear them',()=>{
 const s=setup(),{unpaidAttendanceCycles:pending,isUnpaidAttendance:unpaid,confirmedFirstLessons:confirmed}=s.load('attendance-appearance');
 const start='2026-09-01',key=`drums_${start}`;
 const row=(day,extra={})=>({studentId:'drums',day,status:'present',units:1,...extra});
 const marked=row(start,{unpaidCycleStart:start});
 const cycles={drums:[start,'2026-10-15']};
 const prior=pending([marked],new Set());
 const next=pending([],new Set(),[...prior]);
 assert.equal(unpaid(row('2026-10-01'),cycles,next),true);
 assert.equal(unpaid(row('2026-10-01'),{},next),true); // No old first-lesson date available.
 assert.equal(unpaid(row('2026-10-15'),cycles,next),false); // Separate next pass.
 assert.equal(unpaid(row('2026-10-01',{studentId:'piano'}),cycles,next),false);
 assert.equal(unpaid(row('2026-10-01',{status:'absent'}),cycles,next),false);
 assert.equal(pending([{...marked,status:'cancelled'}],new Set()).size,0);
 const invoice={studentId:'drums',cycleStart:start,createdAt:'2026-09-01T00:00:00Z',amount:160000,paid:80000,status:'open',needsReview:false};
 assert.equal(pending([],confirmed([invoice],cycles),[key]).has(key),true);
 assert.equal(pending([],confirmed([{...invoice,status:'paid',paid:160000}],cycles),[key]).size,0);
 const {attendanceInput}=s.load('model');
 assert.throws(()=>attendanceInput({...marked,unpaidCycleStart:'2026-09-02'}),/수강권 시작일/);
 assert.throws(()=>attendanceInput({...marked,units:0}),/수강권 시작일/);
 assert.throws(()=>attendanceInput({...marked,day:'2999-01-01'}),/미래/);
});


test('linking a first lesson date preserves financial state, review flags and lesson chronology',async()=>{
 const s=setup();await s.seed('date-link',0);await s.service.createInvoice('date-link','owner');
 const id=s.records.get('opsAccounts/date-link').openInvoiceId;
 s.records.get(`opsInvoices/${id}`).needsReview=true;
 const beforeAccount=structuredClone(s.records.get('opsAccounts/date-link')),before=structuredClone(s.records.get(`opsInvoices/${id}`));
 const result=await s.service.linkInvoiceLesson({invoiceId:id,lessonDate:'2026-09-16'},'owner');
 const invoice=result.invoices[0];assert.equal(invoice.lessonDate,'2026-09-16');assert.equal(invoice.cycleStart,undefined);
 for(const field of ['units','creditUnits','amount','paid','status','needsReview'])assert.equal(invoice[field],before[field]);
 assert.deepEqual(s.records.get('opsAccounts/date-link'),beforeAccount);
 assert.equal([...s.records.keys()].some(k=>k.startsWith('opsPayments/')||k.startsWith('opsNotices/')||k.startsWith('opsAttendance/')),false);
 assert.equal(s.load('billing-display').invoiceCycleStart(invoice,{}),'2026-09-16');
 assert.equal(s.load('attendance-appearance').confirmedFirstLessons([invoice],{}).size,0);
 assert.equal(s.load('attendance-appearance').confirmedFirstLessons([{...invoice,status:'paid',paid:invoice.amount,needsReview:false}],{}).has('date-link_2026-09-16'),true);
 const current=invoice.updatedAt;
 await s.service.linkInvoiceLesson({invoiceId:id,lessonDate:'2026-09-16',expectedUpdatedAt:current},'owner');
 assert.equal([...s.records.values()].filter(r=>r.action==='invoice-lesson-date').length,1);
 await assert.rejects(s.service.linkInvoiceLesson({invoiceId:id,lessonDate:'2026-09-17',expectedUpdatedAt:''},'owner'),/변경/);
 for(const lessonDate of ['','bad','2026-02-30'])await assert.rejects(s.service.linkInvoiceLesson({invoiceId:id,lessonDate,expectedUpdatedAt:current},'owner'));
});
test('date linking rejects another paid invoice for the same course and cycle but leaves other courses independent',async()=>{
 const s=setup();await s.seed('piano',8);await s.service.createInvoice('piano','owner');const id=s.records.get('opsAccounts/piano').openInvoiceId;
 const paid={id:'paid',studentId:'piano',status:'paid',lessonDate:'2026-09-16'};s.records.set('opsInvoices/paid',paid);
 await assert.rejects(s.service.linkInvoiceLesson({invoiceId:id,lessonDate:'2026-09-16'},'owner'),/다른 청구/);
 assert.equal(s.records.get(`opsInvoices/${id}`).lessonDate,undefined);
 s.records.get('opsInvoices/paid').studentId='drums';
 await s.service.linkInvoiceLesson({invoiceId:id,lessonDate:'2026-09-16'},'owner');
 const changed=s.records.get(`opsInvoices/${id}`);
 await testPayment(s,{invoiceId:id,requestId:'linked-payment',amount:160000,method:'현금',expectedInvoiceUpdatedAt:changed.updatedAt},'owner');
 assert.equal(s.records.get('opsAccounts/piano').remaining,8);
 await assert.rejects(s.service.linkInvoiceLesson({invoiceId:id,lessonDate:'2026-09-17',expectedUpdatedAt:changed.updatedAt},'owner'),/변경/);
});
test('actual payment date is stored separately from entry time and retries cannot change it',async()=>{
 const s=setup();await s.seed();await s.service.createInvoice('student-a','owner');
 const invoiceId=s.records.get('opsAccounts/student-a').openInvoiceId;
 const request={invoiceId,requestId:'backdated',amount:60000,method:'현금',paymentDate:'2026-09-16'};
 await testPayment(s,request,'owner');await testPayment(s,request,'owner');
 const payment=s.records.get('opsPayments/backdated');
 assert.equal(payment.paymentDate,'2026-09-16');assert.ok(payment.at.startsWith(s.load('model').seoulDay().slice(0,7)));
 assert.equal(s.records.get('opsAccounts/student-a').remaining,1);
 await assert.rejects(testPayment(s,{...request,paymentDate:'2026-09-17'},'owner'),/중복 요청/);
 for(const paymentDate of ['2999-01-01','2026-02-30','','bad'])await assert.rejects(testPayment(s,{...request,requestId:'invalid-date',paymentDate},'owner'));
 assert.equal(s.records.has('opsPayments/invalid-date'),false);
 await testPayment(s,{...request,requestId:'final-date',amount:100000,paymentDate:'2026-09-18'},'owner');
 assert.equal(s.records.get('opsAccounts/student-a').remaining,1);
 assert.equal(s.records.get('opsPayments/final-date').paymentDate,'2026-09-18');
 const {paymentDay,courseInitial,invoiceCycleStart}=s.load('billing-display');
 assert.equal(paymentDay(payment),'2026-09-16');
 assert.equal(paymentDay({at:'2026-09-16T23:30:00Z'}),'2026-09-17');
 for(const [subject,initial] of [['어린이 피아노(1관)','PF(1)'],['어린이 피아노 (2관)','PF(2)'],['성인 피아노','PF(A)'],['드럼','D'],['우쿨렐레','UK'],['보컬','V'],['기타','G']])assert.equal(courseInitial(subject),initial);
 assert.equal(invoiceCycleStart({studentId:'p',createdAt:'2026-09-15T01:00:00Z'},{}),undefined);
 assert.equal(invoiceCycleStart({studentId:'p',createdAt:'2026-09-15T01:00:00Z'},{p:['2026-09-01','2026-09-16']}),'2026-09-16');
});

test('future makeup reserves the missed ordinal without attendance, credit or duplicate bookings',async()=>{
 const s=setup();await s.seed('piano',3);await s.seed('drums',3);
 const source='2026-10-01',target='2999-01-10';
 for(const studentId of ['piano','drums'])await s.service.recordAttendance({studentId,day:source,status:'travel',units:0},'owner');
 const booking={studentId:'piano',day:target,status:'makeup_reserved',units:0,relatedDay:source,note:'5회차 보강',expectedUpdatedAt:''};
 await Promise.all([s.service.recordAttendance(booking,'owner'),s.service.recordAttendance(booking,'owner')]);
 const saved=s.records.get(`opsAttendance/piano_${target}`);
 assert.equal(saved.status,'makeup_reserved');assert.equal(saved.units,0);assert.equal(s.records.get('opsAccounts/piano').remaining,3);
 assert.equal([...s.records.keys()].some(k=>k.startsWith('opsNotices/')||k.startsWith('opsInvoices/')),false);
 const recordRows=[...s.records].filter(([key])=>key.startsWith('opsAttendance/')).map(([,value])=>value);
 const {attendanceSequence}=s.load('attendance-sequence');
 const earlier=attendanceSequence([{id:'piano',planUnits:8}],recordRows.filter(r=>r.day===source),[],{positions:{piano:4},cycleStarts:[]});
 const future=attendanceSequence([{id:'piano',planUnits:8}],[saved,{studentId:'piano',day:'2999-01-11',status:'present',units:1}],[],{...earlier,cycleStarts:[]});
 assert.equal(earlier.labels.get(`piano_${source}`),'5');assert.equal(future.labels.get(`piano_${target}`),'5');assert.equal(future.labels.get('piano_2999-01-11'),'6');
 await assert.rejects(s.service.recordAttendance({...booking,day:'2999-01-12'},'owner'),/이미/);
 await s.service.recordAttendance({...booking,studentId:'drums'},'owner');
 await assert.rejects(s.service.adjust({attendanceId:saved.id,units:1},'owner'),/보강 예약/);
 await assert.rejects(s.service.recordAttendanceRange({studentId:'piano',start:target,end:target,status:'travel',rangeId:'trip',revisions:{[target]:saved.updatedAt}},'owner'),/출석/);
 await s.service.recordAttendance({...booking,status:'cancelled',expectedUpdatedAt:saved.updatedAt},'owner');
 assert.equal(s.records.get('opsAccounts/piano').remaining,3);
 await s.service.recordAttendance({...booking,day:'2999-01-12'},'owner');
 assert.equal(s.records.get(`opsAttendance/piano_${source}`).status,'travel');
});

test('reserved makeup becomes one kiosk arrival and one deduction, even for simultaneous taps',async()=>{
 const s=setup();await s.seed('piano',3);const today=s.load('model').seoulDay(),yesterday=new Date(Date.parse(today)-86400000).toISOString().slice(0,10);
 await s.service.recordAttendance({studentId:'piano',day:yesterday,status:'travel',units:0},'owner');
 await s.service.recordAttendance({studentId:'piano',day:today,status:'makeup_reserved',units:0,relatedDay:yesterday,note:'예약 비고'},'owner');
 const planned=s.records.get(`opsAttendance/piano_${today}`);
 assert.equal(s.load('daily-checkins').dailyCheckins([planned],today).length,0);
 const results=await Promise.all([s.service.checkIn('piano','1234','device'),s.service.checkIn('piano','1234','device')]);
 assert.equal(results.filter(r=>!r.duplicate).length,1);assert.equal(s.records.get('opsAccounts/piano').remaining,2);
 const completed=s.records.get(`opsAttendance/${planned.id}`);
 assert.equal(completed.status,'makeup');assert.equal(completed.source,'kiosk');assert.equal(completed.relatedDay,yesterday);assert.equal(completed.note,'예약 비고');
 assert.equal(s.load('daily-checkins').dailyCheckins([completed],today).length,1);
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsNotices/attendance_')).length,1);
 await assert.rejects(s.service.recordAttendance({studentId:'piano',day:'2999-01-01',status:'makeup_reserved',units:0,relatedDay:yesterday},'owner'),/이미/);
});

test('charged absences are not charged twice, and cancelled originals cannot complete a reservation',async()=>{
 for(const kiosk of [false,true]){
  const s=setup();await s.seed('piano',3);const today=s.load('model').seoulDay(),yesterday=new Date(Date.parse(today)-86400000).toISOString().slice(0,10);
  await s.service.recordAttendance({studentId:'piano',day:yesterday,status:'late_cancel',units:1},'owner');
  await s.service.recordAttendance({studentId:'piano',day:today,status:'makeup_reserved',units:0,relatedDay:yesterday},'owner');
  const booked=s.records.get(`opsAttendance/piano_${today}`);
  if(kiosk)await s.service.checkIn('piano','1234','device');
  else await s.service.recordAttendance({studentId:'piano',day:today,status:'makeup',units:1,relatedDay:yesterday,expectedUpdatedAt:booked.updatedAt},'owner');
  assert.equal(s.records.get('opsAccounts/piano').remaining,2);assert.equal(s.records.get(`opsAttendance/piano_${today}`).units,0);
 }
 const s=setup();await s.seed('piano',3);const today=s.load('model').seoulDay(),yesterday=new Date(Date.parse(today)-86400000).toISOString().slice(0,10);
 await s.service.recordAttendance({studentId:'piano',day:yesterday,status:'absent',units:0},'owner');
 await s.service.recordAttendance({studentId:'piano',day:today,status:'makeup_reserved',units:0,relatedDay:yesterday},'owner');
 await s.service.recordAttendance({studentId:'piano',day:yesterday,status:'cancelled',units:0,expectedUpdatedAt:s.records.get(`opsAttendance/piano_${yesterday}`).updatedAt},'owner');
 await assert.rejects(s.service.checkIn('piano','1234','device'),/원래/);
 assert.equal(s.records.get('opsAccounts/piano').remaining,3);assert.equal(s.records.get(`opsAttendance/piano_${today}`).status,'makeup_reserved');
});

test('future makeup validates date, source and charge before writing any booking',async()=>{
 const s=setup();await s.seed('piano',3);const book={studentId:'piano',day:'2999-01-10',status:'makeup_reserved',units:0,relatedDay:'2026-09-01'};
 for(const patch of [{units:1},{relatedDay:''},{relatedDay:'2999-01-10'},{relatedDay:'2999-01-11'},{status:'makeup'},{status:'present'}])await assert.rejects(s.service.recordAttendance({...book,...patch},'owner'));
 await assert.rejects(s.service.recordAttendance(book,'owner'),/원래/);
 await s.service.recordAttendance({studentId:'piano',day:book.relatedDay,status:'present',units:1},'owner');
 await assert.rejects(s.service.recordAttendance(book,'owner'),/원래/);
 assert.equal(s.records.has('opsAttendance/piano_2999-01-10'),false);
 assert.equal(s.records.get('opsAccounts/piano').remaining,2);
});

test('a legacy missed class can be reserved and later corrected imports are respected',async()=>{
 const s=setup();const owner='legacy-owner',studentId=s.service.enrollmentId(owner,'피아노');
 s.records.set(`students/${owner}`,{name:'가상 학생',instruments:['피아노'],phone:'01000001234'});
 await s.service.configure({studentId,sourceStudentId:owner,subject:'피아노',planUnits:8,planAmount:160000,remaining:3,phone:'01000001234',phones:['1234'],active:true},'owner');
 s.records.set('opsImports/legacy-booking',{matchedStudentId:owner,subject:'어린이 피아노',asOf:'2026-09-30',history:[{cells:[{day:'2026-09-18',value:'5',color:'FFCCCCCC'}]}]});
 const book={studentId,day:'2999-01-10',status:'makeup_reserved',units:0,relatedDay:'2026-09-18'};
 await s.service.recordAttendance(book,'owner');assert.equal(s.records.get(`opsAccounts/${studentId}`).remaining,3);
 s.records.set(`opsLegacyCorrections/${studentId}_2026-09-18`,{studentId,day:'2026-09-18',status:'cancelled',value:'',color:'',updatedAt:'changed'});
 const old=s.records.get(`opsAttendance/${studentId}_2999-01-10`);
 await s.service.recordAttendance({...book,status:'cancelled',expectedUpdatedAt:old.updatedAt},'owner');
 await assert.rejects(s.service.recordAttendance({...book,day:'2999-01-11'},'owner'),/원래/);
});

test('plan sync repairs an existing mismatch without altering dates, paid history, or another course',async()=>{
 const s=setup();await s.seed();await s.seed('drums',4);await s.service.createInvoice('student-a','owner');
 const id=s.records.get('opsAccounts/student-a').openInvoiceId;
 Object.assign(s.records.get(`opsInvoices/${id}`),{creditUnits:0,cycleStart:'2026-09-19',lessonDate:'2026-09-19',needsReview:true});
 s.records.get('opsAccounts/student-a').planAmount=190000; // fee already saved by the old UI
 s.records.set('opsInvoices/paid-history',{id:'paid-history',studentId:'student-a',units:4,amount:140000,paid:140000,status:'paid'});
 s.records.set('opsInvoices/cancelled-history',{id:'cancelled-history',studentId:'student-a',units:4,amount:140000,paid:0,status:'cancelled'});
 s.records.set('opsInvoices/older-arrears',{id:'older-arrears',studentId:'student-a',units:4,amount:140000,paid:0,status:'open'});
 await s.service.createInvoice('drums','owner');
 const protectedRows=[...s.records].filter(([k])=>k.startsWith('opsInvoices/')&&k!==`opsInvoices/${id}`||k==='opsAccounts/drums');
 const invoiceBefore=structuredClone(s.records.get(`opsInvoices/${id}`));
 const changes=await s.service.configure({studentId:'student-a',planUnits:8,planAmount:190000,phone:'01000001234',phones:['1234'],syncOpenInvoice:true},'owner');
 const revised=s.records.get(`opsInvoices/${id}`);
 assert.deepEqual(revised,{...invoiceBefore,amount:190000,updatedAt:revised.updatedAt});
 assert.ok(revised.updatedAt);assert.deepEqual(changes.invoices,[revised]);assert.equal(s.records.get('opsAccounts/student-a').remaining,1);
 for(const [k,v] of protectedRows)assert.deepEqual(s.records.get(k),v);
 // The next save is idempotent for the invoice and does not emit a second billing audit.
 const repeated=await s.service.configure({studentId:'student-a',planUnits:8,planAmount:190000,phone:'01000001234',phones:['1234'],syncOpenInvoice:true},'owner');
 assert.equal(repeated.invoices,undefined);assert.deepEqual(s.records.get(`opsInvoices/${id}`),revised);
 const audits=[...s.records.values()].filter(v=>v.action==='configure-invoice');assert.equal(audits.length,1);
 const allAudits=[...s.records].filter(([k])=>k.startsWith('opsAudit/')).map(([id,v])=>({id,...v}));
 const review=s.load('balance-review').reviewBalance(s.records.get('opsAccounts/student-a'),undefined,allAudits,[],[revised]);
 assert.equal(review.status,'verified');assert.equal(review.expected,1);
});
test('a partial receipt freezes agreed terms; the original remainder settles once',async()=>{
 const s=setup();await s.seed('student-a',0);await s.service.createInvoice('student-a','owner');
 const id=s.records.get('opsAccounts/student-a').openInvoiceId;
 await testPayment(s,{invoiceId:id,requestId:'partial-fee',amount:60000,method:'카드',paymentDate:'2026-09-28'},'owner');
 const before=structuredClone([...s.records]);
 await assert.rejects(s.service.configure({studentId:'student-a',planUnits:8,planAmount:210000,phone:'01000001234',phones:['1234']},'owner'),/수강권 관리/);
 await assert.rejects(s.service.editInvoice({invoiceId:id,units:8,amount:160000,kind:'next',expectedUpdatedAt:s.records.get('opsInvoices/'+id).updatedAt},'owner'),/수납하지 않은/);
 assert.deepEqual([...s.records],before);
 const request={invoiceId:id,requestId:'remainder',amount:100000,method:'현금'};
 await Promise.all([testPayment(s,request,'owner'),testPayment(s,request,'owner')]);
 assert.equal(s.records.get('opsAccounts/student-a').remaining,0);assert.equal(s.records.get('opsInvoices/'+id).paid,160000);
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsPayments/')).length,2);
});
test('current-cycle payment preserves agreed terms and never adds credited lessons',async()=>{
 const s=setup();await s.seed('student-a',6);await s.service.createInvoice('student-a','owner');
 const id=s.records.get('opsAccounts/student-a').openInvoiceId;Object.assign(s.records.get('opsInvoices/'+id),{creditUnits:0,cycleStart:'2026-09-19',allocationState:'allocated',allocatedUnits:8});
 await assert.rejects(s.service.configure({studentId:'student-a',planUnits:8,planAmount:210000,phone:'01000001234',phones:['1234']},'owner'),/수강권 관리/);
 await testPayment(s,{invoiceId:id,requestId:'current-plan',amount:160000,method:'현금'},'owner');
 assert.equal(s.records.get('opsAccounts/student-a').remaining,6);
});
test('unused claim reconciliation refreshes unsent notices but rejects in-flight delivery atomically',async()=>{
 const s=setup();await s.seed();await s.service.createInvoice('student-a','owner');
 const id=s.records.get('opsAccounts/student-a').openInvoiceId,key='opsNotices/billing_'+id;
 const input={studentId:'student-a',planUnits:8,planAmount:160000,phone:'01000001234',phones:['1234'],syncOpenInvoice:true};
 for(const status of ['queued','blocked','review']){
  s.records.get('opsInvoices/'+id).amount=150000;
  s.records.set(key,{status,parameters:{amount:'150000',lesson_count:'8',student_name:'가상 학생'}});
  await s.service.configure(input,'owner');assert.equal(s.records.get(key).status,status);assert.equal(s.records.get(key).parameters.amount,'160000');
 }
 for(const status of ['processing','submitted','unknown','failed']){
  s.records.get('opsInvoices/'+id).amount=150000;s.records.get(key).status=status;const before=structuredClone([...s.records]);
  await assert.rejects(s.service.configure(input,'owner'),/발송 결과/);assert.deepEqual([...s.records],before);
 }
 s.records.get(key).status='cancelled';const before=structuredClone(s.records.get(key));await s.service.configure(input,'owner');assert.deepEqual(s.records.get(key),before);
});
test('stale plan forms and invalid invoice links reject all changes',async()=>{
 const s=setup();await s.seed();await s.service.createInvoice('student-a','owner');
 const account=s.records.get('opsAccounts/student-a'),id=account.openInvoiceId;
 const input={studentId:'student-a',planUnits:8,planAmount:160000,phone:'01000001234',phones:['1234'],syncOpenInvoice:true,expectedUpdatedAt:account.updatedAt,expectedOpenInvoiceId:id,expectedInvoiceUpdatedAt:''};
 for(const patch of [{expectedUpdatedAt:'old'},{expectedOpenInvoiceId:'other'},{expectedInvoiceUpdatedAt:'old'}]){
  const before=structuredClone([...s.records]);await assert.rejects(s.service.configure({...input,...patch},'owner'),/변경/);assert.deepEqual([...s.records],before);
 }
 const invoice=structuredClone(s.records.get(`opsInvoices/${id}`));
 s.records.get(`opsInvoices/${id}`).studentId='other';
 let before=structuredClone([...s.records]);await assert.rejects(s.service.configure(input,'owner'),/다른 과목/);assert.deepEqual([...s.records],before);
 s.records.delete(`opsInvoices/${id}`);before=structuredClone([...s.records]);await assert.rejects(s.service.configure(input,'owner'),/찾을 수/);assert.deepEqual([...s.records],before);
 s.records.set(`opsInvoices/${id}`,invoice);
 await s.service.configure(input,'owner');
 before=structuredClone([...s.records]);await assert.rejects(s.service.configure({...input,planAmount:220000},'owner'),/변경/);assert.deepEqual([...s.records],before);
});

test('forecast first lessons show payment due before attendance and clear only for full payment of the same course and pass',()=>{
 const s=setup(),{unpaidForecastFirstLessons:due}=s.load('attendance-appearance');
 const forecast=new Map([['person_piano_2026-10-02','1'],['person_piano_2026-10-06','2'],['person_piano_2026-10-30','1'],['person_drums_2026-10-02','1']]);
 const cycles={person_piano:['2026-09-01'],person_drums:['2026-09-01']};
 const before=structuredClone(cycles);
 const invoice={id:'renewal',studentId:'person_piano',units:8,amount:160000,paid:0,status:'open',createdAt:'2026-09-30T02:00:00Z',needsReview:false};
 const all=['person_piano_2026-10-02','person_piano_2026-10-30','person_drums_2026-10-02'];
 assert.deepEqual([...due(forecast,[],cycles)],all); // A billing record need not exist yet.
 assert.deepEqual([...due(forecast,[invoice],cycles)],all);
 assert.deepEqual([...due(forecast,[{...invoice,paid:80000}],cycles)],all);
 const paid={...invoice,paid:160000,status:'paid',lessonDate:'2026-10-02'};
 assert.deepEqual([...due(forecast,[paid],cycles)],all.slice(1));
 for(const patch of [{status:'cancelled'},{paid:80000},{needsReview:true}])assert.deepEqual([...due(forecast,[{...paid,...patch}],cycles)],all);
 // The previous pass's receipt cannot be assigned to October simply because it is being viewed.
 assert.deepEqual([...due(forecast,[{...paid,lessonDate:'2026-09-01',createdAt:'2026-08-31T02:00:00Z'}],cycles)],all);
 assert.deepEqual([...due(forecast,[{...paid,lessonDate:'2026-10-30'}],cycles)],[all[0],all[2]]);
 assert.deepEqual([...due(forecast,[paid,{...invoice,id:'extra',lessonDate:'2026-10-02'}],cycles)],all);
 assert.deepEqual(cycles,before);assert.equal(forecast.get('person_piano_2026-10-02'),'1');
});
test('October 2 scheduled first lesson remains only a forecast, then attendance and payment preserve its cycle highlight',()=>{
 const s=setup(),{attendanceForecast:forecast}=s.load('attendance-forecast'),{attendanceSequence:sequence}=s.load('attendance-sequence');
 const {unpaidForecastFirstLessons:due,confirmedFirstLessons:confirmed}=s.load('attendance-appearance');
 const account={id:'p',active:true,planUnits:2,remaining:0,schedule:{rules:[{start:'2026-10-01',weekdays:[5]}],moves:[]}};
 const dates=Array.from({length:31},(_,i)=>`2026-10-${String(i+1).padStart(2,'0')}`);
 const context={positions:{p:2},cycleFirstDays:{p:['2026-09-18']},cycleStarts:[]};
 const before=structuredClone(account),records=[];
 let expected=forecast([account],records,[],context,dates,'2026-10-02');
 assert.equal(expected.get('p_2026-10-02'),'1');assert.equal(expected.has('p_2026-10-09'),false);
 assert.deepEqual([...due(expected,[],context.cycleFirstDays)],['p_2026-10-02','p_2026-10-23']);
 const paid={id:'renewal',studentId:'p',lessonDate:'2026-10-02',amount:160000,paid:160000,status:'paid',createdAt:'2026-09-30T02:00:00Z',needsReview:false};
 assert.deepEqual([...due(expected,[paid],context.cycleFirstDays)],['p_2026-10-23']);
 assert.deepEqual(account,before);assert.equal(records.length,0);
 records.push({studentId:'p',day:'2026-10-02',units:1,status:'present'});
 const actual=sequence([account],records,[],context);
 expected=forecast([account],records,[],context,dates,'2026-10-02');
 assert.equal(actual.labels.get('p_2026-10-02'),'1');assert.equal(expected.has('p_2026-10-02'),false);
 assert.deepEqual([...due(expected,[paid],actual.cycleFirstDays)],['p_2026-10-23']);
 assert.equal(confirmed([paid],actual.cycleFirstDays).has('p_2026-10-02'),true);
});

test('monthly payment priority matches selected-day cells for forecast, paid, imported and cancelled lessons',()=>{
 const s=setup(),{monthlyPaymentDue,unpaidForecastFirstLessons}=s.load('attendance-appearance');
 const key='piano_2026-10-02',day='2026-10-02';
 const base={key,sequence:new Map([[key,'1']]),confirmedFirst:new Set(),cycleFirstDays:{piano:[day]},unpaidCycles:new Set(),unpaidForecastFirst:new Set([key])};
 assert.equal(monthlyPaymentDue(base),true); // Unpaid forecast before checking in.
 assert.equal(monthlyPaymentDue({...base,key:'piano_2026-10-03'}),false);
 assert.equal(monthlyPaymentDue({...base,key:'drum_2026-10-02'}),false); // Same student, different enrollment.
 const invoice={studentId:'piano',cycleStart:day,status:'paid',amount:160000,paid:160000};
 const forecast=new Map([[key,'1']]);
 assert.equal(monthlyPaymentDue({...base,unpaidForecastFirst:unpaidForecastFirstLessons(forecast,[invoice],{})}),false);
 assert.equal(monthlyPaymentDue({...base,unpaidForecastFirst:unpaidForecastFirstLessons(forecast,[{...invoice,status:'open',paid:80000}],{})}),true);
 const row={studentId:'piano',day,status:'present',units:1};
 assert.equal(monthlyPaymentDue({...base,row}),true);
 assert.equal(monthlyPaymentDue({...base,row,confirmedFirst:new Set([key])}),false);
 for(const status of ['cancelled','absent','travel','sick','makeup_reserved']) assert.equal(monthlyPaymentDue({...base,row:{...row,status,units:0}}),false);
 const original={studentId:'piano',day,value:'1',color:''};
 assert.equal(monthlyPaymentDue({...base,original}),true);
 assert.equal(monthlyPaymentDue({...base,original,confirmedFirst:new Set([key])}),false);
 assert.equal(monthlyPaymentDue({...base,original,row:{...row,status:'cancelled',units:0}}),false);
 assert.equal(monthlyPaymentDue({...base,original:{...original,color:'FFCCCCCC'}}),false);
 assert.equal(monthlyPaymentDue({...base,row,sequence:new Map([[key,'3']]),unpaidCycles:new Set([key])}),true);
 assert.equal(monthlyPaymentDue({...base,row,sequence:new Map([[key,'3']]),invoice:{...invoice,status:'open',paid:0}}),true);
 assert.equal(monthlyPaymentDue({...base,invoice:{...invoice,status:'open',paid:0},unpaidForecastFirst:new Set()}),false); // No lesson that day.
});

test('same-day prepayment stays paid before check-in, after arrival, and across a month boundary',()=>{
 const s=setup(),{attendanceForecast:forecast}=s.load('attendance-forecast'),{attendanceSequence:sequence}=s.load('attendance-sequence');
 const {unpaidForecastFirstLessons:due,confirmedFirstLessons:confirmed,monthlyPaymentDue}=s.load('attendance-appearance');
 const {invoiceCycleStart}=s.load('billing-display');
 const account={id:'p',active:true,planUnits:8,remaining:8,schedule:{rules:[{start:'2026-10-02',weekdays:[1,5]}],moves:[]}};
 const context={positions:{p:8},cycleFirstDays:{p:['2026-08-31']},cycleStarts:[]};
 const dates=Array.from({length:31},(_,i)=>`2026-10-${String(i+1).padStart(2,'0')}`);
 const invoice={id:'renewal',studentId:'p',lessonDate:'2026-10-02',units:8,amount:150000,paid:150000,status:'paid',createdAt:'2026-10-02T01:00:00Z',needsReview:false};
 const preview=forecast([account],[],[],context,dates,'2026-10-02');
 assert.equal(preview.get('p_2026-10-02'),'1');
 assert.equal(due(preview,[invoice],context.cycleFirstDays).has('p_2026-10-02'),false);
 for(const patch of [{status:'open',paid:0},{status:'open',paid:50000},{status:'cancelled'},{studentId:'drums'}])assert.equal(due(preview,[{...invoice,...patch}],context.cycleFirstDays).has('p_2026-10-02'),true);
 const row={studentId:'p',day:'2026-10-02',units:1,status:'present',at:'2026-10-02T05:00:00Z'};
 const actual=sequence([account],[row],[],context);
 const paid=confirmed([invoice],actual.cycleFirstDays,actual.firstLessonTimes);
 assert.equal(paid.has('p_2026-10-02'),true);
 assert.equal(monthlyPaymentDue({key:'p_2026-10-02',row,sequence:actual.labels,confirmedFirst:paid,cycleFirstDays:actual.cycleFirstDays,unpaidCycles:new Set(),unpaidForecastFirst:new Set()}),false);
 const next=sequence([account],[],[],{...actual,cycleStarts:[]});
 assert.equal(confirmed([invoice],next.cycleFirstDays,next.firstLessonTimes).has('p_2026-10-02'),true);
 const future=new Map([['p_2026-11-02','1']]);
 assert.equal(due(future,[invoice],next.cycleFirstDays,next.firstLessonTimes).has('p_2026-11-02'),true); // One receipt pays only one pass.
 // An invoice generated after a one-lesson pass (or two-unit final attendance)
 // must stay unlinked after collection; only its open-bill date may be projected.
 const after={...invoice,lessonDate:undefined,createdAt:'2026-10-02T06:00:00Z'};
 assert.equal(invoiceCycleStart(after,{p:['2026-10-02','2026-11-02']},actual.firstLessonTimes),undefined);
 assert.equal(invoiceCycleStart({...after,status:'open',paid:0},{p:['2026-10-02','2026-11-02']},actual.firstLessonTimes),'2026-11-02');
 assert.equal(confirmed([after],actual.cycleFirstDays,actual.firstLessonTimes).size,0);
 assert.deepEqual(context,{positions:{p:8},cycleFirstDays:{p:['2026-08-31']},cycleStarts:[]});
});

test('monthly payment sorting returns to today and never silently falls back to the first day',()=>{
 const {attendanceMonthDay}=setup().load('attendance-order');
 const today='2026-10-02';
 assert.equal(attendanceMonthDay(today,-1,today),'2026-09-02');
 assert.equal(attendanceMonthDay('2026-09-02',1,today),today);
 assert.equal(attendanceMonthDay('2026-11-02',-1,today),today);
 assert.equal(attendanceMonthDay('2026-09-30',1,today),today);
 assert.equal(attendanceMonthDay('2026-01-31',1,today),'2026-02-28');
 assert.equal(attendanceMonthDay('2026-12-15',1,today),'2027-01-15');
});

test('lesson times validate, preserve old clients and effective dates, and move with their original lesson',()=>{
 const s=setup(),{changeSchedule,lessonTimeOn}=s.load('schedule');
 const old={rules:[{start:'2026-10-01',weekdays:[1,3],times:{1:{start:'10:00',end:'11:00'},3:{start:'21:15',end:'22:00'}}}],moves:[],updatedAt:'a'};
 const next=changeSchedule(old,{start:'2026-10-12',weekdays:[1,3],times:{1:{start:'14:00',end:'15:30'},3:{start:'21:15',end:'22:00'}},expectedUpdatedAt:'a'},'b','2026-10-03');
 assert.deepEqual(lessonTimeOn(next,'2026-10-07'),{start:'21:15',end:'22:00'});
 assert.deepEqual(lessonTimeOn(next,'2026-10-12'),{start:'14:00',end:'15:30'});
 const moved={...next,moves:[{from:'2026-10-12',to:'2026-10-13'}]};
 assert.equal(lessonTimeOn(moved,'2026-10-12'),undefined);
 assert.deepEqual(lessonTimeOn(moved,'2026-10-13'),{start:'14:00',end:'15:30'});
 const preserved=changeSchedule(next,{start:'2026-10-19',weekdays:[1],expectedUpdatedAt:'b'},'c','2026-10-03');
 assert.deepEqual(preserved.rules.at(-1).times,{1:{start:'14:00',end:'15:30'}});
 for(const time of [{start:'09:59',end:'11:00'},{start:'21:00',end:'22:01'},{start:'14:00',end:'14:00'},{start:'15:00',end:'14:00'},{start:'',end:'11:00'},{start:'14:99',end:'15:00'}])assert.throws(()=>changeSchedule(old,{start:'2026-10-12',weekdays:[1],times:{1:time},expectedUpdatedAt:'a'},'b','2026-10-03'),/시간/);
 const cleared=changeSchedule(old,{start:'2026-10-12',weekdays:[1],times:{1:{start:'',end:''}},expectedUpdatedAt:'a'},'b','2026-10-03');
 assert.equal(lessonTimeOn(cleared,'2026-10-12'),undefined);
 assert.equal(old.rules.length,1);
});
test('weekly timetable includes simultaneous courses, untimed students and course-level leave without mutating records',()=>{
 const {weekDays,timetableLessons,lessonSlot}=setup().load('timetable');
 assert.deepEqual(weekDays('2026-11-01'),['2026-10-26','2026-10-27','2026-10-28','2026-10-29','2026-10-30','2026-10-31','2026-11-01']);
 const days=weekDays('2026-10-14'),schedule={rules:[{start:'2026-10-01',weekdays:[1],times:{1:{start:'14:15',end:'15:00'}}}],moves:[]};
 const data={students:[{id:'p',name:'가나 · 피아노',sourceStudentId:'same'},{id:'d',name:'가나 · 드럼',sourceStudentId:'same',lifecycle:{status:'paused',until:'2026-10-20'}},{id:'v',name:'다라 · 보컬'},{id:'u',name:'마바 · 기타'},{id:'new',name:'신규'}],accounts:[{id:'p',active:true,schedule},{id:'d',active:true,schedule},{id:'v',active:true,schedule},{id:'u',active:true,schedule:{...schedule,rules:[{start:'2026-10-01',weekdays:[1]}]}}]};
 const before=structuredClone(data),result=timetableLessons(data,days);
 assert.deepEqual(result.lessons.map(l=>l.student.id).sort(),['p','u','v']);
 assert.deepEqual(result.unset.map(l=>l.student.id).sort(),['new','u']);
 assert.equal(result.lessons.filter(l=>l.time?.start==='14:15').length,2);
 assert.equal(lessonSlot({start:'14:15',end:'15:00'}),8);
 assert.equal(lessonSlot({start:'21:59',end:'22:00'}),23);
 assert.equal(timetableLessons(data,weekDays('2026-10-21')).lessons.some(l=>l.student.id==='d'),false);
 assert.equal(timetableLessons(data,weekDays('2026-10-26')).lessons.some(l=>l.student.id==='d'),true);
 assert.deepEqual(data,before);
});

test('timetable drag adds ten-minute starts, moves weekly days and preserves sibling weekdays and lesson lengths',()=>{
 const {placeTimetableLesson:place,timetableLessons,weekDays}=setup().load('timetable');
 const old={rules:[{start:'2026-10-01',weekdays:[1,3],times:{1:{start:'11:00',end:'12:00'},3:{start:'14:00',end:'15:00'}}}],moves:[],updatedAt:'a'};
 const moved=place(old,{from:'2026-10-12',to:'2026-10-13',time:'11:40',expectedUpdatedAt:'a'},[],'b','2026-10-03');
 assert.deepEqual(moved.rules.at(-1).weekdays,[2,3]);
 assert.deepEqual(moved.rules.at(-1).times,{2:{start:'11:40',end:'12:40'},3:{start:'14:00',end:'15:00'}});
 assert.deepEqual(old.rules[0].weekdays,[1,3]);
 const added=place(undefined,{to:'2026-10-13',time:'21:50',expectedUpdatedAt:''},[],'a','2026-10-03');
 assert.deepEqual(added.rules[0].times,{2:{start:'21:50',end:''}});
 const retimed=place(added,{from:'2026-10-13',to:'2026-10-13',time:'11:40',expectedUpdatedAt:'a'},[],'b','2026-10-03');
 assert.equal(retimed.rules[0].times[2].start,'11:40');
 const next=timetableLessons({students:[{id:'p',name:'테스트'}],accounts:[{id:'p',active:true,schedule:retimed}]},weekDays('2026-10-20'));
 assert.equal(next.lessons[0].time.start,'11:40');
 for(const patch of [{to:'2026-10-02'},{to:'2026-10-05'},{time:'11:45'},{time:'22:00'},{expectedUpdatedAt:'stale'},{to:'2026-10-14'},{time:'21:50'}])assert.throws(()=>place(old,{from:'2026-10-12',to:'2026-10-13',time:'11:40',expectedUpdatedAt:'a',...patch},[],'b','2026-10-03'));
 assert.throws(()=>place(old,{from:'2026-10-12',to:'2026-10-13',time:'11:40',expectedUpdatedAt:'a'},[{day:'2026-10-12',status:'present',units:1}],'b','2026-10-03'),/출석/);
 const once={...old,moves:[{from:'2026-10-12',to:'2026-10-13'}]};
 const changed=place(once,{from:'2026-10-13',to:'2026-10-15',time:'13:20',expectedUpdatedAt:'a'},[],'b','2026-10-03');
 assert.deepEqual(changed.rules,once.rules);
 assert.deepEqual(changed.moves,[{from:'2026-10-12',to:'2026-10-15',time:{start:'13:20',end:'14:20'}}]);
 const {lessonTimeOn}=setup().load('schedule');
 assert.deepEqual(lessonTimeOn(changed,'2026-10-15'),{start:'13:20',end:'14:20'});
});

test('timetable excludes withdrawn courses and includes a paused course only after its end date',()=>{
 const {timetableLessons,weekDays}=setup().load('timetable');
 const schedule={rules:[{start:'2026-10-01',weekdays:[1,2,3,4,5],times:{1:{start:'10:00',end:''}}}],moves:[]};
 const data={students:[{id:'p',sourceStudentId:'same',name:'테스트 피아노'},{id:'d',sourceStudentId:'same',name:'테스트 드럼',lifecycle:{status:'withdrawn'}},{id:'v',name:'휴원',lifecycle:{status:'paused',until:'2026-10-14'}}],accounts:['p','d','v'].map(id=>({id,active:true,schedule}))};
 const result=timetableLessons(data,weekDays('2026-10-14'));
 assert.equal(result.lessons.some(l=>l.student.id==='d'),false);
 assert.equal(result.unset.some(l=>l.student.id==='d'),false);
 assert.equal(result.lessons.filter(l=>l.student.id==='p').length,5);
 assert.deepEqual(result.lessons.filter(l=>l.student.id==='v').map(l=>l.day),['2026-10-15','2026-10-16']);
});

test('timetable placements persist atomically without changing balances and reject stale or inactive courses',async()=>{
 const s=setup();await s.seed('piano',7);await s.seed('drum',3);
 const day=s.load('model').seoulDay(),accountBefore=structuredClone(s.records.get('opsAccounts/piano'));
 const input={action:'placeTimetableLesson',studentId:'piano',to:day,time:'11:40',expectedUpdatedAt:''};
 const changes=await s.service.saveSchedule(input,'owner');
 assert.equal(changes.accounts[0].schedule.rules[0].times[new Date(day+'T00:00:00Z').getUTCDay()].start,'11:40');
 const accountAfter={...s.records.get('opsAccounts/piano')};delete accountAfter.schedule;
 assert.deepEqual(accountAfter,accountBefore);
 assert.equal(s.records.get('opsAccounts/drum').remaining,3);
 assert.equal([...s.records.keys()].some(k=>/^ops(Attendance|Invoices|Notices)\//.test(k)),false);
 await assert.rejects(s.service.saveSchedule(input,'owner'),/변경/);
 const expectedUpdatedAt=s.records.get('opsAccounts/piano').schedule.updatedAt;
 s.records.get('students/piano').courseLifecycles={piano:{status:'withdrawn'}};
 await assert.rejects(s.service.saveSchedule({...input,time:'12:00',expectedUpdatedAt},'owner'),/휴원·퇴원/);
});


test('building a weekly timetable in reverse weekday order preserves all placements',()=>{
 const {placeTimetableLesson:place}=setup().load('timetable');
 let schedule;
 for(const [to,time,stamp] of [['2026-10-16','14:00','a'],['2026-10-13','11:40','b'],['2026-10-12','10:20','c']])schedule=place(schedule,{to,time,expectedUpdatedAt:schedule?.updatedAt||''},[],stamp,'2026-10-03');
 assert.equal(schedule.rules.length,1);assert.equal(schedule.rules[0].start,'2026-10-12');
 assert.deepEqual(schedule.rules[0].weekdays,[1,2,5]);
 assert.equal(schedule.rules[0].times[5].start,'14:00');
 assert.equal(schedule.rules[0].times[2].start,'11:40');
});

test('weekday board shows recurring days without calendar dates, closures or one-off moves',()=>{
 const s=setup(),{regularTimetableLessons:list}=s.load('timetable');
 const schedule={rules:[{start:'2026-10-01',weekdays:[1,5],times:{1:{start:'11:40',end:''},5:{start:'14:00',end:''}}}],moves:[{from:'2026-10-02',to:'2026-10-03'}]};
 const data={students:[{id:'p',name:'피아노'},{id:'d',name:'드럼',lifecycle:{status:'paused',until:'2026-10-06'}},{id:'v',name:'보컬',lifecycle:{status:'withdrawn'}}],accounts:['p','d','v'].map(id=>({id,active:true,schedule}))};
 const rows=list(data,'2026-10-05');
 assert.deepEqual(rows.lessons.map(l=>[l.student.id,l.weekday]),[['p',1],['p',5]]);
 assert.equal(rows.lessons[0].time.start,'11:40');
 assert.equal(list(data,'2026-10-07').lessons.some(l=>l.student.id==='d'),true);
});
test('weekday placement works for Monday on Saturday, preserves Sunday and history, and ignores dated attendance',()=>{
 const {placeRegularTimetableLesson:place,regularTimetableLessons:list}=setup().load('timetable');
 const old={rules:[{start:'2026-10-01',weekdays:[0,6],times:{0:{start:'11:00',end:'12:00'},6:{start:'14:00',end:''}}}],moves:[{from:'2026-10-04',to:'2026-10-06'}],updatedAt:'a'};
 const added=place(old,{weekday:1,time:'11:40',expectedUpdatedAt:'a'},'b','2026-10-03');
 assert.deepEqual(added.rules.at(-1).weekdays,[1,6,0]);assert.equal(added.rules.at(-1).start,'2026-10-03');assert.deepEqual(added.moves,old.moves);assert.deepEqual(added.rules[0],old.rules[0]);
 const moved=place(added,{fromWeekday:0,weekday:2,time:'10:20',expectedUpdatedAt:'b'},'c','2026-10-03');
 assert.deepEqual(moved.rules.at(-1).weekdays,[1,2,6]);assert.deepEqual(moved.rules.at(-1).times[2],{start:'10:20',end:'11:20'});
 assert.throws(()=>place(moved,{fromWeekday:2,weekday:1,time:'10:20',expectedUpdatedAt:'c'},'d','2026-10-03'),/이미/);
 assert.throws(()=>place(moved,{weekday:7,time:'10:20',expectedUpdatedAt:'c'},'d','2026-10-03'),/요일/);
 const future={rules:[{start:'2026-10-12',weekdays:[1],times:{1:{start:'11:00',end:''}}}],moves:[],updatedAt:'a'};
 const updated=place(future,{weekday:2,time:'11:40',expectedUpdatedAt:'a'},'b','2026-10-03');
 assert.equal(updated.rules.length,1);assert.equal(updated.rules[0].start,'2026-10-12');
 assert.deepEqual(list({students:[{id:'p',name:'피아노'}],accounts:[{id:'p',active:true,schedule:updated}]},'2026-10-03').lessons.map(l=>l.weekday),[1,2]);
});
test('regular timetable saves only schedule and excludes a withdrawn course in the server',async()=>{
 const s=setup();await s.seed('piano',7);const before=structuredClone(s.records.get('opsAccounts/piano'));
 const input={action:'placeRegularTimetableLesson',studentId:'piano',weekday:1,time:'11:40',expectedUpdatedAt:''};
 const changes=await s.service.saveSchedule(input,'owner');assert.equal(changes.accounts[0].schedule.rules[0].times[1].start,'11:40');
 const after={...s.records.get('opsAccounts/piano')};delete after.schedule;assert.deepEqual(after,before);
 assert.equal([...s.records.keys()].some(k=>/^ops(Attendance|Invoices|Notices)\//.test(k)),false);
 s.records.get('students/piano').courseLifecycles={piano:{status:'withdrawn'}};
 await assert.rejects(s.service.saveSchedule({...input,expectedUpdatedAt:changes.accounts[0].schedule.updatedAt},'owner'),/휴원·퇴원/);
});

test('a 12-lesson September pass resets to a 16-lesson pass on October 2 without relabeling the previous final lesson',()=>{
 const s=setup(),{attendanceSequence:sequence}=s.load('attendance-sequence'),{passCycleStarts}=s.load('pass-history');
 const accounts=[{id:'p',planUnits:16,passHistory:[{start:'2026-09-01',units:12},{start:'2026-10-02',units:16}]}];
 const legacy=[{studentId:'p',day:'2026-09-01',value:'1',color:''},{studentId:'p',day:'2026-09-22',value:'10',color:''}];
 const row=day=>({studentId:'p',day,units:1,status:'present',at:day+'T06:00:00Z'}),records=['2026-09-30','2026-10-01','2026-10-02','2026-10-03'].map(row);
 const result=sequence(accounts,records,legacy);
 assert.equal(result.labels.get('p_2026-09-30'),'11');assert.equal(result.labels.get('p_2026-10-01'),'12');assert.equal(result.labels.get('p_2026-10-02'),'1');assert.equal(result.labels.get('p_2026-10-03'),'2');
 const starts=passCycleStarts(accounts),prior=sequence(accounts,[row('2026-09-30')],legacy,{positions:{},cycleStarts:starts.filter(r=>r.day<'2026-10-01')});
 const current=sequence(accounts,records.filter(r=>r.day>='2026-10-01'),[],{...prior,cycleStarts:starts.filter(r=>r.day>='2026-10-01')});
 assert.deepEqual([...current.labels],[...result.labels].filter(([key])=>key>='p_2026-10-01'));
 const {invoiceCycleStart}=s.load('billing-display');
 assert.equal(invoiceCycleStart({id:'paid',studentId:'p',status:'paid',lessonDate:'2026-10-02',createdAt:'2026-10-01T08:58:36Z'},current.cycleFirstDays,current.firstLessonTimes),'2026-10-02');
 assert.equal(sequence(accounts,[row('2026-09-30')],legacy).positions.p,11);
});
test('pass history correction preserves remaining, payments and configuration while auditing the change',async()=>{
 const s=setup();await s.seed('p',14);s.records.get('opsAccounts/p').planUnits=16;
 const before=structuredClone(s.records.get('opsAccounts/p'));
 const history=[{start:'2026-09-01',units:12},{start:'2026-10-02',units:16}];
 await s.service.savePassHistory({studentId:'p',history,expectedUpdatedAt:before.updatedAt},'owner');
 const after=s.records.get('opsAccounts/p');assert.deepEqual(after.passHistory,history);assert.equal(after.remaining,14);assert.equal(after.planUnits,16);assert.equal(after.planAmount,before.planAmount);
 assert.equal([...s.records.keys()].some(k=>/^ops(Attendance|Invoices|Payments|Notices)\//.test(k)),false);
 await assert.rejects(s.service.savePassHistory({studentId:'p',history,expectedUpdatedAt:before.updatedAt},'owner'),/변경/);
 await s.service.configure({studentId:'p',planUnits:16,planAmount:160000,phone:'01000001234',phones:['1234'],active:true},'owner');
 assert.deepEqual(s.records.get('opsAccounts/p').passHistory,history);
 const {passHistoryInput}=s.load('pass-history');
 for(const history of [[],[{start:'bad',units:16}],[{start:'2999-01-01',units:16}],[{start:'2026-10-02',units:12}],[{start:'2026-10-02',units:16},{start:'2026-10-02',units:16}]])assert.throws(()=>passHistoryInput(history,16,'2026-10-06'));
});

test('next pass reservation leaves current and other courses intact and creates an approval-only separate invoice',async()=>{
 const s=setup();await s.seed('piano',3);await s.seed('drum',4);
 await s.service.createCurrentCycleInvoice({studentId:'piano',cycleStart:'2026-09-01',expectedUpdatedAt:s.records.get('opsAccounts/piano').updatedAt},'owner');
 const before=structuredClone(s.records.get('opsAccounts/piano')),drum=structuredClone(s.records.get('opsAccounts/drum'));
 await s.service.saveNextPass({studentId:'piano',expectedUpdatedAt:before.updatedAt,units:16,amount:250000,mode:'depleted'},'owner');
 const a=s.records.get('opsAccounts/piano'),i=s.records.get(`opsInvoices/${a.nextPass.invoiceId}`);
 assert.equal(a.planUnits,8);assert.equal(a.planAmount,160000);assert.equal(a.remaining,3);assert.equal(a.openInvoiceId,before.openInvoiceId);
 assert.equal(i.units,16);assert.equal(i.amount,250000);assert.equal(i.creditUnits,0);assert.equal(i.reservedPass,true);
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsInvoices/')).length,2);
 assert.deepEqual(s.records.get('opsAccounts/drum'),drum);assert.equal([...s.records.keys()].some(k=>k.startsWith('opsNotices/')),false);
 assert.equal(s.load('billing-display').invoiceCycleStart(i,{piano:['2999-01-01']}),undefined);
 await assert.rejects(s.service.saveNextPass({studentId:'piano',expectedUpdatedAt:before.updatedAt,units:12,amount:210000,mode:'depleted'},'owner'),/변경/);
});
test('prepaid reserved pass activates once on kiosk arrival with new sequence and no second credit at payment',async()=>{
 const s=setup();await s.seed('piano',0);const today=s.load('model').seoulDay();
 await s.service.saveNextPass({studentId:'piano',expectedUpdatedAt:s.records.get('opsAccounts/piano').updatedAt,units:16,amount:250000,mode:'depleted'},'owner');
 const invoiceId=s.records.get('opsAccounts/piano').nextPass.invoiceId,i=s.records.get(`opsInvoices/${invoiceId}`);
 await testPayment(s,{invoiceId,requestId:'prepaid',amount:250000,method:'카드',expectedInvoiceUpdatedAt:i.updatedAt},'owner');
 assert.equal(s.records.get('opsAccounts/piano').remaining,0);
 const results=await Promise.all([s.service.checkIn('piano','1234','device'),s.service.checkIn('piano','1234','device')]);
 assert.equal(results.filter(r=>r.duplicate).length,1);
 const a=s.records.get('opsAccounts/piano');assert.equal(a.remaining,15);assert.equal(a.planUnits,16);assert.equal(a.planAmount,250000);assert.equal(a.nextPass,null);assert.equal(a.openInvoiceId,null);
 assert.equal(s.records.get(`opsInvoices/${invoiceId}`).cycleStart,today);
 const record=s.records.get(`opsAttendance/piano_${today}`),seq=s.load('attendance-sequence').attendanceSequence([a],[record],[]);
 assert.equal(seq.labels.get(`piano_${today}`),'1');
 await s.service.recordAttendance({studentId:'piano',day:today,status:'cancelled',units:0,expectedUpdatedAt:record.updatedAt},'owner');
 assert.equal(s.records.get('opsAccounts/piano').remaining,16);
 await s.service.checkIn('piano','1234','device');assert.equal(s.records.get('opsAccounts/piano').remaining,15);
 assert.equal([...s.records.values()].filter(r=>r.action==='activate-next-pass').length,1);
});
test('dated unpaid pass carries unused lessons, preserves the old debt and late payment cannot double credit',async()=>{
 const s=setup();await s.seed('piano',3);const today=s.load('model').seoulDay();
 await s.service.createCurrentCycleInvoice({studentId:'piano',cycleStart:'2026-09-01',expectedUpdatedAt:s.records.get('opsAccounts/piano').updatedAt},'owner');const oldId=s.records.get('opsAccounts/piano').openInvoiceId;
 await s.service.saveNextPass({studentId:'piano',expectedUpdatedAt:s.records.get('opsAccounts/piano').updatedAt,units:12,amount:210000,mode:'date',start:today},'owner');
 const id=s.records.get('opsAccounts/piano').nextPass.invoiceId;
 await s.service.recordAttendance({studentId:'piano',day:today,status:'travel',units:0},'owner');
 assert.ok(s.records.get('opsAccounts/piano').nextPass);assert.equal(s.records.get('opsAccounts/piano').remaining,3);
 let r=s.records.get(`opsAttendance/piano_${today}`);
 await s.service.recordAttendance({studentId:'piano',day:today,status:'present',units:1,expectedUpdatedAt:r.updatedAt},'owner');
 assert.equal(s.records.get('opsAccounts/piano').remaining,14);assert.equal(s.records.get(`opsInvoices/${oldId}`).status,'open');
 const i=s.records.get(`opsInvoices/${id}`);
 await testPayment(s,{invoiceId:id,requestId:'late-pay',amount:210000,method:'현금',expectedInvoiceUpdatedAt:i.updatedAt},'owner');
 assert.equal(s.records.get('opsAccounts/piano').remaining,14);
 r=s.records.get(`opsAttendance/piano_${today}`);
 await s.service.recordAttendance({studentId:'piano',day:today,status:'present',units:1,expectedUpdatedAt:r.updatedAt},'owner');assert.equal(s.records.get('opsAccounts/piano').remaining,14);
 const account=s.records.get('opsAccounts/piano'),audit=[...s.records.entries()].filter(([k])=>k.startsWith('opsAudit/')).map(([id,row])=>({id,...row})),invoices=[...s.records.entries()].filter(([k])=>k.startsWith('opsInvoices/')).map(([,row])=>row);
 const report=s.load('balance-review').reviewBalance(account,undefined,audit,[r],invoices);assert.equal(report.ledger,14);
});
test('a reservation can be edited/cancelled atomically, but receipts and reserved invoice edits are protected',async()=>{
 const s=setup();await s.seed('piano',2);const input={studentId:'piano',units:12,amount:210000,mode:'depleted'};
 const save=extra=>s.service.saveNextPass({...input,expectedUpdatedAt:s.records.get('opsAccounts/piano').updatedAt,...extra},'owner');
 await save({});const id=s.records.get('opsAccounts/piano').nextPass.invoiceId;
 await save({units:16,amount:250000});assert.equal(s.records.get('opsAccounts/piano').nextPass.invoiceId,id);assert.equal(s.records.get(`opsInvoices/${id}`).amount,250000);
 await assert.rejects(s.service.invoiceAction({invoiceId:id,action:'cancelInvoice'},'owner'),/예약/);
 await save({cancel:true});assert.equal(s.records.get(`opsInvoices/${id}`).status,'cancelled');assert.equal(s.records.get('opsAccounts/piano').remaining,2);
 await save({});const nextId=s.records.get('opsAccounts/piano').nextPass.invoiceId,i=s.records.get(`opsInvoices/${nextId}`);
 await testPayment(s,{invoiceId:nextId,requestId:'partial',amount:10000,method:'현금',expectedInvoiceUpdatedAt:i.updatedAt},'owner');
 await assert.rejects(save({cancel:true}),/수납/);
 const {nextPassInput}=s.load('next-pass');for(const v of [{units:0},{amount:0},{mode:'bad'},{mode:'date',start:'2026-02-30'}])assert.throws(()=>nextPassInput({...input,...v},'test'));
});
test('depletion does not start early or duplicate reserved invoice and past lessons retain old pass units',async()=>{
 const s=setup();await s.seed('piano',1);const today=s.load('model').seoulDay(),yesterday=new Date(Date.parse(today)-86400000).toISOString().slice(0,10);
 await s.service.saveNextPass({studentId:'piano',expectedUpdatedAt:s.records.get('opsAccounts/piano').updatedAt,units:16,amount:250000,mode:'depleted'},'owner');
 s.records.get('opsAccounts/piano').nextPass.reservedOn=yesterday;
 await s.service.recordAttendance({studentId:'piano',day:yesterday,status:'present',units:1},'owner');
 assert.equal(s.records.get('opsAccounts/piano').remaining,0);assert.equal(s.records.get('opsAccounts/piano').planUnits,8);assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsInvoices/')).length,1);
 await s.service.checkIn('piano','1234','device');const account=s.records.get('opsAccounts/piano');assert.equal(account.remaining,15);
 assert.equal(s.load('pass-history').passUnitsOn(account,yesterday),8);assert.equal(s.load('pass-history').passUnitsOn(account,today),16);
});

test('a future dated reservation does not activate on an earlier arrival or a makeup lesson',async()=>{
 const s=setup();await s.seed('piano',0);const today=s.load('model').seoulDay();
 await s.service.saveNextPass({studentId:'piano',expectedUpdatedAt:s.records.get('opsAccounts/piano').updatedAt,units:12,amount:210000,mode:'date',start:'2999-01-01'},'owner');
 const id=s.records.get('opsAccounts/piano').nextPass.invoiceId;
 await s.service.checkIn('piano','1234','device');assert.equal(s.records.get('opsAccounts/piano').remaining,-1);assert.equal(s.records.get('opsAccounts/piano').planUnits,8);assert.ok(s.records.get('opsAccounts/piano').nextPass);
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsInvoices/')).length,1);
 const a=s.records.get('opsAccounts/piano');assert.equal(s.load('next-pass').nextPassDue({...a,nextPass:{...a.nextPass,start:today}},today,'makeup'),false);
 await assert.rejects(s.service.linkInvoiceLesson({invoiceId:id,lessonDate:today,expectedUpdatedAt:s.records.get(`opsInvoices/${id}`).updatedAt},'owner'),/예약/);
});

test('travel preserves makeup credit while next ordinal 1 appears in upcoming billing, using monthly calendar rules',()=>{
 const s=setup(),{billingProjection}=s.load('upcoming-billing');
 const account={id:'p',name:'방진서',active:true,remaining:1,planUnits:12,planAmount:180000,schedule:{rules:[{start:'2026-10-01',weekdays:[3,5,6]}],moves:[]}};
 const data={day:'2026-10-06',accounts:[account],students:[{id:'p'}],invoices:[],settledInvoices:[],legacyAttendance:[{studentId:'p',day:'2026-10-02',value:'11',color:''}],attendance:[{studentId:'p',day:'2026-10-03',status:'travel',units:0}],sequenceContext:{positions:{},cycleStarts:[]}};
 const before=structuredClone(data),rows=billingProjection(data,'2026-10-06').upcoming;
 assert.equal(rows.length,1);assert.equal(rows[0].lessonDate,'2026-10-07');assert.equal(rows[0].amount,180000);assert.equal(rows[0].units,12);assert.equal(rows[0].projected,true);assert.deepEqual(data,before);
 for(const status of ['open','paid']){const invoice={...rows[0],projected:undefined,status,paid:status==='paid'?180000:0};assert.equal(billingProjection({...data,invoices:status==='open'?[invoice]:[],settledInvoices:status==='paid'?[invoice]:[]},'2026-10-06').upcoming.length,0);}
 assert.equal(billingProjection({...data,cancelledInvoiceKeys:['p_2026-10-07']},'2026-10-06').upcoming.some(i=>i.lessonDate==='2026-10-07'),false);
 for(const status of ['paused','withdrawn'])assert.equal(billingProjection({...data,students:[{id:'p',lifecycle:{status}}]},'2026-10-06').upcoming.length,0);
 account.schedule.moves=[{from:'2026-10-07',to:'2026-10-08'}];assert.equal(billingProjection(data,'2026-10-06').upcoming[0].lessonDate,'2026-10-08');
 account.nextPass={invoiceId:'reserved'};assert.equal(billingProjection(data,'2026-10-06').upcoming.length,0);
});
test('billing uses next-month leave records and an unpaid actual first lesson remains visible after arrival',()=>{
 const s=setup(),{billingProjection}=s.load('upcoming-billing');
 const data={day:'2026-10-30',accounts:[{id:'p',name:'p',active:true,remaining:1,planUnits:4,planAmount:100000,schedule:{rules:[{start:'2026-10-01',weekdays:[1]}],moves:[]}}],students:[{id:'p'}],invoices:[],settledInvoices:[],legacyAttendance:[{studentId:'p',day:'2026-10-26',value:'3',color:''}],attendance:[],forecastAttendance:[{studentId:'p',day:'2026-11-02',status:'travel',units:0}]};
 assert.equal(billingProjection(data,'2026-10-30').upcoming[0].lessonDate,'2026-11-09');
 const actual={...data,day:'2026-10-06',legacyAttendance:[],forecastAttendance:[],attendance:[{studentId:'p',day:'2026-10-05',status:'present',units:1}]};
 assert.equal(billingProjection(actual,'2026-10-06').upcoming[0].lessonDate,'2026-10-05');
});
test('confirming a projected first lesson is idempotent, dated, course scoped and never sends a message or changes the balance',async t=>{
 // This scenario needs consecutive open days, regardless of the wall clock.
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-22T07:00:00Z')});
 const s=setup();await s.seed('p',1);await s.seed('d',3);const today=s.load('model').seoulDay(),tomorrow=new Date(Date.parse(today)+86400000).toISOString().slice(0,10),weekday=new Date(tomorrow).getUTCDay();
 s.records.get('opsAccounts/p').schedule={rules:[{start:today,weekdays:[weekday]}],moves:[],updatedAt:'schedule-v1'};
 const a=structuredClone(s.records.get('opsAccounts/p')),input={studentId:'p',lessonDate:tomorrow,expectedUpdatedAt:a.updatedAt,expectedScheduleUpdatedAt:'schedule-v1'};
 const rows=await Promise.all([s.service.prepareUpcomingInvoice(input,'owner'),s.service.prepareUpcomingInvoice(input,'owner')]);assert.equal(rows[0].id,rows[1].id);assert.equal(rows[0].lessonDate,tomorrow);assert.equal(rows[0].amount,160000);
 assert.equal(s.records.get('opsAccounts/p').remaining,1);assert.equal(s.records.get('opsAccounts/d').remaining,3);assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsInvoices/')).length,1);assert.equal([...s.records.keys()].some(k=>k.startsWith('opsNotices/')),false);
 await testPayment(s,{invoiceId:rows[0].id,requestId:'advance-1',amount:160000,method:'현금'},'owner');assert.equal(s.records.get('opsAccounts/p').remaining,1);
 assert.equal((await s.service.prepareUpcomingInvoice(input,'owner')).status,'paid');
});

test('same-day cancelled first lessons remain collectible with or without a deduction',()=>{
 const s=setup(),{isFirstLesson,monthlyPaymentDue,paidFirstLesson,importedAttendanceAppearance}=s.load('attendance-appearance');
 const day='2026-10-12',key=`p_${day}`;
 const base={key,sequence:new Map([[key,'1']]),confirmedFirst:new Set(),cycleFirstDays:{p:[day]},unpaidCycles:new Set(),unpaidForecastFirst:new Set()};
 for(const units of [0,1]){
  const row={studentId:'p',day,status:'late_cancel',units};
  assert.equal(monthlyPaymentDue({...base,row}),true);
  assert.equal(monthlyPaymentDue({...base,row,confirmedFirst:new Set([key])}),false);
  assert.equal(monthlyPaymentDue({...base,row,sequence:new Map([[key,'2']])}),false);
 }
 assert.equal(isFirstLesson('12·1','late_cancel'),true);
 assert.equal(paidFirstLesson('1','late_cancel',false,true),true);
 assert.equal(paidFirstLesson('1','late_cancel',true,true),false);
 for(const status of ['absent','travel','sick','makeup','makeup_reserved','paused','cancelled'])assert.equal(isFirstLesson('1',status),false);
 const original={studentId:'p',day,value:'1',color:'',status:'late_cancel'};
 assert.deepEqual(importedAttendanceAppearance(original),{tone:'payment-due',label:'당일 취소 · 결제 확인 필요'});
 assert.deepEqual(importedAttendanceAppearance(original,undefined,undefined,true),{tone:'paid-first',label:'당일 취소 · 결제 완료'});
 assert.equal(monthlyPaymentDue({...base,original}),true);
 assert.equal(monthlyPaymentDue({...base,original,confirmedFirst:new Set([key])}),false);
});

test('cancelled first-lesson collection settles once without altering cancellation, deduction, balance or notices',async()=>{
 const s=setup();await s.seed('p',5);await s.seed('drum',2);const day='2026-10-12',key=`p_${day}`;
 await s.service.recordAttendance({studentId:'p',day,status:'late_cancel',units:1},'owner');
 const attendance=structuredClone(s.records.get(`opsAttendance/${key}`)),account=structuredClone(s.records.get('opsAccounts/p'));
 const snapshot={day:'2026-10-28',students:[{id:'p',name:'Student'}],accounts:[account],attendance:[attendance],legacyAttendance:[],invoices:[],settledInvoices:[],payments:[],notices:[],devices:[],sequenceContext:{positions:{p:8},cycleStarts:[]}};
 const {billingProjection}=s.load('upcoming-billing');
 assert.equal(billingProjection(snapshot,'2026-10-28').upcoming[0].lessonDate,day);
 const legacy={...snapshot,attendance:[],legacyAttendance:[{studentId:'p',day,status:'late_cancel',value:'1',color:''}]};
 assert.equal(billingProjection(legacy,'2026-10-28').upcoming[0].lessonDate,day);
 const input={studentId:'p',lessonDate:day,requestId:'cancelled-first-payment',expectedUpdatedAt:account.updatedAt,amount:160000,invoiceAmount:160000,addUnits:false,passAllocation:'already',method:'카드',paymentDate:day};
 await s.service.monthlyPayment(input,'owner');await s.service.monthlyPayment(input,'owner');
 const settled=[...s.records.entries()].filter(([k])=>k.startsWith('opsInvoices/')).map(([,v])=>v);
 assert.equal(settled.length,1);assert.equal(settled[0].status,'paid');assert.equal(settled[0].lessonDate,day);
 assert.deepEqual(s.records.get(`opsAttendance/${key}`),attendance);
 assert.equal(s.records.get('opsAccounts/p').remaining,account.remaining);assert.equal(s.records.get('opsAccounts/drum').remaining,2);
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsPayments/')).length,1);
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsNotices/')).length,0);
 assert.equal(billingProjection({...snapshot,settledInvoices:settled},'2026-10-28').upcoming.some(i=>i.lessonDate===day),false);
 const {confirmedFirstLessons,monthlyPaymentDue,paidFirstLesson}=s.load('attendance-appearance');
 const confirmed=confirmedFirstLessons(settled,{p:[day]});
 const due=monthlyPaymentDue({key,row:attendance,sequence:new Map([[key,'1']]),confirmedFirst:confirmed,cycleFirstDays:{p:[day]},unpaidCycles:new Set(),unpaidForecastFirst:new Set()});
 assert.equal(due,false);assert.equal(paidFirstLesson('1',attendance.status,due,confirmed.has(key)),true);
});

test('monthly payment records an old first lesson without crediting the already imported balance or changing attendance',async()=>{
 const s=setup();await s.seed('p',5);await s.seed('drum',2);const day='2026-09-01',a=s.records.get('opsAccounts/p');
 const input={studentId:'p',lessonDate:day,requestId:'monthly-pay-1',expectedUpdatedAt:a.updatedAt,amount:160000,invoiceAmount:160000,addUnits:false,passAllocation:'already',method:'카드',paymentDate:'2026-09-05'};
 await Promise.all([s.service.monthlyPayment(input,'owner'),s.service.monthlyPayment(input,'owner')]);
 assert.equal(s.records.get('opsAccounts/p').remaining,5);assert.equal(s.records.get('opsAccounts/drum').remaining,2);
 const invoices=[...s.records.values()].filter(i=>i.studentId==='p'&&i.status==='paid');assert.equal(invoices.length,1);assert.equal(invoices[0].lessonDate,day);assert.equal(invoices[0].creditUnits,0);
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsPayments/')).length,1);assert.equal([...s.records.keys()].some(k=>k.startsWith('opsAttendance/')||k.startsWith('opsNotices/')),false);
 assert.ok(s.load('attendance-appearance').confirmedFirstLessons(invoices,{p:[day]}).has(`p_${day}`));
 await assert.rejects(s.service.monthlyPayment({...input,amount:150000},'owner'),/중복/);
});
test('monthly payment reuses the selected cycle and partial payment leaves pending lessons unchanged',async()=>{
 const s=setup();await s.seed('p',1);await s.service.createInvoice('p','owner');const id=s.records.get('opsAccounts/p').openInvoiceId,day='2026-10-07';
 const input={studentId:'p',invoiceId:id,lessonDate:day,requestId:'part-one',expectedUpdatedAt:s.records.get('opsAccounts/p').updatedAt,expectedInvoiceUpdatedAt:'',amount:60000,method:'현금'};
 await s.service.monthlyPayment(input,'owner');assert.equal(s.records.get('opsInvoices/'+id).status,'open');assert.equal(s.records.get('opsAccounts/p').remaining,1);
 const last={...input,requestId:'part-two',amount:100000,expectedUpdatedAt:s.records.get('opsAccounts/p').updatedAt,expectedInvoiceUpdatedAt:s.records.get('opsInvoices/'+id).updatedAt};
 await s.service.monthlyPayment(last,'owner');await s.service.monthlyPayment(last,'owner');assert.equal(s.records.get('opsInvoices/'+id).status,'paid');assert.equal(s.records.get('opsAccounts/p').remaining,1);
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsInvoices/')).length,1);
});
test('linking an existing paid receipt to a monthly first lesson does not record another payment or add units',async()=>{
 const s=setup();await s.seed('p',1);await s.service.createInvoice('p','owner');const id=s.records.get('opsAccounts/p').openInvoiceId;
 s.records.set('opsPayments/already-paid',{id:'already-paid',invoiceId:id,studentId:'p',amount:160000,method:'현금'});s.records.get('opsInvoices/'+id).paid=160000;s.records.get('opsInvoices/'+id).status='paid';
 const before=s.records.get('opsAccounts/p').remaining,input={studentId:'p',invoiceId:id,lessonDate:'2026-09-10',requestId:'link-receipt',linkOnly:true,expectedInvoiceUpdatedAt:''};
 await s.service.monthlyPayment(input,'owner');await s.service.monthlyPayment(input,'owner');assert.equal(s.records.get('opsInvoices/'+id).lessonDate,'2026-09-10');assert.equal(s.records.get('opsAccounts/p').remaining,before);assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsPayments/')).length,1);
 await assert.rejects(s.service.monthlyPayment({...input,lessonDate:'2026-09-11'},'owner'),/다른 수강권/);
});
test('monthly payment rejects another course, conflicting cycle, stale balance, and future receipt dates',async()=>{
 const s=setup();await s.seed('p',1);await s.seed('d',3);await s.service.createInvoice('d','owner');const foreign=s.records.get('opsAccounts/d').openInvoiceId;
 const base={studentId:'p',lessonDate:'2026-09-01',requestId:'validation',expectedUpdatedAt:s.records.get('opsAccounts/p').updatedAt,amount:160000,invoiceAmount:160000,addUnits:false,passAllocation:'already',method:'현금'};
 await assert.rejects(s.service.monthlyPayment({...base,invoiceId:foreign},'owner'),/다른 과목/);
 await assert.rejects(s.service.monthlyPayment({...base,expectedUpdatedAt:'stale'},'owner'),/변경/);
 await assert.rejects(s.service.monthlyPayment({...base,paymentDate:'2999-01-01'},'owner'),/결제받은 날짜/);
 await s.service.monthlyPayment(base,'owner');
 await assert.rejects(s.service.monthlyPayment({...base,requestId:'second'},'owner'),/변경/);
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsPayments/')).length,1);
});


test('monthly receipts group transfers with cash without losing records or double-counting totals',()=>{
 const {monthlyPayments,receiptMethodGroup}=setup().load('payment-month');
 const methods=['현금','계좌이체','지역화폐','카드'];
 const rows=methods.map((method,index)=>({id:String(index),method,amount:(index+1)*10000,paymentDate:'2026-10-07',at:'2026-10-07T01:00:00.000Z'}));
 const result=monthlyPayments([...rows,{...rows[0],id:'previous',paymentDate:'2026-09-30'}],'2026-10');
 assert.deepEqual(result.methods.map(m=>m.method),['현금','지역화폐','카드']);
 assert.deepEqual(result.methods[0],{method:'현금',count:2,amount:30000});
 assert.equal(result.total,100000);assert.equal(result.rows.length,4);
 assert.equal(result.methods.reduce((sum,m)=>sum+m.amount,0),result.total);
 assert.equal(result.rows.filter(p=>receiptMethodGroup(p.method)==='현금').length,2);
 assert.equal(rows[1].method,'계좌이체');
});

function receiptCancellationInput(s,paymentId){
 const p=s.records.get(`opsPayments/${paymentId}`),i=s.records.get(`opsInvoices/${p.invoiceId}`),a=s.records.get(`opsAccounts/${p.studentId}`);
 return {paymentId,expectedPaid:i.paid,expectedInvoiceUpdatedAt:i.updatedAt||'',expectedAccountUpdatedAt:a.updatedAt,reason:'미입금 오입력'};
}
async function receiptFixture(creditUnits){
 const s=setup();await s.seed('piano',0);await s.seed('drum',4);
 const i={id:'receipt-invoice',studentId:'piano',name:'가상 학생',units:8,amount:160000,paid:0,status:'open',needsReview:false,createdAt:'2026-09-01T00:00:00.000Z',lessonDate:'2026-09-02',...(creditUnits===undefined?{}:{creditUnits})};
 Object.assign(i,s.load('pass-link').passInvoice(i,true,i.createdAt));s.records.get('opsAccounts/piano').remaining=8;
 s.records.set('opsInvoices/receipt-invoice',i);s.records.get('opsAccounts/piano').openInvoiceId=i.id;
 s.pay=async(id,amount)=>testPayment(s,{invoiceId:i.id,requestId:id,amount,method:'현금',paymentDate:'2026-09-02',expectedInvoiceUpdatedAt:s.records.get('opsInvoices/receipt-invoice').updatedAt||''},'owner');
 return s;
}
test('receipt cancellation reopens the bill without reversing pass units or changing attendance and other courses',async()=>{
 const s=await receiptFixture();await s.pay('paid-receipt',160000);
 const account=s.records.get('opsAccounts/piano');account.remaining=6;account.updatedAt='after-attendance';
 s.records.set('opsAttendance/piano_old',{studentId:'piano',day:'2026-09-03',units:2});
 const beforeAttendance=structuredClone(s.records.get('opsAttendance/piano_old')),drum=structuredClone(s.records.get('opsAccounts/drum'));
 const input=receiptCancellationInput(s,'paid-receipt');await Promise.all([s.service.cancelPayment(input,'owner'),s.service.cancelPayment(input,'owner')]);
 const invoice=s.records.get('opsInvoices/receipt-invoice'),receipt=s.records.get('opsPayments/paid-receipt');
 assert.equal(invoice.status,'open');assert.equal(invoice.paid,0);assert.equal(s.records.get('opsAccounts/piano').remaining,6);
 assert.equal(s.records.get('opsAccounts/piano').openInvoiceId,invoice.id);assert.equal(receipt.revertedUnits,0);assert.ok(receipt.cancelledAt);assert.equal(receipt.amount,160000);
 assert.deepEqual(s.records.get('opsAttendance/piano_old'),beforeAttendance);assert.deepEqual(s.records.get('opsAccounts/drum'),drum);
 assert.equal([...s.records.values()].filter(v=>v.action==='cancel-payment').length,1);assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsNotices/')).length,0);
 assert.equal(s.load('attendance-appearance').confirmedFirstLessons([invoice],{}).size,0);
 await assert.rejects(s.pay('paid-receipt',160000),/취소된 수납/);
 await s.pay('new-receipt',160000);assert.equal(s.records.get('opsAccounts/piano').remaining,6);assert.equal(s.records.get('opsInvoices/receipt-invoice').status,'paid');
});
test('cancelling either partial receipt retains pass units and allows repayment',async()=>{
 const s=await receiptFixture();await s.pay('part-a',60000);await s.pay('part-b',100000);
 await s.service.cancelPayment(receiptCancellationInput(s,'part-a'),'owner');
 assert.equal(s.records.get('opsInvoices/receipt-invoice').paid,100000);assert.equal(s.records.get('opsAccounts/piano').remaining,8);
 await s.service.cancelPayment(receiptCancellationInput(s,'part-b'),'owner');
 assert.equal(s.records.get('opsInvoices/receipt-invoice').paid,0);assert.equal(s.records.get('opsPayments/part-b').revertedUnits,0);
 await s.pay('repayment',160000);assert.equal(s.records.get('opsAccounts/piano').remaining,8);
 const payments=[...s.records.entries()].filter(([k])=>k.startsWith('opsPayments/')).map(([,p])=>p);
 const summary=s.load('payment-month').monthlyPayments(payments,'2026-09');
 assert.equal(summary.total,160000);assert.equal(summary.rows.length,1);assert.equal(summary.cancelledRows.length,2);assert.equal(summary.methods[0].amount,160000);
});
test('zero-credit and reserved passes retain lessons on cancellation and reappear in billing despite a positive balance',async()=>{
 for(const reservedPass of [false,true]){
  const s=await receiptFixture(0);const account=s.records.get('opsAccounts/piano');account.remaining=7;
  s.records.get('opsInvoices/receipt-invoice').reservedPass=reservedPass;
  await s.pay('zero-credit',160000);await s.service.cancelPayment(receiptCancellationInput(s,'zero-credit'),'owner');
  const invoice=s.records.get('opsInvoices/receipt-invoice'),updated=s.records.get('opsAccounts/piano');
  assert.equal(updated.remaining,7);assert.equal(s.records.get('opsPayments/zero-credit').revertedUnits,0);
  const visible=s.load('upcoming-billing').finalLessonInvoices({accounts:[updated],students:[{id:'piano'}],attendance:[],legacyAttendance:[]},[invoice]);assert.equal(visible.length,1);
 }
});
test('cancellation refuses stale confirmations and corrupt links without mutating financial records',async()=>{
 const s=await receiptFixture();await s.pay('receipt',160000);const input=receiptCancellationInput(s,'receipt');
 for(const patch of [{expectedPaid:0},{expectedAccountUpdatedAt:'old'},{expectedInvoiceUpdatedAt:'old'}]){
  const before=structuredClone([...s.records]);await assert.rejects(s.service.cancelPayment({...input,...patch},'owner'),/변경/);assert.deepEqual([...s.records],before);
 }
 s.records.get('opsPayments/receipt').studentId='drum';const before=structuredClone([...s.records]);
 await assert.rejects(s.service.cancelPayment({...input,expectedAccountUpdatedAt:s.records.get('opsAccounts/drum').updatedAt},'owner'),/일치/);assert.deepEqual([...s.records],before);
});
test('balance review follows payment, cancellation and repayment without counting credit twice',()=>{
 const s=setup(),account={id:'piano',planUnits:8,remaining:8,updatedAt:'now'},invoice={id:'i',studentId:'piano',units:8,status:'paid'};
 const events=[['configure',{remaining:0}],['payment',{invoiceId:'i',complete:true}],['cancel-payment',{invoiceId:'i',wasComplete:true,revertedUnits:8,remaining:0}],['payment',{invoiceId:'i',complete:true}]].map(([action,detail],n)=>({id:String(n),studentId:'piano',action,detail,at:`2026-09-0${n+1}T00:00:00.000Z`}));
 const result=s.load('balance-review').reviewBalance(account,undefined,events,[],[invoice]);assert.equal(result.status,'verified');assert.equal(result.ledger,8);
});


test('unlinked late receipts never confirm actual, imported or forecast first lessons in any viewed month',()=>{
 const s=setup(),{confirmedFirstLessons:confirmed,unpaidForecastFirstLessons:due,importedAttendanceAppearance:appearance}=s.load('attendance-appearance');
 const {invoiceCycleStart}=s.load('billing-display');
 const paid={id:'old-paid',studentId:'drums',units:4,amount:180000,paid:180000,status:'paid',createdAt:'2026-09-23T01:00:00Z',needsReview:false};
 const dates=['2026-09-19','2026-10-24','2026-11-21'];
 for(const visibleDays of [dates,dates.slice(1),dates.slice(2)]){
  const cycles={drums:visibleDays,piano:visibleDays};
  const times=Object.fromEntries(visibleDays.map(day=>[`drums_${day}`,day+'T06:00:00Z']));
  const preview=new Map(visibleDays.flatMap(day=>[[`drums_${day}`,'1'],[`piano_${day}`,'1']]));
  assert.equal(invoiceCycleStart(paid,cycles,times),undefined);
  assert.equal(confirmed([paid],cycles,times).size,0);
  assert.deepEqual([...due(preview,[paid],cycles,times)],[...preview.keys()]);
 }
 // Creation on the first-lesson date is still not proof of the paid pass.
 assert.equal(confirmed([{...paid,createdAt:'2026-10-24T00:00:00Z'}],{drums:dates},{'drums_2026-10-24':'forecast'}).size,0);
 const linked={...paid,lessonDate:'2026-09-19'};
 assert.deepEqual([...confirmed([linked],{drums:dates})],['drums_2026-09-19']);
 assert.equal(appearance({studentId:'drums',day:'2026-09-19',value:'1',color:''},undefined,undefined,confirmed([linked],{drums:dates}).has('drums_2026-09-19')).tone,'paid-first');
 assert.deepEqual([...due(new Map([['drums_2026-10-24','1'],['piano_2026-10-24','1']]),[linked],{drums:dates})],['drums_2026-10-24','piano_2026-10-24']);
 // Billing must not hide the next pass because of an unrelated past receipt.
 const data={day:'2026-10-15',students:[{id:'drums'}],accounts:[{id:'drums',active:true,name:'Test',planUnits:4,planAmount:180000,remaining:1,schedule:{rules:[{start:'2026-09-01',weekdays:[6]}],moves:[]}}],attendance:[],legacyAttendance:[{studentId:'drums',day:'2026-10-10',value:'3',color:''}],invoices:[],settledInvoices:[paid]};
 const before=structuredClone(data);
 const upcoming=s.load('upcoming-billing').billingProjection(data,'2026-10-15').upcoming;
 assert.equal(upcoming.length,0); // Unlinked historical receipt requires review before generating another bill.assert.deepEqual(data,before);
 assert.equal(s.load('upcoming-billing').billingProjection({...data,settledInvoices:[{...paid,lessonDate:'2026-10-24'}]},'2026-10-15').upcoming.length,0);
 // Explicit prepayment remains paid even when its actual collection date is earlier.
 assert.deepEqual([...due(new Map([['drums_2026-10-24','1'],['drums_2026-11-21','1']]),[{...paid,lessonDate:'2026-10-24'}],{drums:dates})],['drums_2026-11-21']);
});

test('linking a late receipt changes only its pass association and is idempotent',async()=>{
 const s=setup();await s.seed('drums',2);
 const invoice={id:'late-receipt',studentId:'drums',name:'Test',units:4,amount:180000,paid:180000,status:'paid',createdAt:'2026-09-23T01:00:00Z',needsReview:false};
 const receipt={id:'cash-receipt',invoiceId:invoice.id,studentId:'drums',amount:180000,method:'현금',paymentDate:'2026-09-23',at:'2026-09-23T01:00:00Z'};
 s.records.set('opsInvoices/'+invoice.id,invoice);s.records.set('opsPayments/'+receipt.id,receipt);
 const account=structuredClone(s.records.get('opsAccounts/drums'));
 const input={studentId:'drums',lessonDate:'2026-09-19',invoiceId:invoice.id,linkOnly:true,requestId:'link-late-receipt',expectedInvoiceUpdatedAt:''};
 const snapshot={accounts:[account],invoices:[],settledInvoices:[invoice],attendance:[],legacyAttendance:[],sequenceContext:{cycleFirstDays:{drums:['2026-09-19','2026-10-24']}}};
 const candidates=s.load('monthly-payment').monthlyPaymentOptions(snapshot,'drums','2026-09-19');
 assert.equal(candidates.match.length,0);assert.deepEqual(candidates.unresolved.map(i=>i.id),[invoice.id]);
 await s.service.monthlyPayment(input,'owner');await s.service.monthlyPayment(input,'owner');
 const linked=s.records.get('opsInvoices/'+invoice.id);
 assert.equal(linked.lessonDate,'2026-09-19');assert.equal(linked.paid,180000);assert.equal(linked.status,'paid');
 assert.deepEqual(s.records.get('opsAccounts/drums'),account);assert.deepEqual(s.records.get('opsPayments/'+receipt.id),receipt);
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsPayments/')).length,1);
 assert.equal([...s.records.values()].filter(r=>r.action==='invoice-lesson-date').length,1);
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsNotices/')).length,0);
 assert.deepEqual([...s.load('attendance-appearance').confirmedFirstLessons([linked],{drums:['2026-09-19','2026-10-24']})],['drums_2026-09-19']);
});

test('backdated schedule insertion, editing and removal preserve actual attendance, balances and later rules',async()=>{
 const s=setup();await s.seed('piano',5);const id='opsAccounts/piano';
 const old={rules:[{start:'2026-09-01',weekdays:[1,3]},{start:'2026-11-01',weekdays:[2,4]}],moves:[{from:'2026-10-07',to:'2026-10-08'}],updatedAt:'old'};
 s.records.get(id).schedule=old;
 s.records.set('opsAttendance/travel',{studentId:'piano',day:'2026-10-13',status:'travel',units:0});
 s.records.set('opsAttendance/makeup',{studentId:'piano',day:'2026-10-14',status:'makeup',units:1,relatedDay:'2026-10-13'});
 const records=structuredClone([...s.records].filter(([k])=>k.startsWith('opsAttendance/')));
 const save=extra=>s.service.saveSchedule({studentId:'piano',start:'2026-10-12',weekdays:[1,3,5],times:{1:{start:'14:00',end:'15:00'}},expectedUpdatedAt:s.records.get(id).schedule.updatedAt,...extra},'owner');
 await save({});
 let schedule=s.records.get(id).schedule;
 assert.deepEqual(s.load('schedule').ruleOn(schedule,'2026-10-11').weekdays,[1,3]);
 assert.deepEqual(s.load('schedule').ruleOn(schedule,'2026-10-12').weekdays,[1,3,5]);
 assert.deepEqual(s.load('schedule').ruleOn(schedule,'2026-11-02').weekdays,[2,4]);
 assert.deepEqual(schedule.moves,old.moves);
 await save({weekdays:[4]});assert.deepEqual(s.load('schedule').ruleOn(s.records.get(id).schedule,'2026-10-15').weekdays,[4]);
 await save({remove:true});assert.deepEqual(s.load('schedule').ruleOn(s.records.get(id).schedule,'2026-10-15').weekdays,[1,3]);
 assert.equal(s.records.get(id).remaining,5);assert.deepEqual([...s.records].filter(([k])=>k.startsWith('opsAttendance/')),records);
});
test('backdated registration retains the first lesson date and creates no invented attendance or duplicate credit',async()=>{
 const s=setup(),input={name:'Past Student',phone:'01000001234',group:'보컬',planUnits:12,planAmount:180000,remaining:12,firstLessonDate:'2026-09-21',requestId:'past-registration'};
 const result=await s.service.registerStudent(input,'owner');await s.service.registerStudent(input,'owner');
 const a=s.records.get('opsAccounts/'+result.studentId),invoice=s.records.get('opsInvoices/'+a.openInvoiceId);
 assert.equal(invoice.cycleStart,input.firstLessonDate);assert.equal(invoice.creditUnits,0);assert.equal(a.remaining,12);
 assert.equal([...s.records.keys()].some(k=>k.startsWith('opsAttendance/')||k.startsWith('opsNotices/')),false);
});
test('a backdated pass activates on the first recorded regular lesson without replaying deductions or changing other records',async()=>{
 const s=setup();await s.seed('piano',5);await s.seed('drum',7);
 const day=n=>new Date(Date.parse(s.load('model').seoulDay())-n*86400000).toISOString().slice(0,10);
 for(const [n,status,units] of [[6,'travel',0],[5,'makeup',1],[4,'paused',0],[3,'present',1],[1,'present',1]])
  await s.service.recordAttendance({studentId:'piano',day:day(n),status,units},'owner');
 const before=s.records.get('opsAccounts/piano'),balance=before.remaining;
 const records=structuredClone([...s.records].filter(([k])=>k.startsWith('opsAttendance/'))),drum=structuredClone(s.records.get('opsAccounts/drum'));
 const input={studentId:'piano',expectedUpdatedAt:before.updatedAt,units:12,amount:210000,mode:'date',start:day(6)};
 await s.service.saveNextPass(input,'owner');
 const a=s.records.get('opsAccounts/piano'),invoice=s.records.get('opsInvoices/'+a.openInvoiceId);
 assert.equal(a.remaining,balance+12);assert.equal(a.planUnits,12);assert.equal(a.nextPass,null);
 assert.equal(invoice.cycleStart,day(3));assert.equal(invoice.lessonDate,day(3));assert.equal(invoice.creditUnits,0);assert.equal(invoice.reservedPass,false);
 assert.equal(s.load('pass-history').passUnitsOn(a,day(4)),8);assert.equal(s.load('pass-history').passUnitsOn(a,day(3)),12);
 const references=[{studentId:'piano',day:day(3),value:'7',color:''},{studentId:'piano',day:day(1),value:'8',color:''}];
 const seq=s.load('attendance-sequence').attendanceSequence([a],records.map(([,r])=>r),[],{positions:{piano:4},cycleStarts:s.load('pass-history').passCycleStarts([a]),references});
 assert.equal(seq.labels.get('piano_'+day(3)),'1');assert.equal(seq.labels.get('piano_'+day(1)),'2');
 assert.deepEqual([...s.records].filter(([k])=>k.startsWith('opsAttendance/')),records);assert.deepEqual(s.records.get('opsAccounts/drum'),drum);
 await assert.rejects(s.service.saveNextPass(input,'owner'),/변경/);
 await assert.rejects(s.service.saveNextPass({...input,expectedUpdatedAt:a.updatedAt},'owner'),/이미 적용|다른 수강권/);
 assert.equal(s.records.get('opsAccounts/piano').remaining,balance+12);
 const audit=[...s.records.entries()].filter(([k])=>k.startsWith('opsAudit/')).map(([id,r])=>({id,...r}));
 assert.equal(s.load('balance-review').reviewBalance(a,undefined,audit,records.map(([,r])=>r),[invoice]).ledger,balance+12);
 await testPayment(s,{invoiceId:invoice.id,requestId:'retro-paid',amount:210000,method:'현금',expectedInvoiceUpdatedAt:invoice.updatedAt},'owner');
 assert.equal(s.records.get('opsAccounts/piano').remaining,balance+12);
});
test('a backdated reservation without attendance can activate on later entry of a past lesson exactly once',async()=>{
 const s=setup();await s.seed('piano',2);
 await s.service.saveNextPass({studentId:'piano',expectedUpdatedAt:s.records.get('opsAccounts/piano').updatedAt,units:12,amount:210000,mode:'date',start:'2026-09-01'},'owner');
 assert.equal(s.records.get('opsAccounts/piano').remaining,2);assert.ok(s.records.get('opsAccounts/piano').nextPass);
 const record={studentId:'piano',day:'2026-09-03',status:'present',units:1};
 await s.service.recordAttendance(record,'owner');await s.service.recordAttendance(record,'owner');
 const a=s.records.get('opsAccounts/piano');
 assert.equal(a.remaining,13);assert.equal(a.nextPass,null);assert.equal(a.referenceResetFrom,'2026-09-03');
 assert.equal(a.passHistory.at(-1).start,'2026-09-03');
});
test('backdated changes do not silently replace an already applied later pass or paid invoice',async()=>{
 for(const conflict of ['history','invoice']){
  const s=setup();await s.seed('piano',5);
  s.records.set('opsAttendance/piano_2026-09-10',{id:'piano_2026-09-10',studentId:'piano',day:'2026-09-10',status:'present',units:1});
  if(conflict==='history')s.records.get('opsAccounts/piano').passHistory=[{start:'2026-09-12',units:8}];
  else s.records.set('opsInvoices/existing',{id:'existing',studentId:'piano',status:'paid',lessonDate:'2026-09-12',paid:160000});
  const before=structuredClone([...s.records]);
  await assert.rejects(s.service.saveNextPass({studentId:'piano',expectedUpdatedAt:s.records.get('opsAccounts/piano').updatedAt,units:12,amount:210000,mode:'date',start:'2026-09-01'},'owner'),/이미 적용|다른 수강권/);
  assert.deepEqual([...s.records],before);
 }
});

async function withAttendanceProvider(run) {
 const keys=['NHN_APP_KEY','NHN_SECRET_KEY','NHN_SENDER_KEY','NHN_ATTENDANCE_TEMPLATE'];
 const env={...process.env},original=global.fetch,calls=[];
 for(const key of keys)process.env[key]='attendance-test';
 global.fetch=async(url,options)=>{calls.push({url,...options,body:JSON.parse(options.body)});return {ok:true,status:200,json:async()=>({header:{isSuccessful:true},message:{requestId:'attendance-request',sendResults:[{resultCode:0,recipientSeq:1}]}})};};
 try{await run(calls);}finally{global.fetch=original;for(const key of keys){if(env[key]===undefined)delete process.env[key];else process.env[key]=env[key];}}
}
test('new kiosk arrival sends immediately past backlog, exactly once under concurrent workers',async()=>{
 const s=setup();await s.seed('fresh',8);
 for(let n=0;n<8;n++)s.records.set(`opsNotices/old-${n}`,{status:'queued',kind:'attendance',createdAt:'2020-01-01T00:00:00Z'});
 const arrival=await s.service.checkIn('fresh','1234','device');assert.ok(arrival.noticeId);
 await withAttendanceProvider(async calls=>{
  const worker=s.load('notices');await Promise.all([worker.processNotices(arrival.noticeId),worker.processNotices(arrival.noticeId)]);
  assert.equal(calls.length,1);assert.equal(calls[0].body.recipientList[0].resendParameter.isResend,false);
  assert.equal(calls[0].body.recipientList[0].templateParameter.student_name,'가상 학생');
  assert.match(calls[0].body.recipientList[0].templateParameter.attendance_time,/^\d{2}:\d{2}$/);
  assert.equal(calls[0].headers['X-NC-API-IDEMPOTENCY-KEY'].length,64);
  const stored=s.records.get(`opsNotices/${arrival.noticeId}`);assert.equal(stored.status,'submitted');assert.equal(stored.requestId,'attendance-request');assert.equal(stored.recipientSeq,1);
  assert.equal(s.records.get('opsNotices/old-0').status,'queued');
  assert.equal((await s.service.checkIn('fresh','1234','device')).duplicate,true);
  await worker.processNotices(arrival.noticeId);assert.equal(calls.length,1);
 });
});
test('expired, cancelled, missing and manually recorded attendance never sends',async()=>{
 await withAttendanceProvider(async calls=>{
  for(const condition of ['expired','invalid-time','cancelled','missing','manual','wrong-day','wrong-student']){
   const s=setup();await s.seed();const {noticeId}=await s.service.checkIn('student-a','1234','device');
   const key=`opsNotices/${noticeId}`,attendanceKey=`opsAttendance/${noticeId.slice('attendance_'.length)}`;
   if(condition==='expired')s.records.get(key).createdAt=new Date(Date.now()-11*60*1000).toISOString();
   if(condition==='invalid-time')s.records.get(key).createdAt='bad';
   if(condition==='cancelled')s.records.get(attendanceKey).status='cancelled';
   if(condition==='missing')s.records.delete(attendanceKey);
   if(condition==='manual')s.records.get(attendanceKey).source='manual';
   if(condition==='wrong-day')s.records.get(attendanceKey).day='2020-01-01';
   if(condition==='wrong-student')s.records.get(attendanceKey).studentId='someone-else';
   await s.load('notices').processNotices(noticeId);
   assert.equal(calls.length,0,condition);assert.ok(['expired','cancelled'].includes(s.records.get(key).status),condition);
  }
 });
});
test('NHN recipient rejection is failed; incomplete successful response is unknown and never resent',async()=>{
 await withAttendanceProvider(async()=>{
  for(const [body,expected] of [
   [{header:{isSuccessful:true},message:{requestId:'request',sendResults:[{resultCode:-3000,recipientSeq:1}]}},'failed'],
   [{header:{isSuccessful:false,resultCode:-1000}},'failed'],
   [{header:{isSuccessful:true}},'unknown'],
   [{header:{isSuccessful:true},message:{sendResults:[{resultCode:0,recipientSeq:1}]}},'unknown'],
  ]){
   const s=setup();await s.seed();const {noticeId}=await s.service.checkIn('student-a','1234','device');let calls=0;
   global.fetch=async()=>{calls++;return {ok:true,status:200,json:async()=>body};};
   const worker=s.load('notices');await worker.processNotices(noticeId);await worker.processNotices(noticeId);
   assert.equal(s.records.get(`opsNotices/${noticeId}`).status,expected);assert.equal(calls,1);
  }
 });
});
test('missing guardian blocks attendance without preventing check-in or sending',async()=>{
 const s=setup();await s.seed();s.records.get('opsAccounts/student-a').phone='';
 const {noticeId}=await s.service.checkIn('student-a','1234','device');
 await withAttendanceProvider(async calls=>{await s.load('notices').processNotices(noticeId);assert.equal(calls.length,0);assert.equal(s.records.get(`opsNotices/${noticeId}`).status,'blocked');});
});
test('approved Korean attendance template uses student name, time, academy and contact',async()=>{
 const s=setup();await s.seed();s.records.get('opsAccounts/student-a').name='가상 학생 · 피아노';
 const {noticeId}=await s.service.checkIn('student-a','1234','device');
 const contact=process.env.NHN_ATTENDANCE_CONTACT;
 try{await withAttendanceProvider(async calls=>{
  process.env.NHN_ATTENDANCE_TEMPLATE='ATTENDANCE_LOG_V1';process.env.NHN_ATTENDANCE_CONTACT='@위뮤직아카데미음악학원';
  const worker=s.load('notices');assert.equal(worker.noticeConfigured(),true);await worker.processNotices(noticeId);
  assert.equal(calls[0].body.templateCode,'ATTENDANCE_LOG_V1');
  assert.deepEqual(calls[0].body.recipientList[0].templateParameter,{'학원명':'위뮤직아카데미','학생명':'가상 학생','출석시간':s.records.get(`opsNotices/${noticeId}`).parameters.attendance_time,'연락처':'@위뮤직아카데미음악학원'});
 });}finally{if(contact===undefined)delete process.env.NHN_ATTENDANCE_CONTACT;else process.env.NHN_ATTENDANCE_CONTACT=contact;}
});
test('approved template without academy contact is blocked and old blocked attendance is never released into a send',async()=>{
 const s=setup();await s.seed();const {noticeId}=await s.service.checkIn('student-a','1234','device');
 const contact=process.env.NHN_ATTENDANCE_CONTACT;
 try{await withAttendanceProvider(async calls=>{
  process.env.NHN_ATTENDANCE_TEMPLATE='ATTENDANCE_LOG_V1';delete process.env.NHN_ATTENDANCE_CONTACT;
  const worker=s.load('notices');assert.equal(worker.noticeConfigured(),false);await worker.processNotices(noticeId);
  const notice=s.records.get(`opsNotices/${noticeId}`);assert.equal(notice.status,'blocked');assert.equal(calls.length,0);
  notice.createdAt='2020-01-01T00:00:00Z';process.env.NHN_ATTENDANCE_CONTACT='@위뮤직아카데미음악학원';
  await s.service.releaseBlocked('owner');await worker.processNotices(noticeId);
  assert.equal(s.records.get(`opsNotices/${noticeId}`).status,'expired');assert.equal(calls.length,0);
 });}finally{if(contact===undefined)delete process.env.NHN_ATTENDANCE_CONTACT;else process.env.NHN_ATTENDANCE_CONTACT=contact;}
});
test('chat-button attendance template omits contact text and uses Korean variables',async()=>{
 const s=setup();await s.seed();const {noticeId}=await s.service.checkIn('student-a','1234','device');
 const contact=process.env.NHN_ATTENDANCE_CONTACT;
 try{await withAttendanceProvider(async calls=>{
  process.env.NHN_ATTENDANCE_TEMPLATE='ATTENDANCE_LOG_V2';delete process.env.NHN_ATTENDANCE_CONTACT;
  const worker=s.load('notices');assert.equal(worker.noticeConfigured(),true);await worker.processNotices(noticeId);
  assert.equal(calls.length,1);assert.equal(calls[0].body.templateCode,'ATTENDANCE_LOG_V2');
  assert.deepEqual(calls[0].body.recipientList[0].templateParameter,{'학원명':'위뮤직아카데미','학생명':'가상 학생','출석시간':s.records.get(`opsNotices/${noticeId}`).parameters.attendance_time});
 });}finally{if(contact===undefined)delete process.env.NHN_ATTENDANCE_CONTACT;else process.env.NHN_ATTENDANCE_CONTACT=contact;}
});

const approvedAttendanceChatTemplate=()=>({templateCode:'ATTENDANCE_LOG_V2',status:'TSC03',block:false,dormant:false,templateContent:'[#{학원명}] 출석 알림\n\n#{학생명} 학생이 #{출석시간}에 출석했습니다.',templateMessageType:'BA',templateEmphasizeType:'NONE',buttons:[{ordering:1,type:'WL',name:'문의하기',linkMo:'https://pf.kakao.com/_xgfByn/chat',linkPc:'https://pf.kakao.com/_xgfByn/chat'}]});
async function withAttendanceChatCandidate(run){
 const saved={candidate:process.env.NHN_ATTENDANCE_CHAT_TEMPLATE,contact:process.env.NHN_ATTENDANCE_CONTACT};
 try{await withAttendanceProvider(async()=>{
  process.env.NHN_ATTENDANCE_TEMPLATE='ATTENDANCE_LOG_V1';process.env.NHN_ATTENDANCE_CHAT_TEMPLATE='ATTENDANCE_LOG_V2';process.env.NHN_ATTENDANCE_CONTACT='@위뮤직아카데미음악학원';await run();
 });}finally{for(const[key,value]of[['NHN_ATTENDANCE_CHAT_TEMPLATE',saved.candidate],['NHN_ATTENDANCE_CONTACT',saved.contact]]){if(value===undefined)delete process.env[key];else process.env[key]=value;}}
}
test('pending chat-template approval keeps live attendance on the approved original',async()=>{
 await withAttendanceChatCandidate(async()=>{
  const s=setup();await s.seed();const {noticeId}=await s.service.checkIn('student-a','1234','device');let sent;
  global.fetch=async(url,options)=>url.includes('/templates/')?{ok:true,json:async()=>({header:{isSuccessful:true},template:{...approvedAttendanceChatTemplate(),status:'TSC02'}})}:{ok:true,status:200,json:async()=>{sent=JSON.parse(options.body);return{header:{isSuccessful:true},message:{requestId:'old-template',sendResults:[{resultCode:0,recipientSeq:1}]}}}};
  await s.load('notices').processNotices(noticeId);assert.equal(sent.templateCode,'ATTENDANCE_LOG_V1');assert.ok(sent.recipientList[0].templateParameter['연락처']);assert.equal(s.records.get(`opsNotices/${noticeId}`).status,'submitted');
 });
});
test('approved exact chat template switches attendance automatically and shares concurrent approval lookup',async()=>{
 await withAttendanceChatCandidate(async()=>{
  const s=setup();await s.seed();const {noticeId}=await s.service.checkIn('student-a','1234','device');let lookups=0,sends=0;
  global.fetch=async(url,options)=>{if(url.includes('/templates/')){lookups++;return{ok:true,json:async()=>({header:{isSuccessful:true},template:approvedAttendanceChatTemplate()})};}sends++;const body=JSON.parse(options.body);assert.equal(body.templateCode,'ATTENDANCE_LOG_V2');assert.equal('연락처' in body.recipientList[0].templateParameter,false);return{ok:true,json:async()=>({header:{isSuccessful:true},message:{requestId:'new-template',sendResults:[{resultCode:0,recipientSeq:1}]}})};};
  const worker=s.load('notices');await Promise.all([worker.processNotices(noticeId),worker.processNotices(noticeId)]);assert.equal(lookups,1);assert.equal(sends,1);assert.equal(s.records.get(`opsNotices/${noticeId}`).templateCode,'ATTENDANCE_LOG_V2');
 });
});
test('changed destination, blocked template and unavailable approval lookup never interrupt existing attendance template',async()=>{
 await withAttendanceChatCandidate(async()=>{
  for(const condition of ['wrong-url','blocked','wrong-content','network','missing-approval']){
   const s=setup(),template=approvedAttendanceChatTemplate();
   if(condition==='wrong-url')template.buttons[0].linkMo='https://example.com';
   if(condition==='blocked')template.block=true;
   if(condition==='wrong-content')template.templateContent='다른 안내';
   if(condition==='missing-approval')delete template.status;
   global.fetch=async()=>{if(condition==='network')throw Error('timeout');return{ok:true,json:async()=>({header:{isSuccessful:true},template})};};
   assert.equal(await s.load('attendance-template').attendanceTemplate(),'ATTENDANCE_LOG_V1',condition);
  }
 });
});

test('teacher arrival is silent, shared with daily/monthly records and kiosk replay never deducts or notifies again',async()=>{
 const s=setup();await s.seed('piano',8);s.records.get('opsAccounts/piano').subject='피아노';
 const day=s.load('model').seoulDay();
 const results=await Promise.all([s.service.teacherCheckIn({studentId:'piano',day,time:'00:00',units:9},'teacher:t'),s.service.checkIn('piano','1234','device')]);
 assert.equal(results.filter(r=>!r.duplicate).length,1);assert.equal(s.records.get('opsAccounts/piano').remaining,7);
 const row=s.records.get(`opsAttendance/piano_${day}`);assert.equal(row.source,'teacher');assert.equal(row.units,1);assert.equal(row.notificationSuppressed,true);assert.equal(row.arrivalAt,new Date(day+'T00:00:00+09:00').toISOString());
 assert.equal(s.load('daily-checkins').dailyCheckins([row],day).length,1);
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsNotices/attendance_')).length,0);
 await s.service.teacherCheckIn({studentId:'piano',day,time:'00:00'},'teacher:t');assert.equal(s.records.get('opsAccounts/piano').remaining,7);
});
test('teacher time correction does not change balance or day, cancels unsent notice, and rejects stale edits',async()=>{
 const s=setup();await s.seed('piano',8);s.records.get('opsAccounts/piano').subject='피아노';
 const result=await s.service.checkIn('piano','1234','device');const day=s.load('model').seoulDay(),id=`piano_${day}`;
 const old=s.records.get(`opsAttendance/${id}`),balance=s.records.get('opsAccounts/piano').remaining;
 await s.service.correctTeacherAttendanceTime({attendanceId:id,day,time:'00:00',expectedUpdatedAt:old.updatedAt,units:10},'teacher:t');
 const row=s.records.get(`opsAttendance/${id}`);assert.equal(row.day,day);assert.equal(row.units,1);assert.equal(s.records.get('opsAccounts/piano').remaining,balance);assert.equal(row.notificationSuppressed,true);assert.equal(s.records.get(`opsNotices/${result.noticeId}`).status,'cancelled');
 await assert.rejects(s.service.correctTeacherAttendanceTime({attendanceId:id,day,time:'00:01',expectedUpdatedAt:'wrong-revision'},'teacher:t'));
 assert.equal((await s.service.checkIn('piano','1234','device')).duplicate,true);
});
test('teacher scope rejects other instruments, past days, future times and inactive enrollment',async()=>{
 const s=setup();await s.seed('drum',8);s.records.get('opsAccounts/drum').subject='기타';const day=s.load('model').seoulDay();
 await assert.rejects(s.service.teacherCheckIn({studentId:'drum',day,time:'00:00'},'teacher:t'),/피아노/);
 await s.seed('piano',8);s.records.get('opsAccounts/piano').subject='피아노';
 await assert.rejects(s.service.teacherCheckIn({studentId:'piano',day:'2000-01-01',time:'00:00'},'teacher:t'));
 await assert.rejects(s.service.teacherCheckIn({studentId:'piano',day,time:'25:00'},'teacher:t'));
 s.records.get('students/piano').lifecycle={status:'paused',until:'2999-01-01'};
 await assert.rejects(s.service.teacherCheckIn({studentId:'piano',day,time:'00:00'},'teacher:t'),/휴원/);
 assert.equal(s.records.get('opsAccounts/piano').remaining,8);assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsAttendance/')).length,0);
});
test('teacher completes a reserved makeup once without double charging the original paid absence',async()=>{
 const s=setup();await s.seed('piano',8);s.records.get('opsAccounts/piano').subject='피아노';const day=s.load('model').seoulDay(),relatedDay=s.load('model').seoulDay(new Date(Date.now()-86400000));
 await s.service.recordAttendance({studentId:'piano',day:relatedDay,status:'late_cancel',units:1},'owner');
 await s.service.recordAttendance({studentId:'piano',day,status:'makeup_reserved',units:0,relatedDay},'owner');
 await s.service.teacherCheckIn({studentId:'piano',day,time:'00:00'},'teacher:t');
 const row=s.records.get(`opsAttendance/piano_${day}`);assert.equal(row.status,'makeup');assert.equal(row.relatedDay,relatedDay);assert.equal(row.units,0);assert.equal(row.source,'teacher');assert.equal(s.records.get('opsAccounts/piano').remaining,7);
 assert.equal((await s.service.checkIn('piano','1234','device')).duplicate,true);
});
test('teacher confirms a pre-recorded monthly attendance without charging twice',async()=>{
 const s=setup();await s.seed('piano',8);s.records.get('opsAccounts/piano').subject='피아노';const day=s.load('model').seoulDay();
 await s.service.recordAttendance({studentId:'piano',day,status:'present',units:1},'owner');assert.equal(s.records.get('opsAccounts/piano').remaining,7);
 await s.service.teacherCheckIn({studentId:'piano',day,time:'00:00'},'teacher:t');
 const row=s.records.get(`opsAttendance/piano_${day}`);assert.equal(row.source,'teacher');assert.equal(row.units,1);assert.equal(s.records.get('opsAccounts/piano').remaining,7);
 assert.equal((await s.service.checkIn('piano','1234','device')).duplicate,true);assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsNotices/attendance_')).length,0);
});
test('teacher correction cannot modify another instrument and suppressed arrivals cannot send if requeued',async()=>{
 const s=setup();await s.seed('drum',8);s.records.get('opsAccounts/drum').subject='기타';const day=s.load('model').seoulDay();await s.service.checkIn('drum','1234','device');
 const drum=s.records.get(`opsAttendance/drum_${day}`);await assert.rejects(s.service.correctTeacherAttendanceTime({attendanceId:drum.id,day,time:'00:00',expectedUpdatedAt:drum.updatedAt},'teacher:t'),/피아노/);
 await s.seed('piano',8);s.records.get('opsAccounts/piano').subject='피아노';const {noticeId}=await s.service.checkIn('piano','1234','device');const row=s.records.get(`opsAttendance/piano_${day}`);
 await s.service.correctTeacherAttendanceTime({attendanceId:row.id,day,time:'00:00',expectedUpdatedAt:row.updatedAt},'teacher:t');s.records.get(`opsNotices/${noticeId}`).status='queued';
 await withAttendanceProvider(async calls=>{await s.load('notices').processNotices(noticeId);assert.equal(calls.length,0);assert.equal(s.records.get(`opsNotices/${noticeId}`).status,'cancelled');});
});


// Synthetic fixture date, plus the optimistic revision a real refreshed form sends.
async function testPayment(s,input,actor){
 const invoice=s.records.get('opsInvoices/'+input.invoiceId);
 return s.service.payment({expectedInvoiceUpdatedAt:invoice?.updatedAt||'',lessonDate:invoice?.lessonDate||invoice?.cycleStart||input.paymentDate||s.load('model').seoulDay(),...input},actor);
}
// Pass identity regressions: no external payment provider or notification calls.
test('pass identity: unpaid first attendance grants once, late split receipts never add lessons',async()=>{
 const s=setup(),day=s.load('model').seoulDay();await s.seed('p',0);await s.service.createInvoice('p','owner');
 const id=s.records.get('opsAccounts/p').openInvoiceId;
 await s.service.checkIn('p','1234','device');
 assert.equal(s.records.get('opsAccounts/p').remaining,7);assert.equal(s.records.get(`opsAttendance/p_${day}`).passId,id);
 const inv=()=>s.records.get(`opsInvoices/${id}`);
 await s.service.payment({invoiceId:id,requestId:'a',amount:60000,method:'카드',expectedInvoiceUpdatedAt:inv().updatedAt},'owner');
 const input={invoiceId:id,requestId:'b',amount:100000,method:'카드',expectedInvoiceUpdatedAt:inv().updatedAt};
 await Promise.all([s.service.payment(input,'owner'),s.service.payment(input,'owner')]);
 assert.equal(s.records.get('opsAccounts/p').remaining,7);assert.equal(inv().status,'paid');
 assert.equal([...s.records.values()].filter(x=>x.action==='allocate-pass').length,1);
 await assert.rejects(s.service.payment({...input,requestId:'c',expectedInvoiceUpdatedAt:inv().updatedAt},'owner'),/청구 상태/);
 assert.equal([...s.records.keys()].filter(x=>x.startsWith('opsPayments/')).length,2);
 const paid=s.load('attendance-appearance').confirmedPassLessons([inv()],[s.records.get(`opsAttendance/p_${day}`)],{p:[day]},{},new Map([[`p_${day}`,'1']]));assert.ok(paid.has(`p_${day}`));
});
test('pass identity: cancellation and repayment change money only, and preserve attendance',async()=>{
 const s=setup();await s.seed('p',0);await s.service.checkIn('p','1234','device');const a=s.records.get('opsAccounts/p'),id=a.currentPassId;
 await s.service.payment({invoiceId:id,requestId:'receipt-pass',amount:160000,method:'현금',expectedInvoiceUpdatedAt:s.records.get(`opsInvoices/${id}`).updatedAt},'owner');
 const before=[...s.records.entries()].filter(([k])=>k.startsWith('opsAttendance/'));
 const input=receiptCancellationInput(s,'receipt-pass');await Promise.all([s.service.cancelPayment(input,'owner'),s.service.cancelPayment(input,'owner')]);
 assert.equal(s.records.get('opsAccounts/p').remaining,7);assert.equal(s.records.get('opsPayments/receipt-pass').revertedUnits,0);
 await s.service.payment({invoiceId:id,requestId:'repay-pass',amount:160000,method:'현금',expectedInvoiceUpdatedAt:s.records.get(`opsInvoices/${id}`).updatedAt},'owner');
 assert.equal(s.records.get('opsAccounts/p').remaining,7);assert.deepEqual([...s.records.entries()].filter(([k])=>k.startsWith('opsAttendance/')),before);
});
test('pass identity: unlinked paid receipt blocks a duplicate bill but never blocks attendance',async()=>{
 const s=setup(),day=s.load('model').seoulDay();await s.seed('p',7);const old={id:'legacy-paid',studentId:'p',name:'학생',units:8,amount:160000,paid:160000,status:'paid',needsReview:false,createdAt:day+'T00:00:00Z'};s.records.set('opsInvoices/legacy-paid',old);
 const a=s.records.get('opsAccounts/p'),before=structuredClone([...s.records]);
 await assert.rejects(s.service.prepareUpcomingInvoice({studentId:'p',lessonDate:day,expectedUpdatedAt:a.updatedAt,expectedScheduleUpdatedAt:''},'owner'),/연결 확인/);
 await assert.rejects(s.service.createInvoice('p','owner'),/연결 확인/);
 await assert.rejects(s.service.monthlyPayment({studentId:'p',lessonDate:day,requestId:'dup',amount:160000,invoiceAmount:160000,method:'현금',addUnits:false,passAllocation:'activate',expectedUpdatedAt:a.updatedAt},'owner'),/연결 확인/);
 assert.deepEqual([...s.records],before);await s.service.checkIn('p','1234','device');assert.equal(s.records.get('opsAccounts/p').remaining,6);
 await s.service.monthlyPayment({studentId:'p',invoiceId:old.id,lessonDate:day,linkOnly:true,requestId:'link',expectedInvoiceUpdatedAt:''},'owner');
 assert.equal(s.records.get('opsInvoices/legacy-paid').passId,old.id);assert.equal(s.records.get('opsAccounts/p').remaining,6);
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsPayments/')).length,0);
});
test('pass identity: two screens cannot open and collect two passes for the same first day',async()=>{
 const s=setup(),day=s.load('model').seoulDay();await s.seed('p',0);const a=s.records.get('opsAccounts/p');
 const common={studentId:'p',lessonDate:day,amount:160000,invoiceAmount:160000,method:'현금',addUnits:false,passAllocation:'activate',expectedUpdatedAt:a.updatedAt};
 const results=await Promise.allSettled(['screen-a','screen-b'].map(requestId=>s.service.monthlyPayment({...common,requestId},'owner')));
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(s.records.get('opsAccounts/p').remaining,8);
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsInvoices/')).length,1);assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsPayments/')).length,1);
});
test('pass identity: prepayment waits for depletion and activates once on arrival',async()=>{
 const s=setup(),day=s.load('model').seoulDay();await s.seed('p',1);await s.service.createInvoice('p','owner');const id=s.records.get('opsAccounts/p').openInvoiceId;
 await s.service.linkInvoiceLesson({invoiceId:id,lessonDate:day},'owner');
 await s.service.payment({invoiceId:id,requestId:'prepaid-pass',amount:160000,method:'카드',expectedInvoiceUpdatedAt:s.records.get(`opsInvoices/${id}`).updatedAt},'owner');
 assert.equal(s.records.get('opsAccounts/p').remaining,1);
 // Simulate the previous pass's last lesson already consumed before today's arrival.
 s.records.get('opsAccounts/p').remaining=0;
 await Promise.all([s.service.checkIn('p','1234','device'),s.service.checkIn('p','1234','device')]);
 assert.equal(s.records.get('opsAccounts/p').remaining,7);assert.equal(s.records.get(`opsAttendance/p_${day}`).passId,id);
});
test('pass identity: historical edits and makeup cannot allocate a new regular pass',()=>{
 const s=setup(),{lessonPass}=s.load('pass-link');const a={id:'p',name:'p',remaining:0,planUnits:8,planAmount:160000,currentPassId:'old',currentPassStart:'2026-10-01',lastPassLessonDay:'2026-10-28'};
 assert.equal(lessonPass(a,[],'2026-10-19',1,undefined,'stamp','new').invoice,undefined);
 assert.equal(lessonPass(a,[],'2026-10-29',0,undefined,'stamp','new').invoice,undefined);
 assert.equal(lessonPass(a,[],'2026-10-28',2,{units:1,passId:'old'},'stamp','new').passId,'old');
});
test('pass identity: a renamed first day retains the identity and rejects a second bill at its attendance',async()=>{
 const s=setup(),day=s.load('model').seoulDay();await s.seed('p',0);await s.service.checkIn('p','1234','device');const a=s.records.get('opsAccounts/p'),id=a.currentPassId,inv=s.records.get(`opsInvoices/${id}`);
 await s.service.linkInvoiceLesson({invoiceId:id,lessonDate:'2026-10-01',expectedUpdatedAt:inv.updatedAt},'owner');assert.equal(s.records.get(`opsInvoices/${id}`).passId,id);
 const result=await s.service.prepareUpcomingInvoice({studentId:'p',lessonDate:day,expectedUpdatedAt:a.updatedAt,expectedScheduleUpdatedAt:''},'owner');assert.equal(result.id,id);
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsInvoices/')).length,1);
});
test('pass identity: pending passes survive partial plan changes and activated units cannot be regranted',()=>{
 const s=setup(),{allocatedPass,passInvoice}=s.load('pass-link');const a={id:'p',remaining:0};const i=passInvoice({id:'i',studentId:'p',units:8,amount:160000,status:'open'},false,'stamp');
 const one=allocatedPass(a,i,'2026-10-01','stamp');const two=allocatedPass(one.account,one.invoice,'2026-10-02','next');assert.equal(two.account.remaining,8);assert.equal(two.invoice.passId,'i');
});

test('pass identity: missed regular lessons advance the cycle while preserving makeup credits',()=>{
 const s=setup(),{nextRecordedCycle,lessonPass,passInvoice}=s.load('pass-link');const a={id:'p',name:'p',planUnits:2,planAmount:160000,remaining:1,currentPassId:'old',currentPassStart:'2026-10-01',lastPassLessonDay:'2026-10-02'};
 const rows=[{studentId:'p',day:'2026-10-01',status:'present',units:1},{studentId:'p',day:'2026-10-02',status:'absent',units:0}],next={studentId:'p',day:'2026-10-03',status:'present',units:1};
 const start=nextRecordedCycle(a,rows,next);assert.equal(start,'2026-10-03');const change=lessonPass(a,[],next.day,1,undefined,'stamp','new',start);assert.equal(change.account.remaining,3);assert.equal(change.passId,'new');
 assert.equal(nextRecordedCycle(a,rows,{...next,status:'makeup'}),'');
});
test('pass identity: consuming the old pass after prepayment does not create a second pending pass',async()=>{
 const s=setup(),today=s.load('model').seoulDay();await s.seed('p',1);await s.service.createInvoice('p','owner');const id=s.records.get('opsAccounts/p').openInvoiceId;
 await s.service.linkInvoiceLesson({invoiceId:id,lessonDate:today},'owner');await s.service.payment({invoiceId:id,requestId:'prepay-end',amount:160000,method:'카드',expectedInvoiceUpdatedAt:s.records.get(`opsInvoices/${id}`).updatedAt},'owner');
 await s.service.checkIn('p','1234','device');assert.equal(s.records.get('opsAccounts/p').remaining,0);assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsInvoices/')).length,1);
 const pending=s.records.get(`opsInvoices/${id}`);assert.equal(pending.allocationState,'pending');assert.equal(pending.allocatedUnits,0);
 const activated=s.load('pass-link').allocatedPass(s.records.get('opsAccounts/p'),pending,today,'later');assert.equal(activated.invoice.allocatedUnits,8);
});

test('reserved makeup on an exhausted balance never activates a fresh regular pass',async()=>{
 const s=setup();await s.seed('p',0);const today=s.load('model').seoulDay(),yesterday=new Date(Date.parse(today)-86400000).toISOString().slice(0,10);
 await s.service.recordAttendance({studentId:'p',day:yesterday,status:'travel',units:0},'owner');
 await s.service.recordAttendance({studentId:'p',day:today,status:'makeup_reserved',units:0,relatedDay:yesterday},'owner');
 await s.service.checkIn('p','1234','device');assert.equal(s.records.get('opsAccounts/p').remaining,-1);
 assert.equal([...s.records.values()].filter(x=>x.action==='allocate-pass').length,0);
});
test('demo uses the same once-only pass allocation and receipt cancellation semantics',()=>{
 const s=setup(),ex={};const code=ts.transpileModule(fs.readFileSync('src/components/operations/demo.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 new Function('require','exports',code)(id=>s.load(id.split('/').at(-1)),ex);
 let data=ex.sample();data.accounts[0].remaining=0;
 data=ex.demoAction(data,{action:'demoCheckIn',studentId:'demo-a'}).data;
 const a=data.accounts[0],i=data.invoices.find(i=>i.id===a.currentPassId);assert.equal(a.remaining,7);assert.ok(i);
 data=ex.demoAction(data,{action:'payment',invoiceId:i.id,requestId:'demo-receipt',amount:160000,method:'현금'}).data;
 assert.equal(data.accounts[0].remaining,7);
 const paid=[...data.invoices,...(data.settledInvoices||[])].find(x=>x.id===i.id);
 data=ex.demoAction(data,{action:'cancelPayment',paymentId:'demo-receipt',expectedPaid:160000,expectedInvoiceUpdatedAt:paid.updatedAt,expectedAccountUpdatedAt:data.accounts[0].updatedAt}).data;
 assert.equal(data.accounts[0].remaining,7);assert.equal(data.payments[0].revertedUnits,0);
});

test('settings cannot overwrite an existing pass length or its chronology',async()=>{
 const s=setup();await s.seed('p',3);await s.service.createInvoice('p','owner');
 Object.assign(s.records.get('opsAccounts/p'),{initialPlanUnits:12,passHistory:[{start:'2026-10-20',units:8}],referenceResetFrom:'2026-10-20'});
 const before=structuredClone([...s.records]);
 for(const units of [4,12,16])await assert.rejects(s.service.configure({studentId:'p',planUnits:units,planAmount:210000,phone:'01000001234',phones:['1234']},'owner'),/수강권 관리/);
 assert.deepEqual([...s.records],before);
 await s.service.configure({studentId:'p',planUnits:8,planAmount:160000,phone:'01000001234',phones:['1234']},'owner');
 const a=s.records.get('opsAccounts/p');assert.equal(a.remaining,3);assert.equal(a.initialPlanUnits,12);assert.equal(a.referenceResetFrom,'2026-10-20');assert.deepEqual(a.passHistory,[{start:'2026-10-20',units:8}]);
});
test('a smaller pass starts at one after the old twelfth lesson and overrides stale spreadsheet anchors',()=>{
 const s=setup(),{attendanceSequence:seq}=s.load('attendance-sequence');
 const account={id:'p',planUnits:8,initialPlanUnits:12,passHistory:[{start:'2026-10-20',units:8}]};
 const row=day=>({studentId:'p',day,units:1,status:'present'});
 const refs=[['2026-10-14','11'],['2026-10-17','12'],['2026-10-20','5'],['2026-10-28','6']].map(([day,value])=>({studentId:'p',day,value,color:''}));
 const records=['2026-10-17','2026-10-20','2026-10-28'].map(row);
 const result=seq([account],records,[],{positions:{},references:refs,cycleStarts:[{studentId:'p',day:'2026-10-20'}]});
 assert.equal(result.labels.get('p_2026-10-17'),'12');assert.equal(result.labels.get('p_2026-10-20'),'1');assert.equal(result.labels.get('p_2026-10-28'),'2');
 assert.deepEqual(result.cycleFirstDays.p,['2026-10-20']);
 const next=seq([account],[row('2026-11-02')],[],{...result,cycleStarts:[]});assert.equal(next.labels.get('p_2026-11-02'),'3');
});
test('multiple dated changes preserve the original plan and restart increasing and decreasing passes',()=>{
 const s=setup(),{attendanceSequence:seq}=s.load('attendance-sequence');
 const account={id:'p',planUnits:4,initialPlanUnits:8,passHistory:[{start:'2026-10-02',units:12},{start:'2026-10-20',units:4}]};
 const records=['2026-09-30','2026-10-02','2026-10-03','2026-10-20','2026-10-21'].map(day=>({studentId:'p',day,units:1,status:'present'}));
 const result=seq([account],records,[{studentId:'p',day:'2026-09-29',value:'7',color:''}]);
 assert.deepEqual([...result.labels.values()],['8','1','2','1','2']);
 assert.equal(s.load('pass-history').passUnitsOn(account,'2026-09-30'),8);
 assert.equal(s.load('pass-history').passUnitsOn(account,'2026-10-03'),12);
});
test('decreasing a twelve-lesson pass to eight on check-in restarts at one and credits only once',async()=>{
 const s=setup();await s.seed('piano',0);
 const current=s.records.get('opsAccounts/piano');current.planUnits=12;current.planAmount=180000;
 const today=s.load('model').seoulDay(),yesterday=new Date(Date.parse(today)-86400000).toISOString().slice(0,10);
 await s.service.saveNextPass({studentId:'piano',expectedUpdatedAt:current.updatedAt,units:8,amount:160000,mode:'depleted'},'owner');
 const id=s.records.get('opsAccounts/piano').nextPass.invoiceId;
 await s.service.checkIn('piano','1234','device');await s.service.checkIn('piano','1234','device');
 const a=s.records.get('opsAccounts/piano');assert.equal(a.planUnits,8);assert.equal(a.remaining,7);assert.equal(a.initialPlanUnits,12);
 const record=s.records.get(`opsAttendance/piano_${today}`);
 const result=s.load('attendance-sequence').attendanceSequence([a],[record],[{studentId:'piano',day:yesterday,value:'12',color:''}]);
 assert.equal(result.labels.get(`piano_${today}`),'1');
 const invoice=s.records.get(`opsInvoices/${id}`);
 await testPayment(s,{invoiceId:id,requestId:'smaller-pass-paid',amount:160000,method:'현금',expectedInvoiceUpdatedAt:invoice.updatedAt},'owner');
 assert.equal(s.records.get('opsAccounts/piano').remaining,7);assert.equal(s.records.get(`opsInvoices/${id}`).status,'paid');
});

test('invoice review records why the balance changed and keeps the approved invoice without altering money or lessons',async()=>{
 const s=setup();await s.seed('p',0);await s.service.createInvoice('p','owner');
 const a=s.records.get('opsAccounts/p'),id=a.openInvoiceId;
 await s.service.correctRemaining({studentId:'p',requestId:'review-balance',remaining:3,expectedRemaining:0,expectedUpdatedAt:a.updatedAt},'owner');
 const i=s.records.get(`opsInvoices/${id}`),{invoiceReviewMessage,invoiceReviewRevision}=s.load('invoice-review');
 assert.deepEqual(i.reviewReason,{kind:'balance_changed',beforeRemaining:0,afterRemaining:3});
 assert.equal(invoiceReviewMessage(i),'잔여 횟수가 변경됐어요. 기존 청구를 유지할까요?');
 const account=structuredClone(s.records.get('opsAccounts/p'));
 await s.service.invoiceAction({action:'confirmInvoice',invoiceId:id,expectedReviewRevision:invoiceReviewRevision(i)},'owner');
 const after=s.records.get(`opsInvoices/${id}`);assert.equal(after.needsReview,false);assert.equal(after.status,'open');assert.equal(after.paid,0);assert.equal(after.amount,i.amount);
 assert.deepEqual(s.records.get('opsAccounts/p'),account);
 assert.equal([...s.records.keys()].some(k=>/^ops(Payments|Notices)\//.test(k)),false);
});
test('attendance cancellation and unit corrections include their date and before/after remaining in invoice review',async()=>{
 for(const action of ['recordAttendance','adjust']){
 const s=setup();await s.seed('p',2);const day=s.load('model').seoulDay();
 await s.service.recordAttendance({studentId:'p',day,status:'present',units:2},'owner');
 const a=s.records.get('opsAccounts/p'),old=s.records.get(`opsAttendance/p_${day}`),id=a.openInvoiceId;
 if(action==='recordAttendance'){
  const response=await s.service.recordAttendance({studentId:'p',day,status:'cancelled',units:0,expectedUpdatedAt:old.updatedAt},'owner');
  assert.deepEqual(response.invoices[0].reviewReason,{kind:'attendance_cancelled',day,beforeRemaining:0,afterRemaining:2});
 }else await s.service.adjust({attendanceId:`p_${day}`,units:0},'owner');
 const i=s.records.get(`opsInvoices/${id}`);assert.equal(i.reviewReason.day,day);assert.equal(i.reviewReason.beforeRemaining,0);assert.equal(i.reviewReason.afterRemaining,2);
 assert.match(s.load('invoice-review').invoiceReviewMessage(i),action==='recordAttendance'?/출석이 취소/:/차감 횟수가 변경/);
 }
});
test('review choices reject stale details and cancelling a reviewed invoice cancels its held notice without touching lessons',async()=>{
 const s=setup();await s.seed('p',0);await s.service.createInvoice('p','owner');
 const a=s.records.get('opsAccounts/p'),id=a.openInvoiceId;
 await s.service.correctRemaining({studentId:'p',requestId:'review-1',remaining:2,expectedRemaining:0,expectedUpdatedAt:a.updatedAt},'owner');
 const {invoiceReviewRevision}=s.load('invoice-review'),old=invoiceReviewRevision(s.records.get(`opsInvoices/${id}`)),owner=s.records.get('opsAccounts/p');
 await s.service.correctRemaining({studentId:'p',requestId:'review-2',remaining:3,expectedRemaining:2,expectedUpdatedAt:owner.updatedAt},'owner');
 for(const action of ['confirmInvoice','cancelInvoice'])await assert.rejects(s.service.invoiceAction({action,invoiceId:id,expectedReviewRevision:old},'owner'),/변경/);
 assert.equal(s.records.get(`opsInvoices/${id}`).needsReview,true);
 s.records.set(`opsNotices/billing_${id}`,{status:'review'});
 await s.service.invoiceAction({action:'cancelInvoice',invoiceId:id,expectedReviewRevision:invoiceReviewRevision(s.records.get(`opsInvoices/${id}`))},'owner');
 assert.equal(s.records.get(`opsInvoices/${id}`).status,'cancelled');assert.equal(s.records.get(`opsNotices/billing_${id}`).status,'cancelled');
 assert.equal(s.records.get('opsAccounts/p').remaining,3);assert.equal(s.records.get('opsAccounts/p').openInvoiceId,null);
 assert.equal([...s.records.keys()].some(k=>k.startsWith('opsPayments/')),false);
});
test('legacy review has an honest fallback and partial receipts cannot be discarded through review',async()=>{
 const s=setup();await s.seed('p',0);await s.service.createInvoice('p','owner');const id=s.records.get('opsAccounts/p').openInvoiceId;
 const i=s.records.get(`opsInvoices/${id}`);Object.assign(i,{needsReview:true,paid:10000});
 assert.equal(s.load('invoice-review').invoiceReviewMessage(i),'기존 청구 내용을 다시 확인해주세요.');
 const before=structuredClone([...s.records]);
 await assert.rejects(s.service.invoiceAction({action:'cancelInvoice',invoiceId:id,expectedReviewRevision:s.load('invoice-review').invoiceReviewRevision(i)},'owner'),/수납된 청구/);
 assert.deepEqual([...s.records],before);
});
test('review invoices stay visible after a balance increase until the owner chooses, without showing paid or inactive courses',()=>{
 const s=setup(),{finalLessonInvoices}=s.load('upcoming-billing');
 const data={accounts:[{id:'p',active:true,planUnits:8,remaining:6}],students:[{id:'p'}],attendance:[],legacyAttendance:[]};
 const i={id:'review',studentId:'p',status:'open',needsReview:true,units:8,amount:160000,paid:0,createdAt:'2026-10-01T00:00:00Z'};
 assert.equal(finalLessonInvoices(data,[i],'2026-10-29').length,1);
 assert.equal(finalLessonInvoices(data,[{...i,needsReview:false}],'2026-10-29').length,0);
 assert.equal(finalLessonInvoices(data,[{...i,status:'paid'}],'2026-10-29').length,0);
 assert.equal(finalLessonInvoices({...data,accounts:[{...data.accounts[0],active:false}]},[i],'2026-10-29').length,0);
});
test('note-only attendance edits do not create a misleading invoice review',async()=>{
 const s=setup();await s.seed('p',3);const day=s.load('model').seoulDay();
 await s.service.recordAttendance({studentId:'p',day,status:'present',units:1},'owner');await s.service.createInvoice('p','owner');
 const id=s.records.get('opsAccounts/p').openInvoiceId;
 await s.service.adjust({attendanceId:`p_${day}`,units:1,note:'비고만 수정'},'owner');
 assert.equal(s.records.get(`opsInvoices/${id}`).needsReview,false);assert.equal(s.records.get(`opsInvoices/${id}`).reviewReason,undefined);
});

function unifiedReceipt(s, invoice, extra={}) {
 return {studentId:invoice.studentId,invoiceId:invoice.id,lessonDate:'2026-10-24',requestId:'unified',expectedUpdatedAt:s.records.get('opsAccounts/'+invoice.studentId).updatedAt,expectedInvoiceUpdatedAt:invoice.updatedAt||'',amount:invoice.amount-invoice.paid,method:'카드',paymentDate:'2026-10-29',passAllocation:'activate',...extra};
}
async function unlinkedDrum(s, remaining=-1, extra={}) {
 await s.seed('drum',remaining);
 Object.assign(s.records.get('opsAccounts/drum'),{planUnits:4,planAmount:180000});
 const invoice={id:'drum-pass',studentId:'drum',name:'테스트 · 드럼',units:4,amount:180000,paid:0,status:'open',needsReview:false,linkReview:true,createdAt:'2026-10-24T00:00:00Z',...extra};
 s.records.set('opsInvoices/'+invoice.id,invoice);
 return invoice;
}
test('unified receipt links a reviewed legacy pass and allocates exactly once across concurrent retries, split payments and cancellation',async()=>{
 const s=setup(),invoice=await unlinkedDrum(s);await s.seed('other',7);
 const other=structuredClone(s.records.get('opsAccounts/other'));
 s.records.set('opsAttendance/drum_2026-10-24',{studentId:'drum',day:'2026-10-24',status:'present',units:1});
 const attendance=structuredClone(s.records.get('opsAttendance/drum_2026-10-24'));
 const first=unifiedReceipt(s,invoice,{amount:60000});
 await Promise.all([s.service.monthlyPayment(first,'owner'),s.service.monthlyPayment(first,'owner')]);
 let saved=s.records.get('opsInvoices/drum-pass');
 assert.equal(saved.lessonDate,'2026-10-24');assert.equal(saved.linkReview,false);assert.equal(saved.passId,invoice.id);assert.equal(saved.allocationState,'allocated');assert.equal(saved.allocatedUnits,4);
 assert.equal(s.records.get('opsAccounts/drum').remaining,3);
 assert.equal(s.records.get('opsPayments/unified').paymentDate,'2026-10-29');assert.equal(s.records.get('opsPayments/unified').method,'카드');
 await assert.rejects(s.service.monthlyPayment({...first,requestId:'stale-screen'},'owner'),/변경/);
 await s.service.monthlyPayment(unifiedReceipt(s,saved,{requestId:'remaining'}),'owner');
 saved=s.records.get('opsInvoices/drum-pass');
 assert.equal(saved.status,'paid');assert.equal(s.records.get('opsAccounts/drum').remaining,3);
 await s.service.cancelPayment({paymentId:'unified',expectedPaid:saved.paid,expectedInvoiceUpdatedAt:saved.updatedAt,expectedAccountUpdatedAt:s.records.get('opsAccounts/drum').updatedAt},'owner');
 saved=s.records.get('opsInvoices/drum-pass');
 await s.service.monthlyPayment(unifiedReceipt(s,saved,{requestId:'repay'}),'owner');
 assert.equal(s.records.get('opsAccounts/drum').remaining,3);
 assert.equal([...s.records.values()].filter(r=>r.action==='allocate-pass').length,1);
 assert.equal([...s.records.values()].filter(r=>r.action==='invoice-lesson-date').length,1);
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsInvoices/')).length,1);
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsPayments/')).length,3);
 assert.deepEqual(s.records.get('opsAccounts/other'),other);assert.deepEqual(s.records.get('opsAttendance/drum_2026-10-24'),attendance);
 assert.equal([...s.records.keys()].some(k=>k.startsWith('opsNotices/')),false);
});
test('unified receipt never regrants an allocated pass even if activate is requested',async()=>{
 for(const extra of [{passId:'stable-pass',allocationState:'allocated',allocatedUnits:4,allocationAt:'2026-10-24T00:00:00Z'},{creditUnits:0}]){
  const s=setup(),invoice=await unlinkedDrum(s,3,extra);
  await s.service.monthlyPayment(unifiedReceipt(s,invoice),'owner');
  assert.equal(s.records.get('opsAccounts/drum').remaining,3);assert.equal(s.records.get('opsInvoices/drum-pass').linkReview,false);
  assert.equal([...s.records.values()].filter(r=>r.action==='allocate-pass').length,0);
 }
});
test('unified receipt lets an owner keep imported units or activate an identified pending pass once',async()=>{
 for(const [allocation,remaining,extra] of [['already',2,{}],['pending',-2,{}],['activate',2,{passId:'drum-pass',allocationState:'pending',allocatedUnits:0}]]){
  const s=setup(),invoice=await unlinkedDrum(s,allocation==='already'?2:-2,extra);
  const input=unifiedReceipt(s,invoice,{passAllocation:allocation});await s.service.monthlyPayment(input,'owner');await s.service.monthlyPayment(input,'owner');
  assert.equal(s.records.get('opsAccounts/drum').remaining,remaining);
  assert.equal(s.records.get('opsInvoices/drum-pass').allocationState,allocation==='pending'?'pending':'allocated');
 }
});
test('unified receipt rolls back the link, allocation and audit when payment validation fails',async()=>{
 for(const extra of [{amount:180001},{amount:0},{expectedInvoiceUpdatedAt:'stale'},{passAllocation:null}]){
  const s=setup(),invoice=await unlinkedDrum(s);const before=structuredClone(s.records);
  await assert.rejects(s.service.monthlyPayment(unifiedReceipt(s,invoice,extra),'owner'));
  assert.deepEqual(s.records,before);
 }
});
test('unified receipt rejects another linked invoice, another unresolved receipt and a conflicting attendance pass',async()=>{
 for(const conflict of ['date','identity','receipt','attendance','wrong-date']){
  const s=setup(),invoice=await unlinkedDrum(s,-1,conflict==='identity'?{passId:'same',allocationState:'allocated'}:conflict==='wrong-date'?{lessonDate:'2026-09-01'}:{});
  if(conflict==='date')s.records.set('opsInvoices/other',{...invoice,id:'other',lessonDate:'2026-10-24',linkReview:false});
  if(conflict==='identity')s.records.set('opsInvoices/other',{...invoice,id:'other',lessonDate:'2026-09-01',linkReview:false});
  if(conflict==='receipt')s.records.set('opsInvoices/other',{...invoice,id:'other',paid:180000,status:'paid'});
  if(conflict==='attendance')s.records.set('opsAttendance/drum_2026-10-24',{passId:'other-pass'});
  const before=structuredClone(s.records);await assert.rejects(s.service.monthlyPayment(unifiedReceipt(s,invoice),'owner'));assert.deepEqual(s.records,before);
 }
});
test('unified receipt resolves a paid same-day review without another receipt or changing pending allocation',async()=>{
 const s=setup(),invoice=await unlinkedDrum(s,3,{passId:'drum-pass',allocationState:'pending',lessonDate:'2026-10-24',paid:180000,status:'paid'});
 const account=structuredClone(s.records.get('opsAccounts/drum'));
 const input=unifiedReceipt(s,invoice,{linkOnly:true});
 await s.service.monthlyPayment(input,'owner');await s.service.monthlyPayment(input,'owner');
 assert.equal(s.records.get('opsInvoices/drum-pass').linkReview,false);assert.equal(s.records.get('opsInvoices/drum-pass').allocationState,'pending');
 assert.deepEqual(s.records.get('opsAccounts/drum'),account);assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsPayments/')).length,0);
 assert.equal([...s.records.values()].filter(r=>r.action==='invoice-lesson-date').length,1);
});
test('unified receipt does not replace a later current pass when linking and settling an older pass',async()=>{
 const s=setup(),invoice=await unlinkedDrum(s,3);
 Object.assign(s.records.get('opsAccounts/drum'),{currentPassId:'newer',currentPassStart:'2026-10-29'});
 await s.service.monthlyPayment(unifiedReceipt(s,invoice,{passAllocation:'already'}),'owner');
 const account=s.records.get('opsAccounts/drum');assert.equal(account.currentPassId,'newer');assert.equal(account.currentPassStart,'2026-10-29');assert.equal(account.remaining,3);
});

test('billing dates use the unpaid first attendance before a late-created invoice, without changing money',()=>{
 const s=setup(),{attendanceInvoiceDates}=s.load('billing-attendance');
 const invoice={id:'late-bill',studentId:'p',name:'학생',status:'open',units:12,amount:170000,paid:0,needsReview:false,createdAt:'2026-10-28T04:00:00Z'};
 const data={day:'2026-10-30',students:[{id:'p'}],accounts:[{id:'p',planUnits:12,active:true,remaining:-2}],invoices:[invoice],settledInvoices:[],legacyAttendance:[],attendance:[
  {studentId:'p',day:'2026-10-27',status:'present',units:1,unpaidCycleStart:'2026-10-27',at:'2026-10-27T03:00:00Z'},
  {studentId:'p',day:'2026-10-28',status:'present',units:1,unpaidCycleStart:'2026-10-27',at:'2026-10-28T03:00:00Z'},
 ],sequenceContext:{positions:{p:12},cycleStarts:[]}};
 const before=structuredClone(data);
 assert.equal(attendanceInvoiceDates(data,'2026-10-30')[invoice.id],'2026-10-27');
 const projection=s.load('upcoming-billing').billingProjection(data,'2026-10-30');
 assert.equal(projection.invoiceDates[invoice.id],'2026-10-27');
 assert.equal(projection.upcoming.length,0);
 assert.deepEqual(data,before);
 // The date also makes the bill collectible when a reconciled balance is positive.
 assert.equal(s.load('upcoming-billing').finalLessonInvoices({...data,accounts:[{...data.accounts[0],remaining:10}]},[invoice],'2026-10-30').length,1);
 // Explicit owner links remain authoritative.
 assert.equal(attendanceInvoiceDates({...data,invoices:[{...invoice,lessonDate:'2026-10-26'}]},'2026-10-30')[invoice.id],'2026-10-26');
 for(const patch of [{status:'paid',paid:170000},{status:'cancelled'},{reservedPass:true}]){
  assert.equal(attendanceInvoiceDates({...data,invoices:[{...invoice,...patch}]},'2026-10-30')[invoice.id],undefined);
 }
 // A corrected/cancelled first lesson must not survive as a stale unpaid marker.
 assert.equal(attendanceInvoiceDates({...data,attendance:data.attendance.map(r=>({...r,status:'cancelled',units:0}))},'2026-10-30')[invoice.id],undefined);
});

test('attendance billing links stay course scoped and reject paid, duplicate and ambiguous legacy cycles',()=>{
 const {attendanceInvoiceDates}=setup().load('billing-attendance');
 const bill={id:'bill',studentId:'p',status:'open',createdAt:'2026-10-30T00:00:00Z',paid:0,amount:100};
 const row={studentId:'p',day:'2026-10-27',status:'present',units:1,unpaidCycleStart:'2026-10-27'};
 const data={day:'2026-10-30',students:[{id:'p'}],accounts:[{id:'p',planUnits:1}],invoices:[bill],settledInvoices:[],attendance:[row]};
 const dates=patch=>attendanceInvoiceDates({...data,...patch},'2026-10-30');
 assert.equal(dates({})[bill.id],'2026-10-27');
 assert.equal(dates({invoices:[bill,{...bill,id:'another'}]})[bill.id],undefined);
 assert.equal(dates({settledInvoices:[{...bill,id:'paid',status:'paid',paid:100,lessonDate:'2026-10-27'}]})[bill.id],undefined);
 assert.equal(dates({settledInvoices:[{...bill,id:'unknown-paid',status:'paid',paid:100}]})[bill.id],'2026-10-27');
 assert.equal(dates({settledInvoices:[{...bill,id:'unknown-paid',status:'paid',paid:100}]})['unknown-paid'],undefined);
 assert.equal(dates({attendance:[{...row,unpaidCycleStart:undefined}],settledInvoices:[{...bill,id:'unknown-paid',status:'paid',paid:100}]})[bill.id],undefined);
 assert.equal(dates({cancelledInvoiceKeys:['p_2026-10-27']})[bill.id],undefined);
 assert.equal(dates({attendance:[{...row,studentId:'drums'}],accounts:[{id:'p',planUnits:1},{id:'drums',planUnits:1}]})[bill.id],undefined);
 assert.equal(dates({attendance:[row,{...row,day:'2026-10-29',unpaidCycleStart:'2026-10-29'}]})[bill.id],undefined);
 assert.equal(dates({attendance:[],unpaidCycleKeys:['p_2026-09-27'],sequenceContext:{positions:{},cycleStarts:[],cycleFirstDays:{p:['2026-09-27']}}})[bill.id],'2026-09-27');
 // An ordinary unpaid first lesson, same-day cancellation, or imported first
 // lesson is also usable when it is the sole unambiguous candidate.
 assert.equal(dates({attendance:[{...row,unpaidCycleStart:undefined,status:'late_cancel',units:0}]})[bill.id],'2026-10-27');
 assert.equal(dates({attendance:[],legacyAttendance:[{studentId:'p',day:'2026-10-27',value:'1',color:'#FF00FF'}]})[bill.id],'2026-10-27');
 assert.equal(dates({attendance:[],sequenceContext:{positions:{},cycleStarts:[],references:[{studentId:'p',day:'2026-10-27',value:'1',color:''}]}})[bill.id],'2026-10-27');
});

test('late historical receipts cannot pay or grant the next pass on either manual or kiosk attendance',async()=>{
 for(const entry of ['manual','kiosk']){
  const s=setup();await s.seed('p',0);const day=s.load('model').seoulDay();
  const old=s.load('pass-link').passInvoice({id:'historical',studentId:'p',name:'Test',units:8,amount:160000,paid:160000,status:'paid',lessonDate:'2026-08-31',needsReview:false,createdAt:'2026-11-02T01:36:00Z'},false,'2026-11-02T01:36:00Z');
  s.records.set('opsInvoices/historical',old);
  for(const d of ['2026-09-28','2026-10-12','2026-10-19','2026-10-26'])s.records.set(`opsAttendance/p_${d}`,{id:`p_${d}`,studentId:'p',day:d,status:'present',units:1,at:d+'T00:00:00Z'});
  const receipt={id:'late',studentId:'p',invoiceId:old.id,passId:old.passId,lessonDate:'2026-08-31',paymentDate:'2026-09-04',amount:160000,method:'지역화폐',at:'2026-11-02T01:36:00Z'};
  s.records.set('opsPayments/late',receipt);
  if(entry==='manual')await s.service.recordAttendance({studentId:'p',day,status:'present',units:1},'owner');else await s.service.checkIn('p','1234','device');
  const a=s.records.get('opsAccounts/p'),row=s.records.get(`opsAttendance/p_${day}`),fresh=s.records.get('opsInvoices/'+a.currentPassId);
  assert.notEqual(fresh.id,old.id);assert.equal(fresh.status,'open');assert.equal(fresh.paid,0);assert.equal(fresh.lessonDate,day);assert.equal(a.remaining,7);
  assert.deepEqual(s.records.get('opsInvoices/historical'),old);assert.deepEqual(s.records.get('opsPayments/late'),receipt);
  assert.equal(row.passId,fresh.id);
  const paid=s.load('attendance-appearance').confirmedPassLessons([old,fresh],[row],{p:[day]},{},new Map([['p_'+day,'1']]));assert.equal(paid.has('p_'+day),false);
  if(entry==='manual')await s.service.recordAttendance({studentId:'p',day,status:'present',units:1,expectedUpdatedAt:row.updatedAt},'owner');else await s.service.checkIn('p','1234','device');
  assert.equal(s.records.get('opsAccounts/p').remaining,7);assert.equal([...s.records.values()].filter(r=>r.action==='allocate-pass').length,1);
 }
});
test('a delayed genuine prepayment retains its explicit first day when first charged attendance arrives',async()=>{
 const s=setup(),{lessonPass,passInvoice}=s.load('pass-link');
 const a={id:'p',name:'p',planUnits:4,planAmount:180000,remaining:0};
 const paid=passInvoice({id:'advance',studentId:'p',units:4,amount:180000,paid:180000,status:'paid',lessonDate:'2026-10-01'},false,'stamp');
 const leave={studentId:'p',day:'2026-10-01',status:'travel',units:0};
 const change=lessonPass(a,[paid],'2026-10-08',1,undefined,'later','new','',[leave]);
 assert.equal(change.invoice.id,'advance');assert.equal(change.invoice.lessonDate,'2026-10-01');assert.equal(change.account.currentPassStart,'2026-10-01');assert.equal(change.account.remaining,4);
 const laterCycle=lessonPass(a,[paid],'2026-10-08',1,undefined,'later','new','2026-10-08',[]);
 assert.equal(laterCycle.invoice.id,'new');assert.equal(laterCycle.invoice.paid,0);
});
test('historical monthly payment cannot silently remain pending after its lessons have been recorded',async()=>{
 const s=setup();await s.seed('p',3);await s.service.createInvoice('p','owner');const id=s.records.get('opsAccounts/p').openInvoiceId;
 s.records.set('opsAttendance/p_2026-09-12',{studentId:'p',day:'2026-09-12',status:'present',units:1});
 const input={studentId:'p',invoiceId:id,lessonDate:'2026-09-12',requestId:'late-payment',expectedUpdatedAt:s.records.get('opsAccounts/p').updatedAt,expectedInvoiceUpdatedAt:'',amount:160000,method:'카드',paymentDate:'2026-09-12'};
 for(const passAllocation of [undefined,'pending']){const before=structuredClone(s.records);await assert.rejects(s.service.monthlyPayment({...input,passAllocation},'owner'),/과거 수납/);assert.deepEqual(s.records,before);}
 await s.service.monthlyPayment({...input,passAllocation:'already'},'owner');
 assert.equal(s.records.get('opsAccounts/p').remaining,3);assert.equal(s.records.get('opsInvoices/'+id).allocationState,'allocated');
});
async function corruptedHistoricalPass(){
 const s=setup();await s.seed('p',4);await s.seed('other',2);
 const invoice={id:'moved-old',studentId:'p',name:'Test',units:8,amount:160000,paid:160000,status:'paid',needsReview:false,passId:'moved-old',creditUnits:0,allocationState:'allocated',allocatedUnits:8,allocationAt:'2026-11-02T01:37:00Z',lessonDate:'2026-11-02',createdAt:'2026-11-02T01:36:00Z',updatedAt:'2026-11-02T01:37:00Z'};
 s.records.set('opsInvoices/moved-old',invoice);
 Object.assign(s.records.get('opsAccounts/p'),{currentPassId:invoice.passId,currentPassStart:'2026-11-02',openInvoiceId:null});
 s.records.set('opsPayments/sep',{id:'sep',studentId:'p',invoiceId:invoice.id,passId:invoice.passId,lessonDate:'2026-08-31',paymentDate:'2026-09-04',amount:160000,method:'지역화폐',at:'2026-11-02T01:36:00Z'});
 s.records.set('opsAudit/activation',{studentId:'p',action:'allocate-pass',at:'2026-11-02T01:37:00Z',detail:{passId:invoice.passId,day:'2026-11-02',units:8,remaining:4}});
 s.records.set('opsAttendance/p_2026-11-02',{id:'p_2026-11-02',studentId:'p',day:'2026-11-02',status:'absent',units:0,passId:invoice.passId,at:'2026-11-02T01:38:00Z',updatedAt:'2026-11-02T01:38:00Z',note:'keep',relatedDay:'',unpaidCycleStart:''});
 s.records.set('opsAttendance/p_2026-09-07',{id:'p_2026-09-07',studentId:'p',day:'2026-09-07',status:'present',units:1,passId:invoice.passId});
 const input={invoiceId:invoice.id,originalStart:'2026-08-31',currentStart:'2026-11-02',expectedInvoiceUpdatedAt:invoice.updatedAt,expectedAccountUpdatedAt:s.records.get('opsAccounts/p').updatedAt};
 return {s,input,invoice};
}
test('explicit historical-pass repair splits unpaid pass atomically, preserves all money and lesson counts and is idempotent',async()=>{
 const {s,input,invoice}=await corruptedHistoricalPass(),before=structuredClone(s.records);
 await Promise.all([s.service.repairHistoricalPass(input,'owner'),s.service.repairHistoricalPass(input,'owner')]);
 const old=s.records.get('opsInvoices/moved-old'),account=s.records.get('opsAccounts/p'),fresh=s.records.get('opsInvoices/'+account.currentPassId),row=s.records.get('opsAttendance/p_2026-11-02');
 assert.equal(old.lessonDate,'2026-08-31');assert.equal(old.paid,160000);assert.equal(old.status,'paid');assert.equal(old.passId,invoice.passId);
 assert.equal(fresh.lessonDate,'2026-11-02');assert.equal(fresh.status,'open');assert.equal(fresh.paid,0);assert.equal(fresh.allocationState,'allocated');assert.equal(fresh.allocatedUnits,8);assert.equal(account.openInvoiceId,fresh.id);assert.equal(account.remaining,4);
 assert.equal(row.passId,fresh.id);for(const key of ['day','status','units','at','note','relatedDay','unpaidCycleStart'])assert.deepEqual(row[key],before.get('opsAttendance/p_2026-11-02')[key]);
 for(const key of ['opsPayments/sep','opsAttendance/p_2026-09-07','opsAccounts/other'])assert.deepEqual(s.records.get(key),before.get(key));
 assert.equal([...s.records.values()].filter(r=>r.action==='allocate-pass').length,1);assert.equal([...s.records.values()].filter(r=>r.action==='repair-historical-pass').length,1);
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsPayments/')).length,1);assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsInvoices/')).length,2);assert.equal([...s.records.keys()].some(k=>k.startsWith('opsNotices/')),false);
 const confirmed=s.load('attendance-appearance').confirmedPassLessons([old,fresh],[{...row,status:'present'}],{p:['2026-08-31','2026-11-02']},{},new Map([['p_2026-11-02','1']]));assert.equal(confirmed.has('p_2026-11-02'),false);
 // Changing absence to attendance uses the replacement's existing allocation.
 await s.service.recordAttendance({studentId:'p',day:row.day,status:'present',units:1,expectedUpdatedAt:row.updatedAt},'owner');assert.equal(s.records.get('opsAccounts/p').remaining,3);assert.equal([...s.records.values()].filter(r=>r.action==='allocate-pass').length,1);
});
test('historical-pass repair fails without any writes for ambiguous money, stale state, duplicate claims or missing allocation evidence',async()=>{
 for(const scenario of ['stale','other-date','cancelled','partial','other-course','newer-pass','other-claim','no-audit','twice-allocated']){
  const {s,input}=await corruptedHistoricalPass();
  if(scenario==='stale')input.expectedAccountUpdatedAt='stale';
  if(scenario==='other-date')s.records.get('opsPayments/sep').lessonDate='2026-09-01';
  if(scenario==='cancelled')s.records.get('opsPayments/sep').cancelledAt='cancelled';
  if(scenario==='partial')s.records.get('opsPayments/sep').amount=100000;
  if(scenario==='other-course')s.records.get('opsPayments/sep').studentId='other';
  if(scenario==='newer-pass')s.records.get('opsAccounts/p').currentPassId='newer';
  if(scenario==='other-claim')s.records.set('opsInvoices/conflict',{id:'conflict',studentId:'p',status:'open',lessonDate:input.currentStart});
  if(scenario==='no-audit')s.records.delete('opsAudit/activation');
  if(scenario==='twice-allocated')s.records.set('opsAudit/second',s.records.get('opsAudit/activation'));
  const before=structuredClone(s.records);await assert.rejects(s.service.repairHistoricalPass(input,'owner'));assert.deepEqual(s.records,before,scenario);
 }
});
test('canonical accounts reject legacy pass repairs without changing source facts or the canonical ledger',async()=>{
 const {s,input}=await corruptedHistoricalPass();
 s.records.get('opsAccounts/p').ledgerVersion=2;
 s.records.set('opsCourseLedgers/p',{version:2,seed:{preserve:true}});
 const before=structuredClone(s.records);
 await assert.rejects(s.service.repairHistoricalPass(input,'owner'),/회차 계산 전환/);
 const svc=s.load('course-ledger-service'),e=await svc.readCourseLedgerEvidence('p');
 await assert.rejects(svc.reconcileCourseLedger({studentId:'p',fingerprint:svc.ledgerFingerprint(e)},'owner'),/회차 계산 전환/);
 assert.deepEqual(s.records,before);
});

test('imported opening balances and later pass starts prevent old pending receipts being recycled without modern attendance',()=>{
 const s=setup(),{lessonPass,passInvoice}=s.load('pass-link');
 const base={id:'p',name:'p',planUnits:4,planAmount:180000,remaining:0};
 const old=passInvoice({id:'old',studentId:'p',units:4,amount:180000,paid:180000,status:'paid',lessonDate:'2026-08-31'},false,'stamp');
 for(const a of [{...base,openingAsOf:'2026-09-21'},{...base,currentPassStart:'2026-09-28'}]){
  const result=lessonPass(a,[old],'2026-11-02',1,undefined,'now','fresh');
  assert.equal(result.invoice.id,'fresh');assert.equal(result.invoice.paid,0);assert.equal(result.invoice.lessonDate,'2026-11-02');assert.equal(old.lessonDate,'2026-08-31');
 }
});

test('balance review verifies a historical-pass repair as zero credit while rejecting any unexplained balance change',()=>{
 const s=setup(),{reviewBalance}=s.load('balance-review');
 const account={id:'p',name:'Test',planUnits:8,remaining:4,updatedAt:'2026-11-02T01:39:00Z'};
 const events=[{id:'base',studentId:'p',action:'configure',at:'2026-08-01T00:00:00Z',detail:{remaining:0}},{id:'allocate',studentId:'p',action:'allocate-pass',at:'2026-11-02T01:37:00Z',detail:{units:8,remaining:8}},{id:'lesson',studentId:'p',action:'record-attendance',at:'2026-11-02T01:38:00Z',detail:{units:4,before:0,remaining:4}},{id:'repair',studentId:'p',action:'repair-historical-pass',at:'2026-11-02T01:39:00Z',detail:{creditedUnits:0,remainingBefore:4,remainingAfter:4}}];
 const result=reviewBalance(account,undefined,events,[],[]);assert.equal(result.status,'verified');assert.equal(result.expected,4);assert.equal(result.evidence.events.at(-1).action,'repair-historical-pass');
 for(const detail of [{creditedUnits:8},{remainingBefore:5},{remainingAfter:8}]){const changed=structuredClone(events);Object.assign(changed.at(-1).detail,detail);assert.equal(reviewBalance(account,undefined,changed,[],[]).status,'review');}
});


test('targeted reference corrections fix shifted weekdays without changing attendance, balances or other students',async()=>{
 const s=setup();await s.seed('p',11);await s.seed('other',3);
 const refs=[{studentId:'p',day:'2026-10-15',value:'5',color:'#FFFFFF',row:9},{studentId:'p',day:'2026-10-16',value:'6',color:'',row:9},{studentId:'p',day:'2026-10-17',value:'7',color:'',row:9},{studentId:'p',day:'2026-10-21',value:'8',color:'',row:9},{studentId:'other',day:'2026-10-17',value:'2',color:'',row:10}];
 s.records.set('opsLessonReferences/2026-10',{revision:'original',source:'sheet',references:refs,matched:[{studentId:'p',count:4}]});
 for(const day of ['2026-10-14','2026-10-15','2026-10-16','2026-10-21'])s.records.set('opsAttendance/p_'+day,{studentId:'p',day,status:'present',units:1});
 s.records.set('opsPayments/paid',{studentId:'p',amount:180000});
 const before=structuredClone([...s.records].filter(([k])=>!k.startsWith('opsLessonReferences/')));
 const input={studentId:'p',month:'2026-10',expectedRevision:'original',cells:[{day:'2026-10-14',value:'5'},{day:'2026-10-15',value:'6'},{day:'2026-10-16',value:'7'},{day:'2026-10-17',value:''}]};
 await s.load('lesson-reference-service').correctLessonReferences(input,'owner');
 const result=s.records.get('opsLessonReferences/2026-10');
 assert.deepEqual(result.references.filter(r=>r.studentId==='other'),refs.filter(r=>r.studentId==='other'));
 assert.deepEqual(result.references.find(r=>r.day==='2026-10-21'),refs[3]);
 assert.equal(result.references.find(r=>r.day==='2026-10-15').color,'#FFFFFF');
 assert.deepEqual([...s.records].filter(([k])=>!k.startsWith('opsLessonReferences/')&&!k.startsWith('opsAudit/')),before.filter(([k])=>!k.startsWith('opsAudit/')));
 const seq=s.load('attendance-sequence').attendanceSequence([{id:'p',planUnits:12}],[...s.records].filter(([k])=>k.startsWith('opsAttendance/')).map(([,r])=>r),[],{positions:{p:4},cycleStarts:[],references:result.references});
 for(const [day,n]of [['14','5'],['15','6'],['16','7'],['21','8']])assert.equal(seq.labels.get('p_2026-10-'+day),n);
 assert.equal(seq.labels.has('p_2026-10-17'),false);
 const audit=[...s.records.values()].find(r=>r.action==='correctLessonReferences');
 assert.deepEqual(audit.before.references,refs);
 await assert.rejects(s.load('lesson-reference-service').correctLessonReferences(input,'owner'),/변경/);
});
test('targeted reference corrections reject invalid dates, duplicates and unknown students without partial writes',async()=>{
 const s=setup();await s.seed('p',11);s.records.set('opsLessonReferences/2026-10',{revision:'r',references:[],source:'sheet'});
 const before=structuredClone([...s.records]);
 const base={studentId:'p',month:'2026-10',expectedRevision:'r',cells:[{day:'2026-10-14',value:'5'}]};
 for(const extra of [{cells:[{day:'2026-11-14',value:'5'}]},{cells:[{day:'2026-10-14',value:'bad'}]},{cells:[{day:'2026-10-14',value:'5'},{day:'2026-10-14',value:''}]},{studentId:'missing'},{expectedRevision:'old'}]){
  await assert.rejects(s.load('lesson-reference-service').correctLessonReferences({...base,...extra},'owner'));assert.deepEqual([...s.records],before);
 }
});

async function retroFixture(){
 const s=setup();await s.seed('p',0);const a=s.records.get('opsAccounts/p');Object.assign(a,{planUnits:4,planAmount:100000,currentPassId:'old',currentPassStart:'2026-10-01',lastPassLessonDay:'2026-10-31',nextPass:{invoiceId:'next',units:3,amount:90000,mode:'depleted',start:'',reservedOn:'2026-10-30',note:''}});
 s.records.set('opsInvoices/old',{id:'old',studentId:'p',name:'p',units:4,amount:100000,paid:100000,status:'paid',passId:'old',lessonDate:'2026-10-01',allocationState:'allocated',allocatedUnits:4,creditUnits:0,createdAt:'2026-10-01'});
 s.records.set('opsInvoices/next',{id:'next',studentId:'p',name:'p',units:3,amount:90000,paid:0,status:'open',passId:'next',reservedPass:true,lessonDate:'',allocationState:'pending',allocatedUnits:0,creditUnits:0,createdAt:'2026-10-30'});
 for(const day of ['2026-10-01','2026-10-20','2026-10-30','2026-10-31'])s.records.set('opsAttendance/p_'+day,{id:'p_'+day,studentId:'p',day,status:'present',units:1,passId:'old',updatedAt:'before'});
 s.records.set('opsPayments/receipt',{id:'receipt',studentId:'p',invoiceId:'old',amount:100000,paymentDate:'2026-10-01',method:'카드'});return s;
}
test('backdated attendance activates the reserved changed-size pass on the already recorded lesson, atomically and once',async()=>{
 const s=await retroFixture(),receipt=structuredClone(s.records.get('opsPayments/receipt'));
 await s.service.recordAttendance({studentId:'p',day:'2026-10-17',status:'present',units:1},'owner');
 assert.equal(s.records.get('opsAttendance/p_2026-10-31').passId,'next');assert.equal(s.records.get('opsAttendance/p_2026-10-30').passId,'old');
 const a=s.records.get('opsAccounts/p'),i=s.records.get('opsInvoices/next');assert.equal(a.currentPassStart,'2026-10-31');assert.equal(a.remaining,2);assert.equal(a.planUnits,3);assert.equal(a.nextPass,null);assert.equal(i.lessonDate,'2026-10-31');assert.equal(i.paid,0);assert.equal(i.allocatedUnits,3);assert.deepEqual(s.records.get('opsPayments/receipt'),receipt);
 const row=s.records.get('opsAttendance/p_2026-10-17');await s.service.recordAttendance({studentId:'p',day:row.day,status:'present',units:1,expectedUpdatedAt:row.updatedAt},'owner');assert.equal(s.records.get('opsAccounts/p').remaining,2);
 // Cancel that historical lesson: move the later pass back to pending without deleting its invoice.
 await s.service.recordAttendance({studentId:'p',day:row.day,status:'cancelled',units:0,expectedUpdatedAt:row.updatedAt},'owner');
 assert.equal(s.records.get('opsAccounts/p').remaining,0);assert.equal(s.records.get('opsAttendance/p_2026-10-31').passId,'old');assert.equal(s.records.get('opsInvoices/next').allocatedUnits,0);assert.equal(s.records.get('opsInvoices/next').lessonDate,'');assert.deepEqual(s.records.get('opsPayments/receipt'),receipt);
});
test('historical makeup stays with its source pass and does not create a new first lesson',async()=>{
 const s=await retroFixture();await s.service.recordAttendance({studentId:'p',day:'2026-10-17',status:'present',units:1},'owner');
 const row=s.records.get('opsAttendance/p_2026-10-31');
 s.records.set('opsAttendance/p_2026-10-08',{id:'p_2026-10-08',studentId:'p',day:'2026-10-08',status:'sick',units:0,passId:'old'});
 await s.service.recordAttendance({studentId:'p',day:row.day,status:'makeup',units:1,relatedDay:'2026-10-08',expectedUpdatedAt:row.updatedAt},'owner');
 assert.equal(s.records.get('opsAttendance/p_2026-10-31').passId,'old');assert.equal(s.records.get('opsInvoices/next').allocatedUnits,0);assert.equal(s.records.get('opsAccounts/p').remaining,-1);
});
test('dated reservation does not shift earlier when historical attendance is added',async()=>{
 const s=await retroFixture();Object.assign(s.records.get('opsAccounts/p').nextPass,{mode:'date',start:'2026-11-03'});
 await s.service.recordAttendance({studentId:'p',day:'2026-10-17',status:'present',units:1},'owner');
 assert.equal(s.records.get('opsInvoices/next').allocationState,'pending');assert.equal(s.records.get('opsAccounts/p').nextPass.start,'2026-11-03');assert.equal(s.records.get('opsAttendance/p_2026-10-31').passId,'old');
});
test('unit adjustment replays subsequent passes and detects stale attendance revisions',async()=>{
 const s=await retroFixture();await s.service.adjust({attendanceId:'p_2026-10-20',units:2,note:'two lessons'},'owner');
 assert.equal(s.records.get('opsInvoices/next').lessonDate,'2026-10-31');assert.equal(s.records.get('opsAccounts/p').remaining,2);
 const snapshot=structuredClone(s.records);await assert.rejects(s.service.recordAttendance({studentId:'p',day:'2026-10-31',status:'cancelled',units:0,expectedUpdatedAt:'stale'},'owner'),/변경/);assert.deepEqual(s.records,snapshot);
});
test('replay shifts an already paid later pass without changing receipt or money and refuses removal of its last lesson',async()=>{
 const s=await retroFixture();await s.service.recordAttendance({studentId:'p',day:'2026-10-17',status:'present',units:1},'owner');
 Object.assign(s.records.get('opsInvoices/next'),{paid:90000,status:'paid'});
 const receipt={id:'second',studentId:'p',invoiceId:'next',amount:90000,paymentDate:'2026-11-01',method:'현금'};s.records.set('opsPayments/second',receipt);
 // Add one earlier lesson: October 30, previously old, becomes the new first.
 await s.service.recordAttendance({studentId:'p',day:'2026-10-15',status:'present',units:1},'owner');
 assert.equal(s.records.get('opsInvoices/next').lessonDate,'2026-10-30');assert.equal(s.records.get('opsInvoices/next').paid,90000);assert.deepEqual(s.records.get('opsPayments/second'),receipt);
 const r=s.records.get('opsAttendance/p_2026-10-15');await s.service.recordAttendance({studentId:'p',day:r.day,status:'cancelled',units:0,expectedUpdatedAt:r.updatedAt},'owner');
 const r2=s.records.get('opsAttendance/p_2026-10-17'),before=structuredClone(s.records);await assert.rejects(s.service.recordAttendance({studentId:'p',day:r2.day,status:'cancelled',units:0,expectedUpdatedAt:r2.updatedAt},'owner'),/이미 납부/);assert.deepEqual(s.records,before);
});
test('reconciled plan history displays October31 as first and November3 as second',async()=>{
 const s=await retroFixture();await s.service.recordAttendance({studentId:'p',day:'2026-10-17',status:'present',units:1},'owner');
 const a={...s.records.get('opsAccounts/p'),schedule:{rules:[{start:'2026-10-01',weekdays:[2,4,5,6]}],moves:[]}},records=[...s.records.entries()].filter(([k])=>k.startsWith('opsAttendance/')).map(([,v])=>v);
 const result=s.load('attendance-forecast').attendanceForecastSequence([a],records,[],{positions:{},cycleStarts:[{studentId:'p',day:'2026-10-31'}]},['2026-10-31','2026-11-03'],'2026-11-03');
 assert.equal(result.sequence.labels.get('p_2026-10-31'),'1');assert.equal(result.forecast.get('p_2026-11-03'),'2');
});
test('advance makeup follows the source pass after retroactive boundaries move',async()=>{
 const s=await retroFixture();await s.service.recordAttendance({studentId:'p',day:'2026-10-17',status:'present',units:1},'owner');
 const a=s.records.get('opsAccounts/p');s.records.set('opsAttendance/p_2026-10-29',{id:'p_2026-10-29',studentId:'p',day:'2026-10-29',status:'makeup',relatedDay:'2026-10-31',units:0,passId:'old'});
 const r=s.records.get('opsAttendance/p_2026-10-20');await s.service.recordAttendance({studentId:'p',day:r.day,status:'late_cancel',units:1,expectedUpdatedAt:r.updatedAt},'owner');
 assert.equal(s.records.get('opsAttendance/p_2026-10-29').passId,'next');assert.equal(s.records.get('opsAccounts/p').remaining,a.remaining);
});
test('one day can finish the previous pass and start the next pass without charging twice',async()=>{
 const s=await retroFixture();await s.service.adjust({attendanceId:'p_2026-10-20',units:2,note:''},'owner');
 // With one extra unit on October30, its first unit finishes old and second starts next.
 await s.service.adjust({attendanceId:'p_2026-10-30',units:2,note:''},'owner');
 const row=s.records.get('opsAttendance/p_2026-10-30'),a=s.records.get('opsAccounts/p');
 assert.deepEqual(row.passAllocations,[{passId:'old',units:1,firstOrdinal:4,passUnits:4},{passId:'next',units:1,firstOrdinal:1,passUnits:3}]);
 assert.equal(a.remaining,1);assert.equal(s.records.get('opsInvoices/next').lessonDate,'2026-10-30');
 const records=[...s.records.entries()].filter(([k])=>k.startsWith('opsAttendance/')).map(([,v])=>v);
 const seq=s.load('attendance-sequence').attendanceSequence([a],records,[],{positions:{},cycleStarts:[{studentId:'p',day:'2026-10-30'}]});
 assert.equal(seq.labels.get('p_2026-10-30'),'4·1');assert.equal(seq.labels.get('p_2026-10-31'),'2');
 // A subsequent edit starts its replay from the split date; the old segment must not be charged to the new pass.
 await s.service.adjust({attendanceId:'p_2026-10-31',units:2,note:''},'owner');
 assert.equal(s.records.get('opsAccounts/p').remaining,0);assert.deepEqual(s.records.get('opsAttendance/p_2026-10-30').passAllocations,row.passAllocations);
});
async function integrityFixture(){const s=setup();await s.seed('p',5);Object.assign(s.records.get('opsAccounts/p'),{planUnits:8,planAmount:160000,openInvoiceId:null});s.records.set('opsInvoices/old',{id:'old',studentId:'p',name:'Test',units:8,amount:160000,paid:160000,status:'paid',passId:'old',lessonDate:'2026-10-01',allocationState:'allocated',allocatedUnits:8,creditUnits:0});for(const day of ['2026-10-01','2026-10-06','2026-10-08','2026-10-13','2026-10-15','2026-10-20','2026-10-22','2026-10-27','2026-10-29','2026-11-03'])s.records.set('opsAttendance/p_'+day,{id:'p_'+day,studentId:'p',day,status:'present',units:1,passId:'old',...(day==='2026-10-29'?{unpaidCycleStart:day}:{}),updatedAt:'before'});s.records.set('opsPayments/receipt',{id:'receipt',studentId:'p',invoiceId:'old',amount:160000,method:'카드',paymentDate:'2026-10-02'});return s;}
test('integrity scan recovers a prior-month missing bill despite positive balance and old paid pass links, once',async()=>{
 const s=await integrityFixture(),money=structuredClone(s.records.get('opsPayments/receipt'));const run=()=>s.load('integrity-service').scanBillingIntegrity('owner');
 const results=await Promise.all([run(),run()]);assert.equal(results.reduce((n,r)=>n+r.repaired.length,0),1);
 const a=s.records.get('opsAccounts/p'),invoice=s.records.get('opsInvoices/'+a.currentPassId);assert.equal(invoice.lessonDate,'2026-10-29');assert.equal(invoice.paid,0);assert.equal(invoice.amount,160000);assert.equal(a.remaining,6);assert.equal(s.records.get('opsAttendance/p_2026-11-03').passId,invoice.id);assert.deepEqual(s.records.get('opsPayments/receipt'),money);
 assert.equal((await run()).repaired.length,0);assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsInvoices/')).length,2);
});
test('integrity scan reuses a unique unallocated bill and never overwrites a paid, cancelled, ambiguous or reserved pass',async()=>{
 for(const scenario of ['pending','paid-unknown','cancelled','reservation','missing-evidence','multiple']){const s=await integrityFixture();if(scenario==='pending'||scenario==='multiple')s.records.set('opsInvoices/pending',{id:'pending',studentId:'p',name:'Test',units:8,amount:160000,paid:0,status:'open',passId:'pending',allocationState:'pending',allocatedUnits:0});
 if(scenario==='multiple')s.records.set('opsInvoices/second',{...s.records.get('opsInvoices/pending'),id:'second',passId:'second'});
 if(scenario==='paid-unknown')s.records.set('opsInvoices/unknown',{id:'unknown',studentId:'p',units:8,amount:160000,paid:160000,status:'paid'});
 if(scenario==='cancelled')s.records.set('opsInvoices/cancelled',{id:'cancelled',studentId:'p',status:'cancelled',lessonDate:'2026-10-29'});
 if(scenario==='reservation')s.records.get('opsAccounts/p').nextPass={invoiceId:'reserved',units:12};
 if(scenario==='missing-evidence')s.records.delete('opsAttendance/p_2026-10-15');
 const before=structuredClone(s.records),result=await s.load('integrity-service').scanBillingIntegrity('owner');
 if(scenario==='pending'){assert.equal(result.repaired.length,1);assert.equal(s.records.get('opsAccounts/p').currentPassId,'pending');}else{assert.equal(result.repaired.length,0,scenario);assert(result.issues.length>0);assert.deepEqual(s.records,before,scenario);}
 }
});
test('integrity warnings expose unlinked receipts and balance differences without guessing historical dates',async()=>{
 const s=await integrityFixture();s.records.set('opsInvoices/new',{id:'new',studentId:'p',name:'p',units:8,amount:160000,paid:160000,status:'paid',passId:'new',lessonDate:'2026-10-29',allocationState:'allocated',allocatedUnits:8});const before=structuredClone(s.records),r=await s.load('integrity-service').scanBillingIntegrity('owner');assert.equal(r.repaired.length,0);assert(r.issues.some(i=>i.kind==='wrong-pass'));assert(r.issues.some(i=>i.kind==='balance-review'));assert.deepEqual(s.records,before);
});

test('legacy exhaustion bill is reused only when complete attendance and debt prove no credit was granted',async()=>{
 for(const remaining of [-2,5]){const s=await integrityFixture();s.records.get('opsAccounts/p').remaining=remaining;s.records.set('opsInvoices/legacy',{id:'legacy',studentId:'p',units:8,amount:160000,paid:0,status:'open',linkReview:true,reason:'수동 출결 기록 후 소진'});const result=await s.load('integrity-service').scanBillingIntegrity('owner');assert.equal(result.repaired.length,remaining===-2?1:0);if(remaining===-2){assert.equal(s.records.get('opsAccounts/p').remaining,6);assert.equal(s.records.get('opsInvoices/legacy').linkReview,false);assert.equal(s.records.get('opsInvoices/legacy').paid,0);}}
});

test('integrity scan shows paused and orphaned account issues but never auto repairs them',async()=>{
 for(const orphan of [true,false]){const s=await integrityFixture();if(orphan)s.records.delete('students/p');else s.records.get('students/p').lifecycle={status:'paused',until:'2099-01-01'};const before=structuredClone(s.records),r=await s.load('integrity-service').scanBillingIntegrity('owner');assert.equal(r.checked,1);assert.equal(r.repaired.length,0);assert(r.issues.length);assert.deepEqual(s.records,before);if(orphan)assert(r.issues.some(i=>i.kind==='missing-student'));}
});

test('monthly roster follows sheet instrument order and Korean names within each instrument',()=>{
 const {orderAttendanceStudents}=setup().load('attendance-order');
 const groups=['성인 피아노','어린이 피아노(1관)','어린이 피아노(2관)','앙상블','보컬','드럼','우쿨렐레','기타','미디'];
 const students=groups.flatMap((attendanceGroup,i)=>[
  {id:`g${i}-kim`,name:'김가람 · '+attendanceGroup,attendanceGroup},
  {id:`g${i}-gang`,name:'강하늘 · '+attendanceGroup,attendanceGroup}
 ]).reverse();
 students.push({id:'guitar-alias',name:'박하늘',instruments:['통기타']},{id:'unknown',name:'가나다',attendanceGroup:'새 과목'});
 const before=structuredClone(students);
 const ordered=orderAttendanceStudents(students,'group',new Set(['g5-kim']));
 const expected=groups.flatMap((_,i)=>[`g${i}-gang`,`g${i}-kim`,...(i===7?['guitar-alias']:[])]);
 assert.deepEqual(ordered.map(s=>s.id),[...expected,'unknown']);
 assert.equal(orderAttendanceStudents(students,'payment',new Set(['g5-kim']))[0].id,'g5-kim');
 assert.equal(orderAttendanceStudents(students,'name',new Set())[0].id,'unknown');
 assert.deepEqual(students,before);
});

test('course ledger: old paid pass cannot pay a later first lesson with a stale pass id',()=>{
 const s=setup(),app=s.load('attendance-appearance');
 const paid={id:'old',passId:'old',studentId:'p',lessonDate:'2026-10-02',units:12,amount:170000,paid:170000,status:'paid',needsReview:false};
 const records=[{id:'p_2026-10-31',studentId:'p',day:'2026-10-31',passId:'old',units:1,status:'present'}];
 const result=app.confirmedPassLessons([paid],records,{p:['2026-10-02','2026-10-31']},{},new Map([['p_2026-10-31','1']]));
 assert.equal(result.has('p_2026-10-31'),false);assert.equal(result.has('p_2026-10-02'),true);
 const moved=app.confirmedPassLessons([paid],[{...records[0],day:'2026-10-03'}],{p:['2026-10-03']},{},new Map([['p_2026-10-03','1']]));assert.equal(moved.has('p_2026-10-03'),true);
});
function ledgerFixture(){
 const account={id:'p',name:'회차 검증 학생',active:true,remaining:11,planUnits:12,planAmount:170000,updatedAt:'v1',openInvoiceId:null,currentPassId:'old',currentPassStart:'2026-10-02'};
 const days=['02','03','08','10','15','16','17','22','23','24','29','30','31'];
 const attendance=days.map((d,n)=>({id:'p_2026-10-'+d,studentId:'p',day:'2026-10-'+d,status:['03','10','17'].includes(d)?'absent':'present',units:['03','10','17'].includes(d)?0:1,passId:'old',updatedAt:'v1',note:''}));
 attendance.push(...[['20','10'],['27','17']].map(([d,source])=>({id:'p_2026-10-'+d,studentId:'p',day:'2026-10-'+d,status:'makeup',units:1,relatedDay:'2026-10-'+source,passId:'old',updatedAt:'v1',note:''})));
 const invoices=[{id:'old',studentId:'p',name:account.name,units:12,amount:170000,paid:170000,status:'paid',passId:'old',lessonDate:'2026-10-02',allocationState:'allocated',allocatedUnits:12,creditUnits:0,createdAt:'2026-10-02T00:00:00Z',updatedAt:'v1'}];
 return {account,attendance,invoices,payments:[{id:'receipt',studentId:'p',invoiceId:'old',passId:'old',amount:170000,method:'카드',paymentDate:'2026-10-02',at:'2026-10-02T02:39:00Z'}],references:[],legacy:[]};
}
test('course ledger: twelve slots preserve old makeups and isolate an unpaid new cycle without using balance as receipt',()=>{
 const s=setup(),e=ledgerFixture(),before=structuredClone(e),r=s.load('course-ledger').buildCourseLedger(e,'2026-11-04');
 assert.deepEqual(e,before);assert.equal(r.passes.length,2);assert.equal(r.passes[0].paymentStatus,'paid');assert.equal(r.passes[1].paymentStatus,'review');
 assert.equal(r.passes[0].slots[3].makeupDays[0],'2026-10-20');assert.equal(r.passes[0].slots[3].state,'completed');assert.equal(r.makeupOutstanding,1);
 assert.equal(r.passes[1].slots[0].originDay,'2026-10-31');assert.equal(r.repair.start,'2026-10-31');assert.equal(r.repair.expectedRemaining,11);
});
test('course ledger: atomic repair preserves receipt and attendance facts, balances, concurrent and repeated requests',async()=>{
 const s=setup(),e=ledgerFixture();s.records.set('opsAccounts/p',e.account);
 for(const r of e.attendance)s.records.set('opsAttendance/'+r.id,r);for(const r of e.invoices)s.records.set('opsInvoices/'+r.id,r);for(const r of e.payments)s.records.set('opsPayments/'+r.id,r);
 const svc=s.load('course-ledger-service'),evidence=await svc.readCourseLedgerEvidence('p'),input={studentId:'p',fingerprint:svc.ledgerFingerprint(evidence)};
 await assert.rejects(svc.reconcileCourseLedger({...input,fingerprint:'stale'},'owner'),/변경/);
 const result=await svc.reconcileCourseLedger(input,'owner');assert.ok(result.invoiceId);assert.equal((await svc.reconcileCourseLedger(input,'owner')).duplicate,true);
 assert.deepEqual(s.records.get('opsPayments/receipt'),e.payments[0]);assert.deepEqual(s.records.get('opsInvoices/old'),e.invoices[0]);assert.equal(s.records.get('opsAccounts/p').remaining,11);
 for(const r of e.attendance){const after=s.records.get('opsAttendance/'+r.id);for(const key of ['day','status','units','note','relatedDay'])assert.deepEqual(after[key],r[key]);}
 assert.equal(s.records.get('opsAttendance/p_2026-10-31').passId,result.invoiceId);assert.equal(s.records.get('opsInvoices/'+result.invoiceId).paid,0);
 const ledger=s.load('course-ledger').buildCourseLedger(await svc.readCourseLedgerEvidence('p'),'2026-11-04');assert.equal(ledger.repair,null);assert.equal(ledger.issues.length,0);
 assert.equal([...s.records.keys()].some(k=>k.startsWith('opsNotices/')),false);
});
test('course ledger: advance makeups link original future travel slots and pauses do not consume slots',()=>{
 const s=setup(),e=ledgerFixture();e.attendance=[{id:'p_2026-10-02',studentId:'p',day:'2026-10-02',status:'present',units:1},{id:'p_2026-10-03',studentId:'p',day:'2026-10-03',status:'paused',units:0},{id:'p_2026-10-06',studentId:'p',day:'2026-10-06',status:'travel',units:0},{id:'p_2026-10-04',studentId:'p',day:'2026-10-04',status:'makeup',units:1,relatedDay:'2026-10-06'}];
 const r=s.load('course-ledger').buildCourseLedger(e,'2026-10-04');assert.equal(r.passes[0].slots[1].originDay,'2026-10-06');assert.equal(r.passes[0].slots[1].state,'completed');assert.deepEqual(r.passes[0].slots[1].makeupDays,['2026-10-04']);assert.equal(r.bindings.some(b=>b.originDay==='2026-10-03'),false);
});
test('course ledger: ambiguous balances, duplicate bills and missing receipts are never repaired automatically',()=>{
 const s=setup(),e=ledgerFixture(),build=s.load('course-ledger').buildCourseLedger;
 assert.equal(build({...e,account:{...e.account,remaining:23}},'2026-11-04').repair,null);
 assert.equal(build({...e,payments:[]},'2026-11-04').repair,null);
 assert.equal(build({...e,invoices:[...e.invoices,{...e.invoices[0],id:'duplicate'}]},'2026-11-04').repair,null);
});
test('course ledger: same date amount and method on another invoice requires explicit receipt evidence, never credits twice',async()=>{
 const s=setup();await s.seed('p',7);const account=s.records.get('opsAccounts/p'),day=s.load('model').seoulDay();
 const old={id:'old',studentId:'p',units:8,amount:160000,paid:160000,status:'paid',passId:'old',lessonDate:'2026-09-01',allocationState:'allocated',updatedAt:'v1'};
 const fresh={...old,id:'new',passId:'new',lessonDate:'2026-10-01',paid:0,status:'open',needsReview:false};s.records.set('opsInvoices/old',old);s.records.set('opsInvoices/new',fresh);s.records.set('opsPayments/a',{id:'a',studentId:'p',invoiceId:'old',amount:160000,method:'카드',paymentDate:day});
 const input={invoiceId:'new',requestId:'b',expectedInvoiceUpdatedAt:'v1',amount:160000,method:'카드',paymentDate:day};
 await assert.rejects(s.service.payment(input,'owner'),/중복 수납 확인/);assert.equal(s.records.has('opsPayments/b'),false);assert.equal(s.records.get('opsInvoices/new').paid,0);
 await s.service.payment({...input,duplicateReceiptIds:'a',duplicateReceiptReason:'새 수강권을 별도로 선납함'},'owner');assert.equal(s.records.get('opsAccounts/p').remaining,account.remaining);assert.equal(s.records.get('opsPayments/b').duplicateReceiptReason,'새 수강권을 별도로 선납함');
});

test('course ledger: partial pre-migration history does not manufacture an unpaid first pass',()=>{
 const s=setup(),e=ledgerFixture();e.attendance.unshift({id:'p_2026-10-01',studentId:'p',day:'2026-10-01',status:'present',units:1});
 const r=s.load('course-ledger').buildCourseLedger(e,'2026-11-04');
 assert.deepEqual(r.passes.map(p=>p.start),['2026-10-02','2026-10-31']);assert.equal(r.repair.start,'2026-10-31');
 assert.equal(e.attendance[0].day,'2026-10-01');
});

function canonicalFixture(){
 const account={id:'v2',name:'새 계산 검증',active:true,planUnits:4,planAmount:180000,remaining:999};
 const bill=(id,start)=>({id,passId:id,studentId:'v2',name:account.name,lessonDate:start,cycleStart:start,units:4,amount:180000,paid:180000,status:'paid',allocationState:'allocated'});
 const invoices=[bill('a','2026-10-01'),bill('b','2026-10-05')];
 const seed={version:2,from:'2026-10-01',passes:invoices.map(i=>({id:i.id,invoiceId:i.id,start:i.lessonDate,units:i.units,amount:i.amount})),archived:[],adjustments:[],createdAt:'seed',sourceFingerprint:'original'};
 const row=(day,status='present',units=1,relatedDay='')=>({id:'v2_'+day,studentId:'v2',day,status,units,relatedDay});
 return {account,invoices,seed,row};
}
test('canonical ledger: current balance is derived from owned slots, never a mutable account counter',()=>{
 const s=setup(),f=canonicalFixture(),p=s.load('lesson-ledger').projectLessonLedger;
 const records=[f.row('2026-10-01'),f.row('2026-10-02','travel',0),f.row('2026-10-03'),f.row('2026-10-04'),f.row('2026-10-05'),f.row('2026-10-06','makeup',1,'2026-10-02')];
 const before=structuredClone({account:f.account,seed:f.seed,invoices:f.invoices,records});
 const r=p(f.account,f.seed,records,f.invoices,'2026-11-04');
 assert.equal(r.currentRemaining,3);assert.equal(r.passes[0].remaining,0);assert.equal(r.labels.v2_2026,undefined);assert.equal(r.labels['v2_2026-10-06'],'2');assert.equal(r.assignments['v2_2026-10-06'][0].passId,'a');assert.equal(r.previousMakeups,0);assert.deepEqual(r.issues,[]);
 assert.deepEqual(p({...f.account,remaining:-88},f.seed,records,f.invoices,'2026-11-04'),r);assert.deepEqual({account:f.account,seed:f.seed,invoices:f.invoices,records},before);
});
test('canonical ledger: advance makeup charges its future reserved slot once; pause and forecasts never charge',()=>{
 const s=setup(),f=canonicalFixture(),p=s.load('lesson-ledger').projectLessonLedger;
 f.invoices=f.invoices.slice(0,1);f.seed.passes=f.seed.passes.slice(0,1);
 const records=[f.row('2026-10-01'),f.row('2026-10-02','makeup',1,'2026-10-04'),f.row('2026-10-03','paused',0),f.row('2026-10-04','travel',0),{...f.row('2026-10-05'),projected:true}];
 const r=p(f.account,f.seed,records,f.invoices,'2026-10-02');assert.equal(r.currentRemaining,2);assert.equal(r.labels['v2_2026-10-02'],'2');assert.equal(r.labels['v2_2026-10-05'],'3');assert.equal(r.labels['v2_2026-10-03'],undefined);assert.deepEqual(r.issues,[]);
 const doubled=p(f.account,f.seed,[...records,f.row('2026-10-06','makeup',1,'2026-10-04')],f.invoices,'2026-10-06');assert.match(doubled.issues.join(),/중복 차감/);
});
test('canonical ledger: retrospective replay moves stable paid passes without touching receipt facts',()=>{
 const s=setup(),f=canonicalFixture(),p=s.load('lesson-ledger').projectLessonLedger;
 const records=[f.row('2026-10-01'),f.row('2026-10-02','present',2),f.row('2026-10-03'),f.row('2026-10-04'),f.row('2026-10-05')];
 const invoices=structuredClone(f.invoices),r=p(f.account,f.seed,records,f.invoices,'2026-11-04','2026-10-02');
 assert.equal(r.passes[1].id,'b');assert.equal(r.passes[1].start,'2026-10-04');assert.equal(r.currentRemaining,2);assert.equal(r.labels['v2_2026-10-04'],'1');assert.deepEqual(f.invoices,invoices);
 const cancelled=records.map(r=>r.day==='2026-10-02'?{...r,status:'paused',units:0}:r);
 const back=p(f.account,f.seed,cancelled,f.invoices,'2026-11-04','2026-10-02');assert.equal(back.currentPassId,'a');assert.equal(back.currentRemaining,0);assert.equal(back.passes[1].actual,false);
});
test('canonical ledger: a double lesson can cross passes and archived makeup does not consume a current slot',()=>{
 const s=setup(),f=canonicalFixture(),p=s.load('lesson-ledger').projectLessonLedger;
 f.seed.passes=f.seed.passes.slice(0,1);f.invoices=f.invoices.slice(0,1);f.seed.archived=[{day:'2026-09-14',passId:'archived',ordinal:null,charged:0,makeupEligible:true}];
 const rows=[f.row('2026-10-01'),f.row('2026-10-02'),f.row('2026-10-03'),f.row('2026-10-04','present',2),f.row('2026-10-06','makeup',1,'2026-09-14')];
 const r=p(f.account,f.seed,rows,f.invoices,'2026-11-04');assert.equal(r.labels['v2_2026-10-04'],'4·1');assert.equal(r.currentRemaining,3);assert.equal(r.assignments['v2_2026-10-04'].length,2);assert.equal(r.previousMakeups,0);assert.deepEqual(r.issues,[]);
});
test('canonical correction: confirmed duplicate receipt preserves both receipts and attendance facts and is idempotent',async()=>{
 const s=setup(),f=canonicalFixture();s.records.set('opsAccounts/v2',{...f.account,updatedAt:'v1',currentPassId:'a',currentPassStart:'2026-10-01',remaining:6});
 for(const i of f.invoices)s.records.set('opsInvoices/'+i.id,{...i,updatedAt:'v1'});
 const keep={id:'keep',invoiceId:'a',studentId:'v2',amount:180000,method:'지역화폐',paymentDate:'2026-10-14',at:'original'},drop={...keep,id:'drop',invoiceId:'b',paymentDate:'2026-10-15'};
 s.records.set('opsPayments/keep',keep);s.records.set('opsPayments/drop',drop);s.records.set('opsAttendance/lesson',{...f.row('2026-10-05'),id:'lesson',passId:'a'});
 const svc=s.load('course-ledger-service'),correction=s.load('ledger-correction'),e=await svc.readCourseLedgerEvidence('v2');
 const input={studentId:'v2',requestId:'dedup',fingerprint:svc.ledgerFingerprint(e),kind:'duplicate-receipt',keepPaymentId:'keep',duplicatePaymentId:'drop',targetInvoiceId:'b',lessonDate:'2026-10-05',reason:'원장 확인: 10월 14일에 한 번 수납'};
 await assert.rejects(correction.correctLedgerLink({...input,fingerprint:'stale'},'owner'),/변경/);
 await correction.correctLedgerLink(input,'owner');assert.equal((await correction.correctLedgerLink(input,'owner')).duplicate,true);
 for(const key of ['amount','method','paymentDate','at']){assert.equal(s.records.get('opsPayments/keep')[key],keep[key]);assert.equal(s.records.get('opsPayments/drop')[key],drop[key]);}
 assert.equal(s.records.get('opsPayments/drop').duplicateOf,'keep');assert.ok(s.records.get('opsPayments/drop').cancelledAt);assert.equal(s.records.get('opsPayments/keep').invoiceId,'b');assert.equal(s.records.get('opsInvoices/a').status,'cancelled');assert.equal(s.records.get('opsInvoices/b').paid,180000);assert.equal(s.records.get('opsAttendance/lesson').units,1);assert.equal(s.records.get('opsAccounts/v2').remaining,6);
});
test('canonical correction: owner-confirmed original absence dates do not re-charge makeups or alter receipts',async()=>{
 const s=setup(),f=canonicalFixture();s.records.set('opsAccounts/v2',{...f.account,updatedAt:'v1',remaining:1});
 const rows=[f.row('2026-10-24','makeup',1,'2026-09-21'),f.row('2026-10-31','makeup',1,'2026-10-15')];for(const r of rows)s.records.set('opsAttendance/'+r.id,r);
 const svc=s.load('course-ledger-service'),e=await svc.readCourseLedgerEvidence('v2');
 await s.load('ledger-correction').correctLedgerLink({studentId:'v2',requestId:'makeups',fingerprint:svc.ledgerFingerprint(e),kind:'makeup-source',links:[{attendanceId:rows[0].id,sourceDay:'2026-09-14'},{attendanceId:rows[1].id,sourceDay:'2026-09-21'}],reason:'원장 확인: 9월 14일과 21일 결석의 보강'},'owner');
 assert.equal(s.records.get('opsAttendance/'+rows[0].id).relatedDay,'2026-09-14');assert.equal(s.records.get('opsAttendance/'+rows[1].id).relatedDay,'2026-09-21');
 for(const r of rows){assert.equal(s.records.get('opsAttendance/'+r.id).day,r.day);assert.equal(s.records.get('opsAttendance/'+r.id).units,1);}
 assert.equal(s.records.get('opsAttendance/v2_2026-09-14').units,0);assert.equal(s.records.get('opsAccounts/v2').remaining,1);assert.equal([...s.records.keys()].some(k=>k.startsWith('opsNotices/')),false);
});
test('canonical ledger: Lee Dogyeom has one regular lesson left; September makeups never consume October slots',()=>{
 const s=setup(),f=canonicalFixture();f.account.planUnits=8;f.account.planAmount=170000;f.invoices=[{...f.invoices[0],units:8,amount:170000,lessonDate:'2026-10-12',cycleStart:'2026-10-12'}];
 f.seed.from='2026-10-12';f.seed.passes=[{id:'a',invoiceId:'a',start:'2026-10-12',units:8,amount:170000}];f.seed.archived=['2026-09-14','2026-09-21'].map(day=>({day,passId:'old',ordinal:null,charged:0,makeupEligible:true}));
 const rows=['12','15','19','22','26','29'].map(d=>f.row('2026-10-'+d));rows.push(f.row('2026-10-24','makeup',1,'2026-09-14'),f.row('2026-10-31','makeup',1,'2026-09-21'),f.row('2026-11-02','absent',0));
 const r=s.load('lesson-ledger').projectLessonLedger(f.account,f.seed,rows,f.invoices,'2026-11-04');assert.equal(r.currentRemaining,1);assert.equal(r.labels['v2_2026-11-02'],'7');assert.equal(r.previousMakeups,0);assert.equal(r.passes[0].charged,6);assert.deepEqual(r.issues,[]);
 const preview=s.load('lesson-ledger').projectLessonLedger(f.account,f.seed,[...rows,{...f.row('2026-11-05'),projected:true}],f.invoices,'2026-11-04');assert.equal(preview.labels['v2_2026-11-05'],'8');assert.equal(preview.currentRemaining,1);
});
test('canonical correction: two confirmed receipt links swap atomically without changing money or balances',async()=>{
 const s=setup(),f=canonicalFixture();s.records.set('opsAccounts/v2',{...f.account,updatedAt:'v1',remaining:3});
 for(const i of f.invoices)s.records.set('opsInvoices/'+i.id,i);
 const p1={id:'p1',invoiceId:'a',studentId:'v2',amount:180000,method:'현금',paymentDate:'2026-09-30'},p2={...p1,id:'p2',invoiceId:'b',paymentDate:'2026-10-22'};s.records.set('opsPayments/p1',p1);s.records.set('opsPayments/p2',p2);
 const svc=s.load('course-ledger-service'),e=await svc.readCourseLedgerEvidence('v2');
 await s.load('ledger-correction').correctLedgerLink({studentId:'v2',requestId:'swap',fingerprint:svc.ledgerFingerprint(e),kind:'receipt-links',links:[{paymentId:'p1',invoiceId:'b',lessonDate:'2026-09-30'},{paymentId:'p2',invoiceId:'a',lessonDate:'2026-10-28'}],reason:'원장 확인: 각 수강권 시작일에 맞게 연결'},'owner');
 assert.equal(s.records.get('opsPayments/p1').invoiceId,'b');assert.equal(s.records.get('opsPayments/p2').invoiceId,'a');assert.equal(s.records.get('opsPayments/p1').paymentDate,'2026-09-30');assert.equal(s.records.get('opsInvoices/a').lessonDate,'2026-10-28');assert.equal(s.records.get('opsAccounts/v2').remaining,3);
});

async function canonicalServiceFixture(){
 const s=setup();await s.seed('v2',1);const f=canonicalFixture();
 Object.assign(s.records.get('opsAccounts/v2'),{...f.account,remaining:1,ledgerVersion:2,currentPassId:'a',currentPassStart:'2026-10-01',updatedAt:'v1'});
 f.invoices=f.invoices.slice(0,1);f.seed.passes=f.seed.passes.slice(0,1);
 for(const i of f.invoices)s.records.set('opsInvoices/'+i.id,{...i,updatedAt:'v1',creditUnits:0,allocatedUnits:4,createdAt:'2026-10-01'});
 for(const day of ['2026-10-01','2026-10-02','2026-10-03']){const r=f.row(day);s.records.set('opsAttendance/'+r.id,{...r,updatedAt:'v1',passId:'a'});}
 s.records.set('opsPayments/receipt',{id:'receipt',studentId:'v2',invoiceId:'a',amount:180000,paymentDate:'2026-10-01',method:'카드'});
 s.records.set('opsCourseLedgers/v2',{version:2,seed:f.seed,revision:'v1'});
 return {...s,f};
}
test('canonical review reads the saved ledger, ignores unapplied sheet proposals and flags mismatched receipts',async()=>{
 const s=await canonicalServiceFixture(),svc=s.load('course-ledger-service');
 s.records.set('opsLessonReferences/2026-10',{references:[{studentId:'v2',day:'2026-10-03',value:'1',color:'',row:1}]});
 s.records.set('opsLedgerSources/v2',{history:[s.f.row('2026-10-04')],cells:[],source:'pending'});
 const before=structuredClone(s.records),rows=await svc.courseLedgerReports(true),r=rows.find(r=>r.studentId==='v2');
 assert.equal(r.version,2);assert.equal(r.currentRemaining,1);assert.equal(r.repair,null);assert.deepEqual(r.issues,[]);
 assert.equal(r.passes.length,1);assert.equal(r.passes[0].slots[2].originDay,'2026-10-03');assert.equal(r.passes[0].paymentStatus,'paid');
 assert.deepEqual(s.records,before);
 s.records.get('opsPayments/receipt').amount=1;
 const mismatch=(await svc.courseLedgerReports()).find(r=>r.studentId==='v2');
 assert.equal(mismatch.passes[0].paymentStatus,'review');assert.ok(mismatch.issues.some(x=>x.includes('실제 수납')));
});
test('canonical migration retries cannot report completion while source records have unresolved makeup conflicts',async()=>{
 const s=await canonicalServiceFixture(),svc=s.load('course-ledger-service');
 const row=s.f.row('2026-10-04','makeup',1,'2026-10-03');
 s.records.set('opsAttendance/'+row.id,row);
 const evidence=await svc.readCourseLedgerEvidence('v2'),before=structuredClone(s.records);
 const reports=await s.load('ledger-migration-service').ledgerMigrationReports();
 const report=reports.find(r=>r.studentId==='v2');assert.equal(report.ready,false);assert.equal(report.pendingSource,false);
 await assert.rejects(s.load('ledger-migration-service').migrateLessonLedger({studentId:'v2',fingerprint:svc.ledgerFingerprint(evidence)},'owner'),/원수업/);
 assert.deepEqual(s.records,before);
});
test('canonical integration: complete and renew derive balances atomically; repeat never adds units',async()=>{
 const s=await canonicalServiceFixture(),money=structuredClone(s.records.get('opsPayments/receipt'));
 await s.service.recordAttendance({studentId:'v2',day:'2026-10-04',status:'absent',units:0},'owner');
 assert.equal(s.records.get('opsAccounts/v2').remaining,0);
 await s.service.recordAttendance({studentId:'v2',day:'2026-10-05',status:'present',units:1},'owner');
 assert.equal(s.records.get('opsAccounts/v2').remaining,3);
 const p=s.records.get('opsAccounts/v2').currentPassId;assert.notEqual(p,'a');
 const next=[...s.records.values()].find(i=>i.passId===p&&i.status==='open');assert.equal(next.paid,0);assert.equal(next.lessonDate,'2026-10-05');
 const row=s.records.get('opsAttendance/v2_2026-10-05');await s.service.recordAttendance({studentId:'v2',day:row.day,status:'present',units:1,expectedUpdatedAt:row.updatedAt},'owner');
 assert.equal(s.records.get('opsAccounts/v2').remaining,3);assert.deepEqual(s.records.get('opsPayments/receipt'),money);
});
test('canonical integration: old makeup, pause and past attendance replay use one ledger and preserve receipts',async()=>{
 const s=await canonicalServiceFixture(),money=structuredClone(s.records.get('opsPayments/receipt'));
 const r=s.records.get('opsAttendance/v2_2026-10-02');await s.service.recordAttendance({studentId:'v2',day:r.day,status:'travel',units:0,expectedUpdatedAt:r.updatedAt},'owner');assert.equal(s.records.get('opsAccounts/v2').remaining,1);
 await s.service.recordAttendance({studentId:'v2',day:'2026-10-04',status:'makeup',units:1,relatedDay:r.day},'owner');assert.equal(s.records.get('opsAccounts/v2').remaining,1);
 await s.service.recordAttendance({studentId:'v2',day:'2026-10-05',status:'present',units:1},'owner');assert.equal(s.records.get('opsAccounts/v2').remaining,0);
 const old=s.records.get('opsAttendance/v2_2026-10-03');await s.service.recordAttendance({studentId:'v2',day:old.day,status:'paused',units:0,expectedUpdatedAt:old.updatedAt},'owner');assert.equal(s.records.get('opsAccounts/v2').remaining,1);assert.equal(s.records.get('opsCourseLedgers/v2').projection.labels['v2_2026-10-05'],'3');
 assert.deepEqual(s.records.get('opsPayments/receipt'),money);
});
test('canonical integration: migration is fresh, atomic, idempotent and leaves source facts unchanged',async()=>{
 const s=await canonicalServiceFixture();s.records.delete('opsCourseLedgers/v2');delete s.records.get('opsAccounts/v2').ledgerVersion;
 const svc=s.load('course-ledger-service'),e=await svc.readCourseLedgerEvidence('v2'),fp=svc.ledgerFingerprint(e),before=structuredClone(s.records),migration=s.load('ledger-migration-service');
 await assert.rejects(migration.migrateLessonLedger({studentId:'v2',fingerprint:'stale'},'owner'),/변경/);assert.deepEqual(s.records,before);
 await migration.migrateLessonLedger({studentId:'v2',fingerprint:fp},'owner');assert.equal(s.records.get('opsAccounts/v2').ledgerVersion,2);assert.equal(s.records.get('opsAccounts/v2').remaining,1);
 assert.equal((await migration.migrateLessonLedger({studentId:'v2',fingerprint:fp},'owner')).duplicate,true);
 assert.deepEqual(s.records.get('opsPayments/receipt'),before.get('opsPayments/receipt'));
 for(const [path,r] of before)if(path.startsWith('opsAttendance/'))for(const field of ['day','status','units','at','relatedDay'])assert.deepEqual(s.records.get(path)[field],r[field]);
 assert.equal([...s.records.keys()].some(k=>k.startsWith('opsNotices/')),false);
});
test('canonical UI: monthly numbers and forecasts use the same slots despite stale spreadsheet anchors',async()=>{
 const s=await canonicalServiceFixture(),e=await s.load('course-ledger-service').readCourseLedgerEvidence('v2');e.account.schedule={rules:[{start:'2026-10-01',weekdays:[1,2,3,4,5]}],moves:[]};
 const context={positions:{},cycleStarts:[],references:[{studentId:'v2',day:'2026-10-03',value:'1',color:'#000000'}],canonical:{v2:{seed:s.f.seed,records:e.attendance,invoices:e.invoices,today:'2026-10-04'}}};
 const r=s.load('attendance-forecast').attendanceForecastSequence([e.account],e.attendance,[],context,['2026-10-06','2026-10-07'],'2026-10-04');
 assert.equal(r.sequence.labels.get('v2_2026-10-03'),'3');assert.equal(r.forecast.get('v2_2026-10-06'),'4');assert.equal(r.forecast.get('v2_2026-10-07'),'1');assert.equal(e.account.remaining,1);
});
test('canonical integration: paid future pass survives replay and cancellation without changing payment facts',async()=>{
 const s=await canonicalServiceFixture();await s.service.recordAttendance({studentId:'v2',day:'2026-10-04',status:'present',units:1},'owner');await s.service.recordAttendance({studentId:'v2',day:'2026-10-05',status:'present',units:1},'owner');
 const invoice=[...s.records.entries()].find(([k,i])=>k.startsWith('opsInvoices/')&&i.id!=='a')[1];Object.assign(invoice,{paid:180000,status:'paid'});const receipt={id:'next-receipt',studentId:'v2',invoiceId:invoice.id,amount:180000,paymentDate:'2026-10-05',method:'현금'};s.records.set('opsPayments/next-receipt',receipt);
 const old=s.records.get('opsAttendance/v2_2026-10-02');await s.service.recordAttendance({studentId:'v2',day:old.day,status:'paused',units:0,expectedUpdatedAt:old.updatedAt},'owner');
 assert.equal(s.records.get('opsAccounts/v2').currentPassId,'a');assert.equal(s.records.get('opsAccounts/v2').remaining,0);assert.equal(s.records.get('opsInvoices/'+invoice.id).allocationState,'pending');assert.deepEqual(s.records.get('opsPayments/next-receipt'),receipt);
 await s.service.recordAttendance({studentId:'v2',day:'2026-10-06',status:'present',units:1},'owner');assert.equal(s.records.get('opsAccounts/v2').remaining,3);assert.equal(s.records.get('opsInvoices/'+invoice.id).lessonDate,'2026-10-06');assert.equal(s.records.get('opsInvoices/'+invoice.id).paid,180000);
});
test('canonical integration: dated plan changes, future leave and advance makeup never duplicate current credits',async()=>{
 const s=await canonicalServiceFixture(),a=s.records.get('opsAccounts/v2');a.updatedAt='2026-11-04T01:00:00Z';
 await s.service.saveNextPass({studentId:'v2',expectedUpdatedAt:a.updatedAt,units:8,amount:160000,mode:'date',start:'2026-10-04',note:'주 2회 변경'},'owner');
 await s.service.recordAttendance({studentId:'v2',day:'2026-10-04',status:'present',units:1},'owner');assert.equal(s.records.get('opsAccounts/v2').remaining,7);assert.equal(s.records.get('opsAccounts/v2').planUnits,8);
 const future='2999-01-08';await s.service.recordAttendance({studentId:'v2',day:future,status:'travel',units:0},'owner');assert.equal(s.records.get('opsAccounts/v2').remaining,7);
 await s.service.recordAttendance({studentId:'v2',day:'2026-10-06',status:'makeup',units:1,relatedDay:future},'owner');assert.equal(s.records.get('opsAccounts/v2').remaining,6);
 assert.equal(s.records.get('opsAttendance/v2_2026-10-06').passId,s.records.get('opsAttendance/v2_'+future).passId);
 const before=structuredClone(s.records);await assert.rejects(s.service.recordAttendance({studentId:'v2',day:'2026-10-07',status:'makeup',units:1,relatedDay:future},'owner'),/보강|중복/);assert.deepEqual(s.records,before);
});
test('canonical integrity scanner cannot restore a legacy mutable balance after migration',async()=>{
 const s=await canonicalServiceFixture(),before=structuredClone(s.records);await s.load('integrity-service').scanBillingIntegrity('owner');assert.deepEqual(s.records,before);
});
test('canonical sheet evidence: original historical lessons fill gaps without overwriting native attendance or importing future lessons',async()=>{
 const s=await canonicalServiceFixture(),e=await s.load('course-ledger-service').readCourseLedgerEvidence('v2');e.attendance=[{...s.f.row('2026-10-12','paused',0)}];
 const input={source:'https://docs.google.com/spreadsheets/d/confirmed/edit',cells:[{day:'2026-10-01',value:'1',color:'#FF00FF',sheet:'26년 10월',cell:'D4'},{day:'2026-10-02',value:'2',color:'',sheet:'26년 10월',cell:'E4'},{day:'2026-10-12',value:'3',color:'',sheet:'26년 10월',cell:'O4'},{day:'2026-11-06',value:'4',color:'',sheet:'26년 11월',cell:'I4'}]};
 const sheet=s.load('ledger-sheet-source').prepareLedgerSheetSource(e,input,'2026-11-04');assert.deepEqual(sheet.history.map(r=>r.day),['2026-10-01','2026-10-02']);assert.equal(sheet.cells.some(c=>c.day==='2026-11-06'),false);
 const p=s.load('lesson-ledger-migration').prepareLessonLedger({...e,sheet},'2026-11-04','fp');assert.equal(p.ready,true);assert.equal(p.afterRemaining,2);assert.equal(p.projection.labels['v2_2026-10-12'],undefined);
});
test('canonical sheet evidence: source-linked historical cancellation replays balance while preserving original sheet and receipts',async()=>{
 const s=await canonicalServiceFixture();s.records.delete('opsCourseLedgers/v2');const a=s.records.get('opsAccounts/v2');delete a.ledgerVersion;
 for(const key of [...s.records.keys()])if(key.startsWith('opsAttendance/'))s.records.delete(key);
 const source={source:'https://docs.google.com/spreadsheets/d/confirmed/edit',cells:[{day:'2026-10-01',value:'1',color:'#FF00FF',cell:'D4',sheet:'26년 10월'},{day:'2026-10-02',value:'2',color:'',cell:'E4',sheet:'26년 10월'}]};
 const svc=s.load('course-ledger-service'),e=await svc.readCourseLedgerEvidence('v2'),sheet=s.load('ledger-sheet-source').prepareLedgerSheetSource(e,source,'2026-11-04');s.records.set('opsLedgerSources/v2',sheet);
 const fresh=await svc.readCourseLedgerEvidence('v2');await s.load('ledger-migration-service').migrateLessonLedger({studentId:'v2',fingerprint:svc.ledgerFingerprint(fresh)},'owner');assert.equal(s.records.get('opsAccounts/v2').remaining,2);
 const revision=JSON.stringify(['2','', '']);await s.service.correctLegacyAttendance({studentId:'v2',day:'2026-10-02',status:'paused',ordinal:'',expectedRevision:revision,note:'수강 일시 정지'},'owner');assert.equal(s.records.get('opsAccounts/v2').remaining,3);assert.deepEqual(s.records.get('opsLedgerSources/v2'),sheet);assert.equal(s.records.get('opsPayments/receipt').amount,180000);
});
test('canonical correction: sheet-confirmed pass units preserve receipt money and do not credit balance',async()=>{
 const s=setup(),f=canonicalFixture();s.records.set('opsAccounts/v2',{...f.account,remaining:5});
 s.records.set('opsInvoices/a',{...f.invoices[0],units:12,allocatedUnits:12,amount:160000,paid:160000});
 const receipt={id:'p',studentId:'v2',invoiceId:'a',amount:160000,method:'지역화폐',paymentDate:'2026-09-30'};s.records.set('opsPayments/p',receipt);
 const svc=s.load('course-ledger-service'),e=await svc.readCourseLedgerEvidence('v2');
 const input={studentId:'v2',requestId:'units',fingerprint:svc.ledgerFingerprint(e),kind:'receipt-links',links:[{paymentId:'p',invoiceId:'a',lessonDate:'2026-09-29',units:8}],reason:'출결 현황 9/29~10/21 1~8회 및 등록 현황 주 2회 확인'};
 await s.load('ledger-correction').correctLedgerLink(input,'owner');assert.equal(s.records.get('opsInvoices/a').units,8);assert.equal(s.records.get('opsInvoices/a').amount,160000);assert.equal(s.records.get('opsAccounts/v2').remaining,5);
 for(const k of ['amount','method','paymentDate'])assert.equal(s.records.get('opsPayments/p')[k],receipt[k]);
 const before=structuredClone(s.records);await s.load('ledger-correction').correctLedgerLink(input,'owner');assert.deepEqual(s.records,before);
});

test('canonical UI: imported history renders recalculated numbers without modifying original sheet evidence',()=>{
 const s=setup(),f=canonicalFixture(),source={studentId:'v2',day:'2026-10-03',value:'3',color:'#000000'},labels=new Map([['v2_2026-10-03','2']]);
 assert.equal(s.load('attendance-appearance').canonicalLegacyDisplay(source,{...f.account,ledgerVersion:2},labels).value,'2');assert.equal(source.value,'3');
 assert.equal(s.load('attendance-appearance').canonicalLegacyDisplay({...source,status:'paused'},{...f.account,ledgerVersion:2},labels).value,'');
 assert.equal(s.load('attendance-appearance').canonicalLegacyDisplay(source,f.account,labels).value,'3');
});
test('canonical integration: future prepaid rights remain visible separately from an exhausted current pass',async()=>{
 const s=await canonicalServiceFixture(),future='2999-01-01';
 s.records.set('opsInvoices/future',{...s.f.invoices[0],id:'future',passId:'future',lessonDate:future,cycleStart:future});
 s.records.get('opsCourseLedgers/v2').seed.passes.push({id:'future',invoiceId:'future',start:future,units:4,amount:180000,fixedStart:true});
 await s.service.recordAttendance({studentId:'v2',day:'2026-10-04',status:'present',units:1},'owner');
 const a=s.records.get('opsAccounts/v2');assert.equal(a.remaining,0);assert.deepEqual(a.upcomingPasses,[{start:future,remaining:4}]);assert.equal(s.records.get('opsInvoices/future').paid,180000);
});

test('canonical integration: renewal reuses a legacy undated unpaid invoice instead of duplicating the bill',async()=>{
 const s=await canonicalServiceFixture();s.records.set('opsInvoices/legacy-pending',{id:'legacy-pending',studentId:'v2',name:'학생',units:4,amount:180000,paid:0,status:'open',needsReview:false,createdAt:'2026-10-01'});
 await s.service.recordAttendance({studentId:'v2',day:'2026-10-04',status:'present',units:1},'owner');
 await s.service.recordAttendance({studentId:'v2',day:'2026-10-05',status:'present',units:1},'owner');
 assert.equal(s.records.get('opsAccounts/v2').currentPassId,'legacy-pending');assert.equal(s.records.get('opsAccounts/v2').remaining,3);
 assert.equal(s.records.get('opsInvoices/legacy-pending').lessonDate,'2026-10-05');assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsInvoices/')).length,2);
});
test('canonical sheet supplement: missing middle lessons are previewed and applied once, preserving native pauses and receipts',async()=>{
 const s=await canonicalServiceFixture();s.records.delete('opsAttendance/v2_2026-10-02');s.records.get('opsAccounts/v2').remaining=2;
 const svc=s.load('course-ledger-service'),e=await svc.readCourseLedgerEvidence('v2'),money=structuredClone(s.records.get('opsPayments/receipt'));
 const input={source:'https://docs.google.com/spreadsheets/d/confirmed/edit',cells:['01','02','03'].map((d,i)=>({day:'2026-10-'+d,value:String(i+1),color:'#000000',sheet:'26년 10월',cell:`D${i+1}`}))};
 const source=s.load('ledger-sheet-source').prepareLedgerSheetSource(e,input,'2026-11-04');assert.deepEqual(source.history.map(r=>r.day),['2026-10-02']);s.records.set('opsLedgerSources/v2',source);
 const fresh=await svc.readCourseLedgerEvidence('v2'),fp=svc.ledgerFingerprint(fresh),preview=s.load('lesson-ledger-migration').previewLessonLedgerMigration(fresh,'2026-11-04',fp,s.records.get('opsCourseLedgers/v2'));
 assert.equal(preview.pendingSource,true);assert.equal(preview.ready,true);assert.equal(preview.afterRemaining,1);assert.equal(s.records.get('opsAccounts/v2').remaining,2);
 await s.load('ledger-migration-service').migrateLessonLedger({studentId:'v2',fingerprint:fp},'owner');assert.equal(s.records.get('opsAccounts/v2').remaining,1);assert.deepEqual(s.records.get('opsPayments/receipt'),money);assert.equal(s.records.has('opsAttendance/v2_2026-10-02'),false);
 const before=structuredClone(s.records);await s.load('ledger-migration-service').migrateLessonLedger({studentId:'v2',fingerprint:fp},'owner');assert.deepEqual(s.records,before);
});

test('canonical migration guards against consuming a dated next pass before its first lesson',()=>{
 const s=setup(),f=canonicalFixture();f.invoices[1].lessonDate='2026-10-06';f.invoices[1].cycleStart='2026-10-06';f.seed.passes[1].start='2026-10-06';
 const p=s.load('lesson-ledger').projectLessonLedger(f.account,f.seed,['01','02','03','04','05'].map(d=>f.row('2026-10-'+d)),f.invoices,'2026-11-04');assert.ok(p.issues.some(v=>v.includes('첫 수업일 확인')));
});

test('daily review: Korean closing day, midnight delay, leap-year and month-end boundaries',()=>{
 const s=setup(),v=s.load('integrity-review');
 assert.equal(v.reviewDay(new Date('2026-11-30T14:30:00Z')),'2026-11-30');
 assert.equal(v.reviewDay(new Date('2026-11-30T15:15:00Z')),'2026-11-30');
 assert.equal(v.closedAttendanceDay(new Date('2026-11-04T05:00:00Z')),'2026-11-03');
 assert.equal(v.closedAttendanceDay(new Date('2026-11-04T14:30:00Z')),'2026-11-04');
 assert.equal(v.lastDayOfMonth('2028-02'),'2028-02-29');assert.equal(v.lastDayOfMonth('2026-02'),'2026-02-28');
});
test('daily review: scheduled omissions respect one-off moves, pause/travel, closures and future dates',async()=>{
 const s=await canonicalServiceFixture(),svc=s.load('course-ledger-service'),v=s.load('integrity-review');
 const e=await svc.readCourseLedgerEvidence('v2');e.account.schedule={rules:[{start:'2026-10-01',weekdays:[1,2,3,4,5]}],moves:[{from:'2026-11-02',to:'2026-11-07'}]};
 const ctx={owner:{},seed:s.f.seed},before=structuredClone(e);
 let r=v.reviewAccount(e,ctx,'2026-11-07',['2026-10-09','2026-11-02','2026-11-03','2026-11-07','2026-11-09'],'stamp');
 assert.deepEqual(r.issues.filter(i=>i.kind==='attendance-missing').map(i=>i.day),['2026-11-03','2026-11-07']);assert.deepEqual(e,before);
 for(const status of ['paused','travel','absent','cancelled']){e.attendance.push(s.f.row('2026-11-03',status,0));assert.equal(v.reviewAccount(e,ctx,'2026-11-03',['2026-11-03'],'stamp').issues.some(i=>i.kind==='attendance-missing'),false);e.attendance.pop();}
 assert.equal(v.reviewAccount(e,{...ctx,owner:{lifecycle:{status:'paused',until:'2026-12-31'}}},'2026-11-03',['2026-11-03'],'stamp').issues.some(i=>i.kind==='attendance-missing'),false);
});
test('daily review: full and scoped checks persist only diagnostics, retain other warnings and are idempotent',async()=>{
 const s=await integrityFixture();await s.seed('other',2);const svc=s.load('integrity-review-service');
 const before=structuredClone([...s.records].filter(([k])=>!k.startsWith('opsIntegrity')));
 const opts={scheduled:true,now:new Date('2026-11-04T14:30:00Z')};
 const first=await svc.runIntegrityReview('cron',opts);assert.equal(first.checked,2);assert(first.issues.length);assert.equal(first.lastFullDay,'2026-11-04');
 const reportCount=[...s.records.keys()].filter(k=>k.startsWith('opsIntegrityRuns/report_')).length;
 await svc.runIntegrityReview('cron',opts);assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsIntegrityRuns/report_')).length,reportCount);
 await svc.runIntegrityReview('owner',{now:new Date('2026-11-04T14:30:30Z')});await svc.runIntegrityReview('cron',opts);assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsIntegrityRuns/report_')).length,reportCount+1);
 const originalWarnings=first.issues.filter(i=>i.studentId==='p');
 await svc.runIntegrityReview('owner',{ids:['other'],now:new Date('2026-11-04T14:31:00Z')});
 const next=await svc.getIntegrityStatus();assert.deepEqual(next.issues.filter(i=>i.studentId==='p'),originalWarnings);
 assert.deepEqual([...s.records].filter(([k])=>!k.startsWith('opsIntegrity')),before);
});
test('daily review: receipt-only mutations resolve a single student and unknown IDs never trigger a full scan',async()=>{
 const s=await integrityFixture(),svc=s.load('integrity-review-service');await s.seed('untouched',2);
 await svc.reviewChangedOperation({action:'cancelPayment',paymentId:'receipt'},{ok:true},'owner');
 const state=s.records.get('opsIntegrityStatus/latest');assert.deepEqual(Object.keys(state.entries),['p']);assert.equal(state.lastFullAt,undefined);
 const before=structuredClone(s.records);await svc.reviewChangedOperation({action:'payment'},{ok:true},'owner');assert.deepEqual(s.records,before);
});
test('daily review: monthly totals retain inactive/orphan receipts, exclude soft cancellations and report ambiguous duplicates',()=>{
 const s=setup(),v=s.load('integrity-review'),e=ledgerFixture();e.account.active=false;
 const p={id:'one',studentId:'p',invoiceId:'old',amount:170000,method:'카드',paymentDate:'2026-10-02',at:'2026-10-03T00:00:00Z'};
 e.payments=[p,{...p,id:'cancelled',cancelledAt:'2026-10-04'},{...p,id:'duplicate'}];
 const orphan={...p,id:'orphan',studentId:'unknown',invoiceId:'missing',amount:50000,method:'현금'};
 const before=structuredClone(e),r=v.monthlyReview([e],'2026-10','stamp',[orphan]);
 assert.equal(r.amount,390000);assert.equal(r.receiptCount,3);assert.deepEqual(r.byMethod,{현금:50000,카드:340000});
 assert(r.issues.some(i=>i.kind==='duplicate-receipt'));assert(r.issues.some(i=>i.kind==='receipt-link'));assert(r.issues.some(i=>i.kind==='missing-student'));assert.deepEqual(e,before);
});
test('daily review: month-end summary is retained and past modifications mark it for recheck',async()=>{
 const s=await canonicalServiceFixture(),svc=s.load('integrity-review-service');
 await svc.runIntegrityReview('cron',{scheduled:true,now:new Date('2026-10-31T14:30:00Z')});
 assert.equal(s.records.get('opsIntegrityMonths/2026-10').amount,180000);
 await svc.runIntegrityReview('owner',{ids:['v2'],changedMonths:['2026-10'],now:new Date('2026-11-04T05:00:00Z')});
 assert.equal((await svc.getIntegrityStatus()).monthlyStale,true);
 await svc.runIntegrityReview('cron',{scheduled:true,now:new Date('2026-11-04T14:30:00Z')});assert.equal((await svc.getIntegrityStatus()).monthlyStale,false);
});
test('daily review: mutation routes enqueue only after successful saves; report GET never scans',async()=>{
 const s=setup(),queued=[],calls=[];
 const compile=(file,resolve)=>{const exports={};new Function('require','exports',ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(resolve,exports);return exports;};
 let fail=false;
 const auth={manager:async()=> 'owner',sameOrigin:()=>{},failure:e=>Response.json({error:e.message},{status:400})};
 const review={reviewChangedOperation:async(...args)=>calls.push(args),getIntegrityStatus:async()=>({checked:165}),runIntegrityReview:async()=>{throw Error('unexpected full scan');}};
 const operations=compile('src/app/api/operations/route.ts',id=>id==='next/server'?{after:fn=>queued.push(fn)}:id.endsWith('/auth')?auth:id.endsWith('/integrity-review-service')?review:id.endsWith('/service')?{configure:async()=>{if(fail)throw Error('invalid');return {accounts:[]};}}:s.load(id.split('/').at(-1)));
 const request=()=>new Request('https://test/api/operations',{method:'POST',body:JSON.stringify({action:'configure',studentId:'p'})});
 fail=true;assert.equal((await operations.POST(request())).status,400);assert.equal(queued.length,0);
 fail=false;assert.equal((await operations.POST(request())).status,200);assert.equal(queued.length,1);await queued[0]();assert.equal(calls[0][0].studentId,'p');
 const reports=compile('src/app/api/operations/integrity/route.ts',id=>id.endsWith('/auth')?auth:review);
 assert.deepEqual(await (await reports.GET(new Request('https://test/api/operations/integrity'))).json(),{checked:165});
 // Tabs opened before deployment still POST every minute. Serve only the saved
 // result, retaining the old response shape, until the user reloads that tab.
 for(let n=0;n<3;n++)assert.deepEqual(await (await reports.POST(new Request('https://test/api/operations/integrity',{method:'POST'}))).json(),{checked:165,repaired:[]});
 let full=0;review.runIntegrityReview=async()=>{full++;return {checked:165};};
 assert.equal((await reports.POST(new Request('https://test/api/operations/integrity',{method:'POST',headers:{'X-Integrity-Review':'manual'}}))).status,200);assert.equal(full,1);
});
test('daily review: scheduled endpoint requires authorization and preserves existing Vercel jobs',async()=>{
 const s=setup(),exports={},calls=[];let authorized=false;
 const code=ts.transpileModule(fs.readFileSync('src/app/api/cron/review-operations/route.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 new Function('require','exports',code)(id=>id.endsWith('/auth')?{cron:()=>{if(!authorized)throw Error('Unauthorized');},failure:()=>Response.json({error:'Unauthorized'},{status:401})}:{runIntegrityReview:async(...args)=>{calls.push(args);return {checked:165};}},exports);
 assert.equal((await exports.GET(new Request('https://test/api/cron/review-operations'))).status,401);assert.equal(calls.length,0);
 authorized=true;assert.equal((await exports.GET(new Request('https://test/api/cron/review-operations'))).status,200);assert.equal(calls[0][1].scheduled,true);
 const config=JSON.parse(fs.readFileSync('vercel.json','utf8'));assert(config.crons.some(c=>c.path==='/api/cron/review-operations'&&c.schedule==='30 14 * * *'));assert(config.crons.some(c=>c.path==='/api/cron/delete-expired-videos'&&c.schedule==='0 15 * * *'));
});
test('daily review: undated receipts use Korean calendar month without being silently omitted',()=>{
 const s=setup(),v=s.load('integrity-review'),e=ledgerFixture();e.payments=[{id:'late',studentId:'p',invoiceId:'old',amount:170000,method:'카드',at:'2026-10-31T16:00:00Z'}];
 assert.equal(v.monthlyReview([e],'2026-10','stamp').amount,0);const r=v.monthlyReview([e],'2026-11','stamp');assert.equal(r.amount,170000);assert(r.issues.some(i=>i.kind==='payment-date'&&i.day==='2026-11-01'));
});
test('daily review: failure keeps the previous result and releases the lease for retry',async()=>{
 const s=await canonicalServiceFixture(),svc=s.load('integrity-review-service');await svc.runIntegrityReview('owner',{now:new Date('2026-11-04T05:00:00Z')});
 const prior=structuredClone(s.records.get('opsIntegrityStatus/latest'));
 s.records.set('opsPayments/bad',{id:'bad',studentId:'v2',invoiceId:'a',amount:1,method:'카드',at:'invalid'});
 await assert.rejects(svc.runIntegrityReview('cron',{scheduled:true,now:new Date('2026-11-30T14:30:00Z')}));
 const after=s.records.get('opsIntegrityStatus/latest');assert.deepEqual(after.entries,prior.entries);assert(after.error);assert.equal(s.records.get('opsIntegrityRuns/full').leaseUntil,0);
 s.records.delete('opsPayments/bad');await svc.runIntegrityReview('cron',{scheduled:true,now:new Date('2026-11-30T14:30:00Z')});assert.equal((await svc.getIntegrityStatus()).error,'');
});

// Enrollment/invoice contract regressions. All fixtures are synthetic.
async function staleUnusedClaim(s){
 await s.seed('p',1);
 const a=s.records.get('opsAccounts/p');
 Object.assign(a,{currentPassId:'current',currentPassStart:'2026-10-12',openInvoiceId:'stale'});
 s.records.set('opsInvoices/stale',{id:'stale',studentId:'p',name:'가상 학생',units:12,amount:180000,paid:0,status:'open',reason:'수동 출결 기록 후 소진',needsReview:false,linkReview:true,createdAt:'2026-10-15T00:00:00Z'});
 return s.load('invoice-contract-service');
}
test('contract audit corrects only the unused stale claim, preserves all originals and is idempotent',async()=>{
 const s=setup(),api=await staleUnusedClaim(s);
 s.records.set('opsInvoices/current',{id:'current',studentId:'p',units:8,amount:160000,paid:160000,status:'paid',lessonDate:'2026-10-12',passId:'current',allocationState:'allocated'});
 s.records.set('opsPayments/paid',{id:'paid',studentId:'p',invoiceId:'current',amount:160000,method:'카드',paymentDate:'2026-10-15'});
 s.records.set('opsAttendance/p_2026-10-16',{id:'p_2026-10-16',studentId:'p',day:'2026-10-16',status:'present',units:1,passId:'current'});
 const originals=structuredClone([...s.records].filter(([k])=>!k.startsWith('opsAudit/')&&k!=='opsInvoices/stale'));
 const report=(await api.invoiceContractReports()).find(r=>r.studentId==='p');assert.deepEqual(report.findings.map(f=>f.fix),[{units:8,amount:160000}]);
 const request={studentId:'p',fingerprint:report.fingerprint};
 const outcomes=await Promise.all([api.reconcileInvoiceContracts(request,'owner'),api.reconcileInvoiceContracts(request,'owner')]);
 assert.equal(outcomes.filter(r=>r.duplicate).length,1);
 assert.deepEqual([...s.records].filter(([k])=>!k.startsWith('opsAudit/')&&k!=='opsInvoices/stale'),originals);
 assert.equal(s.records.get('opsInvoices/stale').units,8);assert.equal(s.records.get('opsInvoices/stale').amount,160000);assert.equal(s.records.get('opsInvoices/stale').paid,0);
 const audits=[...s.records.values()].filter(v=>v.action==='reconcile-invoice-contracts');assert.equal(audits.length,1);assert.equal(audits[0].detail.changes[0].before.units,12);
 assert.equal((await api.invoiceContractReports())[0].findings.length,0);
});
test('contract repair rejects stale evidence and never infers a receipt or edits used, paid, duplicate or reserved claims',async()=>{
 for(const patch of ['receipt','cancelled-receipt','used','duplicate','reservation','notice','changed']){
  const s=setup(),api=await staleUnusedClaim(s),preview=(await api.invoiceContractReports())[0];
  if(patch.includes('receipt'))s.records.set('opsPayments/r',{id:'r',studentId:'p',invoiceId:'stale',amount:1000,...(patch==='cancelled-receipt'?{cancelledAt:'2026-11-01'}:{})});
  if(patch==='used')s.records.set('opsAttendance/p_2026-10-20',{id:'p_2026-10-20',studentId:'p',day:'2026-10-20',status:'travel',units:0,passId:'stale'});
  if(patch==='duplicate')s.records.set('opsInvoices/other',{...s.records.get('opsInvoices/stale'),id:'other'});
  if(patch==='reservation')s.records.get('opsAccounts/p').nextPass={invoiceId:'stale',units:12,amount:180000,mode:'depleted',start:'',reservedOn:'2026-10-15'};
  if(patch==='notice')s.records.set('opsNotices/billing_stale',{id:'billing_stale',studentId:'p',status:'submitted'});
  if(patch==='changed')s.records.get('opsAccounts/p').updatedAt='changed';
  const before=structuredClone([...s.records]);
  await assert.rejects(api.reconcileInvoiceContracts({studentId:'p',fingerprint:preview.fingerprint},'owner'),/변경/);
  if(patch!=='changed')assert.equal((await api.invoiceContractReports())[0].findings.some(f=>f.fix),false,patch);
  assert.deepEqual([...s.records],before);
 }
});
test('unpaid mismatched contracts are blocked in linking, settlement and renewal while historical receipts keep their terms',async()=>{
 const s=setup();await staleUnusedClaim(s);const i=s.records.get('opsInvoices/stale'),a=s.records.get('opsAccounts/p'),before=structuredClone([...s.records]);
 await assert.rejects(s.service.linkInvoiceLesson({invoiceId:'stale',lessonDate:'2026-11-09',expectedUpdatedAt:''},'owner'),/8회권/);
 await assert.rejects(s.service.payment({invoiceId:'stale',amount:180000,method:'현금',requestId:'bad',expectedInvoiceUpdatedAt:'',lessonDate:'2026-11-09'},'owner'),/8회권/);
 assert.deepEqual([...s.records],before);
 const {invoiceContractProblem}=s.load('invoice-contract');
 assert.equal(invoiceContractProblem(a,{...i,paid:180000,status:'paid'},'2026-09-01'),'');
 const api=s.load('invoice-contract-service'),preview=(await api.invoiceContractReports())[0];await api.reconcileInvoiceContracts({studentId:'p',fingerprint:preview.fingerprint},'owner');
 assert.equal(invoiceContractProblem(a,s.records.get('opsInvoices/stale'),'2026-11-09'),'');
});
test('current price edits cannot silently rewrite a used invoice even if the stored enrollment already changed',async()=>{
 const s=setup();await s.seed('p',3);await s.service.createInvoice('p','owner');
 const a=s.records.get('opsAccounts/p'),id=a.openInvoiceId;Object.assign(a,{planAmount:180000});
 Object.assign(s.records.get('opsInvoices/'+id),{allocationState:'allocated',allocatedUnits:8,lessonDate:'2026-10-01'});
 const before=structuredClone([...s.records]);
 await assert.rejects(s.service.configure({studentId:'p',planUnits:8,planAmount:180000,syncOpenInvoice:true,phone:'01000001234',phones:['1234']},'owner'),/이미 사용/);
 await assert.rejects(s.service.editInvoice({invoiceId:id,units:8,amount:180000,kind:'current',cycleStart:'2026-10-01',expectedUpdatedAt:''},'owner'),/이미 사용/);
 await assert.rejects(s.service.invoiceAction({invoiceId:id,action:'cancelInvoice'},'owner'),/이미 사용/);
 assert.deepEqual([...s.records],before);
});
test('three prepaid four-lesson passes keep three contracts, charge once, and bill only the thirteenth lesson',()=>{
 const s=setup(),project=s.load('lesson-ledger').projectLessonLedger;
 const account={id:'p',planUnits:4,planAmount:120000,remaining:12};
 const dates=['2026-08-24','2026-08-31','2026-09-07','2026-09-14','2026-09-21','2026-09-28','2026-10-12','2026-10-19','2026-10-26','2026-11-02','2026-11-09','2026-11-16','2026-11-23'];
 const invoices=[0,4,8].map((n,j)=>({id:'paid'+j,passId:'paid'+j,studentId:'p',units:4,amount:120000,paid:120000,status:'paid',allocationState:'allocated',lessonDate:dates[n]}));
 const seed={version:2,from:dates[0],passes:invoices.map(i=>({id:i.id,invoiceId:i.id,start:i.lessonDate,units:4,amount:120000})),archived:[],adjustments:[]};
 const records=dates.map(day=>({id:'p_'+day,studentId:'p',day,status:'present',units:1}));
 const original=structuredClone({seed,invoices,records});
 const ten=project(account,seed,records.slice(0,10),invoices,dates[9]);assert.equal(ten.currentRemaining,2);assert.equal(ten.passes.length,3);
 const twelve=project(account,seed,records.slice(0,12),invoices,dates[11]);assert.equal(twelve.currentRemaining,0);assert.equal(twelve.passes.length,3);
 const thirteen=project(account,seed,records,invoices,dates[12]);assert.equal(thirteen.currentRemaining,3);assert.equal(thirteen.passes.length,4);assert.equal(thirteen.passes[3].invoiceId,'');assert.deepEqual(thirteen.issues,[]);
 assert.deepEqual({seed,invoices,records},original);
});

test('owner-confirmed cumulative prepayment migrates to separate passes without rewriting source cells or receipt facts',async()=>{
 const s=setup();await s.seed('p',7);Object.assign(s.records.get('opsAccounts/p'),{planUnits:4,planAmount:120000});
 const dates=['2026-08-24','2026-08-31','2026-09-07','2026-09-14','2026-09-21','2026-09-28','2026-10-12','2026-10-19','2026-10-26','2026-11-02'];
 for(const [j,n] of [0,4,8].entries()){
  s.records.set('opsInvoices/series'+j,{id:'series'+j,studentId:'p',passId:'series'+j,units:4,amount:120000,paid:120000,status:'paid',allocationState:'allocated',lessonDate:dates[n]});
  s.records.set('opsPayments/r'+j,{id:'r'+j,studentId:'p',invoiceId:'series'+j,amount:120000,method:'카드',paymentDate:'2026-08-24'});
 }
 const history=dates.slice(0,5).map(day=>({id:'sheet_p_'+day,studentId:'p',day,status:'present',units:1}));
 const sheet={source:'test',history,cells:dates.slice(0,9).map((day,n)=>({day,value:String(n+1),color:'',cell:'A'+n,sheet:'test'})),note:'12회 선납',updatedAt:'v1'};
 s.records.set('opsLedgerSources/p',sheet);
 for(const day of dates.slice(5))s.records.set('opsAttendance/p_'+day,{id:'p_'+day,studentId:'p',day,status:'present',units:1});
 const service=s.load('ledger-migration-service'),before=structuredClone([...s.records].filter(([k])=>k.startsWith('opsPayments/')||k.startsWith('opsLedgerSources/'))),facts=structuredClone([...s.records].filter(([k])=>k.startsWith('opsAttendance/')).map(([,r])=>({day:r.day,status:r.status,units:r.units})));
 const r=(await service.ledgerMigrationReports())[0];assert.equal(r.ready,false);assert.deepEqual(r.prepaidSeries,{start:'2026-08-24',units:4,count:3,afterRemaining:2});
 await assert.rejects(service.migrateLessonLedger({studentId:'p',fingerprint:r.fingerprint},'owner'),/장부/);
 await service.migrateLessonLedger({studentId:'p',fingerprint:r.fingerprint,confirmPrepaidSeries:true},'owner');
 assert.equal(s.records.get('opsAccounts/p').remaining,2);assert.equal(s.records.get('opsAccounts/p').planUnits,4);
 assert.deepEqual([...s.records].filter(([k])=>k.startsWith('opsPayments/')||k.startsWith('opsLedgerSources/')),before);
 assert.deepEqual([...s.records].filter(([k])=>k.startsWith('opsAttendance/')).map(([,r])=>({day:r.day,status:r.status,units:r.units})),facts);
 const ledger=s.records.get('opsCourseLedgers/p');assert.equal(ledger.projection.labels.p_2026_10_12,undefined);assert.equal(ledger.projection.labels['p_2026-10-12'],'3');
 const unchanged=structuredClone([...s.records]);await service.migrateLessonLedger({studentId:'p',fingerprint:r.fingerprint},'owner');assert.deepEqual([...s.records],unchanged);
});
test('legacy unused claims prevent duplicate billing even when the account pointer is missing',async()=>{
 const s=setup();await staleUnusedClaim(s);Object.assign(s.records.get('opsAccounts/p'),{openInvoiceId:null});
 const before=structuredClone([...s.records]);
 await assert.rejects(s.service.createInvoice('p','owner'),/이미 다음/);
 await assert.rejects(s.service.createCurrentCycleInvoice({studentId:'p',cycleStart:'2026-11-06',expectedUpdatedAt:s.records.get('opsAccounts/p').updatedAt},'owner'),/미사용 청구/);
 assert.deepEqual([...s.records],before);
 await s.service.checkIn('p','1234','device');
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsInvoices/')).length,1);
 assert.equal(s.records.get('opsAccounts/p').remaining,0);
 assert.equal([...s.records.values()].filter(v=>v.studentId==='p'&&v.source==='kiosk').length,1);
});
test('confirmed deferred illness preserves native absence and receipts while the same lesson ordinal resumes',async()=>{
 const s=setup();await s.seed('p',3);Object.assign(s.records.get('opsAccounts/p'),{planUnits:4,planAmount:180000});
 const first={id:'old',passId:'old',studentId:'p',units:4,amount:180000,paid:180000,status:'paid',allocationState:'allocated',lessonDate:'2026-09-21'};
 for(const i of [first,{...first,id:'new',passId:'new',lessonDate:'2026-11-02'}]){s.records.set('opsInvoices/'+i.id,i);s.records.set('opsPayments/'+i.id,{id:i.id,studentId:'p',invoiceId:i.id,amount:180000,method:'카드',paymentDate:i.lessonDate});}
 const dates=['2026-09-21','2026-09-28','2026-10-12','2026-10-19','2026-10-26','2026-11-02'],values=['1','2','2','3','4','1'];
 for(const day of dates.slice(1))s.records.set('opsAttendance/p_'+day,{id:'p_'+day,studentId:'p',day,status:day==='2026-09-28'?'sick':'present',units:day==='2026-09-28'?0:1});
 const source={source:'test',cells:dates.map((day,n)=>({day,value:values[n],color:'',cell:'A'+n,sheet:'test'})),history:[{id:'sheet-first',studentId:'p',day:dates[0],status:'present',units:1}],note:'original',updatedAt:'v1'};
 s.records.set('opsLedgerSources/p',source);
 const evidence=s.load('course-ledger-service'),api=s.load('ledger-migration-service'),fix=s.load('ledger-correction');
 const original=structuredClone([...s.records].filter(([k])=>k.startsWith('opsAttendance/')||k.startsWith('opsPayments/')));
 let e=await evidence.readCourseLedgerEvidence('p');
 const request={studentId:'p',requestId:'defer',fingerprint:evidence.ledgerFingerprint(e),kind:'deferred-lessons',days:['2026-09-28'],reason:'원장 확인: 병결 후 같은 회차 진행'};
 await fix.correctLedgerLink(request,'owner');await fix.correctLedgerLink(request,'owner');
 assert.deepEqual([...s.records].filter(([k])=>k.startsWith('opsAttendance/')||k.startsWith('opsPayments/')),original);
 const preview=(await api.ledgerMigrationReports())[0];assert.equal(preview.ready,true);assert.equal(preview.afterRemaining,3);
 await api.migrateLessonLedger({studentId:'p',fingerprint:preview.fingerprint},'owner');
 const l=s.records.get('opsCourseLedgers/p');assert.equal(l.projection.labels['p_2026-10-12'],'2');assert.equal(l.projection.labels['p_2026-10-26'],'4');assert.equal(l.projection.labels['p_2026-11-02'],'1');assert.equal(s.records.get('opsAttendance/p_2026-09-28').status,'sick');
 assert.deepEqual(s.records.get('opsLedgerSources/p').cells,source.cells);
 assert.deepEqual([...s.records].filter(([k])=>k.startsWith('opsPayments/')),original.filter(([k])=>k.startsWith('opsPayments/')));
 await s.service.recordAttendance({studentId:'p',day:'2026-09-28',status:'paused',units:0,note:'일시 정지로 직접 확인'},'owner');assert.deepEqual(s.records.get('opsCourseLedgers/p').seed.deferredDays,[]);
});
test('repeated deferred absences retain the next second lesson, with no new invoice or fabricated attendance',()=>{
 const s=setup(),project=s.load('lesson-ledger').projectLessonLedger;
 const account={id:'p',planUnits:4,planAmount:120000},days=['2026-10-03','2026-10-10','2026-10-14','2026-10-17'];
 const invoice={id:'pass',passId:'pass',studentId:'p',units:4,amount:120000,paid:120000,status:'paid',lessonDate:'2026-09-19'};
 const seed={version:2,from:'2026-09-19',passes:[{id:'pass',invoiceId:'pass',start:'2026-09-19',units:4,amount:120000}],deferredDays:days,archived:[],adjustments:[]};
 const records=[{id:'first',studentId:'p',day:'2026-09-19',status:'present',units:1},...days.map(day=>({id:day,studentId:'p',day,status:'absent',units:0}))];
 const before=structuredClone(records);const p=project(account,seed,records,[invoice],'2026-11-06');assert.equal(p.currentRemaining,3);assert.equal(p.passes.length,1);assert.deepEqual(p.issues,[]);assert.deepEqual(records,before);
 const next=project(account,seed,[...records,{id:'return',studentId:'p',day:'2026-11-07',status:'present',units:1}],[invoice],'2026-11-07');assert.equal(next.labels['p_2026-11-07'],'2');assert.equal(next.currentRemaining,2);
});
test('confirming an already allocated unpaid pass clears only its review and never fabricates a receipt',async()=>{
 const s=setup();await s.seed('p',3);
 const invoice={id:'unpaid',studentId:'p',passId:'unpaid',units:8,amount:160000,paid:0,status:'open',allocationState:'allocated',allocatedUnits:8,linkReview:true,lessonDate:'2026-10-13',updatedAt:'v1'};
 s.records.set('opsInvoices/unpaid',invoice);s.records.set('opsAttendance/p_2026-10-13',{id:'p_2026-10-13',studentId:'p',passId:'unpaid',day:'2026-10-13',status:'present',units:1});
 const a=structuredClone(s.records.get('opsAccounts/p')),r=structuredClone(s.records.get('opsAttendance/p_2026-10-13'));
 await s.service.linkInvoiceLesson({invoiceId:'unpaid',lessonDate:'2026-10-13',expectedUpdatedAt:'v1'},'owner');
 const saved=s.records.get('opsInvoices/unpaid');assert.equal(saved.linkReview,false);assert.equal(saved.status,'open');assert.equal(saved.paid,0);assert.equal(saved.allocatedUnits,8);
 assert.deepEqual(s.records.get('opsAccounts/p'),a);assert.deepEqual(s.records.get('opsAttendance/p_2026-10-13'),r);assert.equal([...s.records.keys()].some(k=>k.startsWith('opsPayments/')),false);
});
test('an owner-confirmed native pause supersedes a stale imported first lesson without altering the sheet source',()=>{
 const s=setup(),prepare=s.load('lesson-ledger-migration').prepareLessonLedger;
 const days=['2026-10-05','2026-10-12','2026-10-24','2026-10-26','2026-11-02'];
 const sheet={source:'test',cells:days.map((day,n)=>({day,value:String(n%4+1),color:'',cell:'A'+n,sheet:'test'})),history:days.map(day=>({id:day,studentId:'p',day,status:'present',units:1})),note:'original',updatedAt:'v1'};
 const e={account:{id:'p',planUnits:4,planAmount:180000,remaining:5},sheet,attendance:[{id:'pause',studentId:'p',day:'2026-11-02',status:'paused',units:0,note:'원장 확인: 결석, 다음주 1회차'}],invoices:[{id:'paid',passId:'paid',studentId:'p',units:4,amount:180000,paid:180000,status:'paid',allocationState:'allocated',lessonDate:days[0]}],payments:[],references:[],legacy:[]};
 const original=structuredClone(e);const p=prepare(e,'2026-11-06','x');assert.equal(p.ready,true);assert.equal(p.afterRemaining,0);assert.equal(p.projection.passes.length,1);assert.deepEqual(e,original);
});

test('a moved prepaid first belongs to its invoice, but the following pass remains billable',()=>{
 const s=setup(),f=canonicalFixture(),{billingProjection}=s.load('upcoming-billing');
 const a={...f.account,ledgerVersion:2,remaining:0,schedule:{rules:[{start:'2026-11-01',weekdays:[5]}],moves:[]}};
 const invoice={...f.invoices[0],lessonDate:'2026-11-06',cycleStart:'2026-11-06',createdAt:'2026-11-01'};
 const seed={...f.seed,from:invoice.lessonDate,passes:[{...f.seed.passes[0],start:invoice.lessonDate}]};
 function check(today,records,i=invoice){
  const sequenceContext={positions:{},cycleStarts:[],canonical:{v2:{seed,records,invoices:[i],today}}};
  const data={day:today,accounts:[a],students:[{id:a.id}],attendance:records,invoices:i.status==='open'?[i]:[],settledInvoices:i.status==='paid'?[i]:[],sequenceContext};
  return billingProjection(data,today).upcoming.map(b=>b.lessonDate);
 }
 assert.deepEqual(check('2026-11-11',[]),[]);
 // A partial receipt still has an existing collectible invoice; its delayed
 // first lesson must not manufacture a second full-price invoice.
 assert.deepEqual(check('2026-11-11',[],{...invoice,status:'open',paid:10000}),[]);
 const first=f.row('2026-11-13');
 assert.ok(!check('2026-11-14',[first]).includes(first.day));
 const records=['2026-11-13','2026-11-20','2026-11-27','2026-12-04'].map(day=>f.row(day));
 assert.deepEqual(check('2026-12-10',records),['2026-12-11']);
});
test('a stale billing form cannot create another invoice or receipt for a prepaid first',async t=>{
 // This scenario needs consecutive open days, regardless of the wall clock.
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-22T07:00:00Z')});
 const s=await canonicalServiceFixture(),today=s.load('model').seoulDay();
 const next=new Date(Date.parse(today)+86400000).toISOString().slice(0,10),account=s.records.get('opsAccounts/v2');
 account.schedule={rules:[{start:next,weekdays:[new Date(next).getUTCDay()]}],moves:[]};
 for(const [key] of s.records)if(key.startsWith('opsAttendance/'))s.records.delete(key);
 const previous=structuredClone(s.records);
 await assert.rejects(s.service.prepareUpcomingInvoice({studentId:'v2',lessonDate:next,expectedUpdatedAt:account.updatedAt},'owner'),/이미 선납/);
 await assert.rejects(s.service.monthlyPayment({studentId:'v2',lessonDate:next,requestId:'duplicate',paymentDate:today,method:'카드',amount:180000,expectedUpdatedAt:account.updatedAt},'owner'),/이미 선납/);
 assert.deepEqual(s.records,previous);
});

test('a zero-charge pause can retain its pass ID while the next dated reservation reuses the unused invoice',async()=>{
 const s=await canonicalServiceFixture();
 const a=s.records.get('opsAccounts/v2'),future='2099-11-12';
 a.updatedAt='2026-10-06T00:00:00Z';
 const pause={...s.f.row('2026-10-06','paused',0),passId:'pending',passAllocations:[]};
 s.records.set('opsAttendance/'+pause.id,pause);
 const old=s.records.get('opsInvoices/a'),receipt=structuredClone(s.records.get('opsPayments/receipt'));
 const pending={...old,id:'pending',passId:'pending',status:'open',paid:0,units:6,amount:270000,lessonDate:'',cycleStart:'',allocatedUnits:0,allocationState:'pending'};
 s.records.set('opsInvoices/pending',pending);
 const valid=s.load('invoice-contract').requireUnusedInvoice;
 assert.throws(()=>valid(pending,[{...pause,status:'sick'}],[]),/이미 사용/);
 assert.throws(()=>valid(pending,[pause],[{invoiceId:'pending'}]),/수납/);
 assert.throws(()=>valid(pending,[{...pause,units:1}],[]),/사용/);
 await s.service.saveNextPass({studentId:a.id,expectedUpdatedAt:a.updatedAt,units:4,amount:180000,mode:'date',start:future},'owner');
 const updated=s.records.get('opsAccounts/v2'),bill=s.records.get('opsInvoices/pending');
 assert.equal(updated.nextPass.invoiceId,pending.id);assert.equal(updated.nextPass.start,future);
 assert.equal(bill.units,4);assert.equal(bill.amount,180000);assert.equal(bill.paid,0);
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsInvoices/')).length,2);
 assert.deepEqual(s.records.get('opsAttendance/'+pause.id),pause);
 assert.deepEqual(s.records.get('opsPayments/receipt'),receipt);
});

test('first-day contract amendment keeps the first check-in, invoice and receipts and recalculates remaining rights',async()=>{
 const s=await canonicalServiceFixture(),today=s.load('model').seoulDay();
 await s.service.recordAttendance({studentId:'v2',day:'2026-10-04',status:'present',units:1},'owner');
 await s.service.recordAttendance({studentId:'v2',day:today,status:'present',units:1},'owner');
 const account=()=>s.records.get('opsAccounts/v2');
 const invoice=[...s.records.values()].find(i=>i.status==='open'&&i.passId===account().currentPassId);
 const passId=invoice.passId, attendance=structuredClone(s.records.get('opsAttendance/v2_'+today));
 const existing=structuredClone(s.records.get('opsInvoices/a'));
 const oldUpdated=account().updatedAt;
 const save=(units,amount=180000,rev=account().updatedAt)=>s.service.saveNextPass({studentId:'v2',mode:'date',start:today,units,amount,expectedUpdatedAt:rev},'owner');
 await save(8);
 assert.equal(account().remaining,7);assert.equal(account().planUnits,8);assert.equal(account().currentPassId,passId);
 assert.equal(s.records.get('opsInvoices/'+invoice.id).units,8);
 assert.deepEqual(s.records.get('opsAttendance/v2_'+today),attendance);
 assert.deepEqual(s.records.get('opsInvoices/a'),existing);
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsInvoices/')).length,2);
 assert.equal(s.records.get('opsCourseLedgers/v2').projection.labels['v2_'+today],'1');
 await assert.rejects(save(8,180000,oldUpdated),/변경/);
 const bill=s.records.get('opsInvoices/'+invoice.id);Object.assign(bill,{paid:180000,status:'paid'});
 const receipt={id:'first-paid',invoiceId:invoice.id,studentId:'v2',amount:180000,paymentDate:today,method:'카드'};
 s.records.set('opsPayments/first-paid',receipt);
 await assert.rejects(save(6,210000),/수납/);
 await save(6);assert.equal(account().remaining,5);assert.deepEqual(s.records.get('opsPayments/first-paid'),receipt);
 assert.equal(s.records.get('opsInvoices/'+invoice.id).status,'paid');
});

test('a current pass can be reduced after its start while retaining lessons, receipt history and one invoice',async t=>{
 // This scenario needs consecutive open days, regardless of the wall clock.
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-22T07:00:00Z')});
 const s=await canonicalServiceFixture(),start='2026-10-05';
 for(const day of ['2026-10-04',start,'2026-10-06','2026-10-07'])
  await s.service.recordAttendance({studentId:'v2',day,status:'present',units:1},'owner');
 const account=()=>s.records.get('opsAccounts/v2');
 const invoice=[...s.records.values()].find(i=>i.status==='open'&&i.passId===account().currentPassId);
 // Match the live regression: a 12-lesson pass with three used lessons.
 invoice.units=12;invoice.allocatedUnits=12;account().planUnits=12;account().remaining=9;
 const attendance=structuredClone([...s.records].filter(([key])=>key.startsWith('opsAttendance/')));
 const receipts=structuredClone([...s.records].filter(([key])=>key.startsWith('opsPayments/')));
 const oldInvoice=structuredClone(s.records.get('opsInvoices/a'));
 const input={studentId:'v2',mode:'date',start,units:8,amount:180000,amendCurrent:true,expectedUpdatedAt:account().updatedAt};
 await s.service.saveNextPass(input,'owner');
 assert.equal(account().planUnits,8);assert.equal(account().remaining,5);assert.equal(account().currentPassStart,start);
 assert.equal(s.records.get('opsInvoices/'+invoice.id).units,8);
 assert.equal(s.records.get('opsInvoices/'+invoice.id).lessonDate,start);
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsInvoices/')).length,2);
 assert.deepEqual([...s.records].filter(([key])=>key.startsWith('opsAttendance/')),attendance);
 assert.deepEqual([...s.records].filter(([key])=>key.startsWith('opsPayments/')),receipts);
 assert.deepEqual(s.records.get('opsInvoices/a'),oldInvoice);
 assert.equal(s.records.get('opsCourseLedgers/v2').projection.labels['v2_2026-10-07'],'3');
 await assert.rejects(s.service.saveNextPass(input,'owner'),/변경/);
 let before=structuredClone(s.records);
 await assert.rejects(s.service.saveNextPass({...input,units:2,expectedUpdatedAt:account().updatedAt},'owner'),/사용|배정/);
 assert.deepEqual(s.records,before);
 await assert.rejects(s.service.saveNextPass({...input,start:'2026-10-01',expectedUpdatedAt:account().updatedAt},'owner'),/변경/);
 assert.deepEqual(s.records,before);
 // Future reserved absences also own a lesson, even before they affect today's balance.
 const future=new Date(Date.parse(s.load('model').seoulDay())+86400000).toISOString().slice(0,10);
 await s.service.recordAttendance({studentId:'v2',day:future,status:'sick',units:0},'owner');
 before=structuredClone(s.records);
 await assert.rejects(s.service.saveNextPass({...input,units:3,expectedUpdatedAt:account().updatedAt},'owner'),/예약된 회차/);
 assert.deepEqual(s.records,before);
});

test('legacy current-pass amendments retain paid invoices and subtract the plan difference only once',async()=>{
 const s=setup();await s.seed('legacy',9);
 const a=s.records.get('opsAccounts/legacy');Object.assign(a,{currentPassId:'p',currentPassStart:'2026-11-11',planUnits:12,planAmount:180000});
 const bill={id:'p',passId:'p',studentId:a.id,lessonDate:'2026-11-11',units:12,amount:180000,paid:180000,status:'paid',allocationState:'allocated',allocatedUnits:12};
 s.records.set('opsInvoices/p',bill);
 const receipt={id:'receipt',invoiceId:'p',studentId:a.id,amount:180000};s.records.set('opsPayments/receipt',receipt);
 await s.service.saveNextPass({studentId:a.id,mode:'date',start:'2026-11-11',units:8,amount:180000,expectedUpdatedAt:a.updatedAt},'owner');
 assert.equal(s.records.get('opsAccounts/legacy').remaining,5);assert.equal(s.records.get('opsInvoices/p').paid,180000);
 assert.deepEqual(s.records.get('opsPayments/receipt'),receipt);
});

test('collection exemption persists across configuration and exhaustion without changing receipts or attendance',async()=>{
 const s=setup();await s.seed('free',1);await s.seed('paid-course',1);
 const before=structuredClone(s.records.get('opsAccounts/free'));
 s.records.set('opsNotices/pending',{id:'pending',studentId:'free',kind:'billing',status:'queued'});
 s.records.set('opsNotices/sent',{id:'sent',studentId:'free',kind:'billing',status:'submitted'});
 s.records.set('opsPayments/old',{id:'old',studentId:'free',amount:160000,method:'카드'});
 const configure={studentId:'free',planUnits:8,planAmount:160000,phone:'01000001234',phones:['1234'],active:true,autoBilling:true};
 await s.service.configure({...configure,billingExempt:true,expectedUpdatedAt:before.updatedAt},'owner');
 assert.equal(s.records.get('opsAccounts/free').billingExempt,true);
 assert.equal(s.records.get('opsAccounts/free').autoBilling,false);
 assert.equal(s.records.get('opsAccounts/free').remaining,1);
 assert.equal(s.records.get('opsNotices/pending').status,'cancelled');
 assert.equal(s.records.get('opsNotices/sent').status,'submitted');
 assert.equal(s.records.get('opsPayments/old').amount,160000);
 await s.service.configure(configure,'owner'); // Old clients must not silently clear the policy.
 assert.equal(s.records.get('opsAccounts/free').billingExempt,true);
 await s.service.checkIn('free','1234','device');
 const a=s.records.get('opsAccounts/free'),day=s.load('model').seoulDay();
 assert.equal(a.remaining,0);assert.equal(a.active,true);assert.equal(a.billingExempt,true);
 assert.equal(s.records.get(`opsAttendance/free_${day}`).units,1);
 const invoice=s.records.get(`opsInvoices/${a.openInvoiceId}`);
 assert.ok(invoice);assert.equal(invoice.paid,0); // Keep pass evidence; never fabricate payment.
 assert.equal([...s.records.values()].filter(n=>n.studentId==='free'&&n.kind==='billing').length,2);
 await assert.rejects(s.service.invoiceAction({invoiceId:invoice.id,action:'requestBilling'},'owner'),/수납 불필요/);
 const {finalLessonInvoices,outstandingBillingAmount}=s.load('upcoming-billing');
 const other={...invoice,id:'other',studentId:'paid-course'};
 const data={accounts:[a,s.records.get('opsAccounts/paid-course')],students:[{id:'free'},{id:'paid-course'}],invoices:[invoice,other],attendance:[]};
 assert.deepEqual(finalLessonInvoices(data,data.invoices,day).map(i=>i.id),['other']);
 assert.equal(outstandingBillingAmount(data),other.amount);
 await s.service.configure({...configure,billingExempt:false},'owner');
 assert.equal(s.records.get('opsAccounts/free').billingExempt,false);
});

test('exempt courses suppress recorded, imported and future payment prompts while ordinary courses remain collectible',()=>{
 const s=setup(),today='2026-11-18',a={id:'free',active:true,billingExempt:true,planUnits:8,planAmount:160000,remaining:0,schedule:{rules:[{start:'2026-11-01',weekdays:[1,3]}],moves:[]}};
 const row={id:'free_'+today,studentId:'free',day:today,status:'present',units:1,unpaidCycleStart:today};
 const invoice={id:'invoice',studentId:'free',status:'open',paid:0,amount:160000,units:8,lessonDate:today,createdAt:today};
 const data={day:today,accounts:[a],students:[{id:a.id}],attendance:[row],invoices:[],sequenceContext:{positions:{free:0},cycleStarts:[],references:[]}};
 const {billingProjection}=s.load('upcoming-billing');
 assert.deepEqual(billingProjection(data,today).upcoming,[]);
 assert.ok(billingProjection({...data,accounts:[{...a,billingExempt:false}]},today).upcoming.length>0);
 const {monthlyPaymentDue,importedAttendanceAppearance}=s.load('attendance-appearance');
 const key='free_'+today,args={key,account:a,invoice,sequence:new Map([[key,'1']]),confirmedFirst:new Set(),cycleFirstDays:{free:[today]},unpaidCycles:new Set([key]),unpaidForecastFirst:new Set([key])};
 assert.equal(monthlyPaymentDue({...args,row}),false);
 assert.equal(monthlyPaymentDue(args),false);
 assert.equal(monthlyPaymentDue({...args,account:{...a,billingExempt:false},row}),true);
 const legacy={studentId:'free',day:today,value:'1',color:'#FF00FF'};
 assert.deepEqual(importedAttendanceAppearance(legacy,a,invoice),{tone:'present',label:''});
 assert.equal(monthlyPaymentDue({...args,original:legacy}),false);
});

test('canonical renewal keeps the collection exemption after starting another pass',async()=>{
 const s=await canonicalServiceFixture();
 const receipts=structuredClone([...s.records].filter(([k])=>k.startsWith('opsPayments/')));
 await s.service.configure({studentId:'v2',planUnits:4,planAmount:180000,phone:'01000001234',phones:['1234'],active:true,billingExempt:true},'owner');
 for(const day of ['2026-10-04','2026-10-05'])await s.service.recordAttendance({studentId:'v2',day,status:'present',units:1,expectedUpdatedAt:''},'owner');
 const account=s.records.get('opsAccounts/v2');
 assert.equal(account.billingExempt,true);assert.equal(account.remaining,3);assert.equal(account.currentPassStart,'2026-10-05');
 const invoices=[...s.records].filter(([k])=>k.startsWith('opsInvoices/')).map(([,v])=>v);
 const data={accounts:[account],students:[{id:'v2'}],invoices,attendance:[]};
 assert.deepEqual(s.load('upcoming-billing').finalLessonInvoices(data,invoices,'2026-10-05'),[]);
 assert.equal(s.load('upcoming-billing').outstandingBillingAmount(data),0);
 assert.deepEqual([...s.records].filter(([k])=>k.startsWith('opsPayments/')),receipts);
});

test('notice worker cancels a previously queued collection request for an exempt course',async()=>{
 const s=setup();await s.seed('free',2);
 s.records.get('opsAccounts/free').billingExempt=true;
 s.records.set('opsNotices/billing_old',{id:'billing_old',kind:'billing',studentId:'free',status:'queued'});
 s.records.set('opsInvoices/old',{id:'old',studentId:'free',status:'open',amount:160000,paid:0});
 await s.load('notices').processNotices('billing_old');
 assert.equal(s.records.get('opsNotices/billing_old').status,'cancelled');
 assert.equal(s.records.get('opsAccounts/free').remaining,2);
});

test('manual monthly attendance appears once in daily attendance, permits time correction and never deducts twice',async()=>{
 const s=setup();await s.seed('manual-piano',8);
 s.records.get('opsAccounts/manual-piano').subject='피아노';s.records.get('students/manual-piano').instruments=['피아노'];
 const day=s.load('model').seoulDay(),id='manual-piano_'+day;
 await s.service.recordAttendance({studentId:'manual-piano',day,status:'present',units:1,expectedUpdatedAt:''},'owner');
 let row=s.records.get('opsAttendance/'+id),balance=s.records.get('opsAccounts/manual-piano').remaining;
 const {dailyCheckins}=s.load('daily-checkins'),{attendanceClock}=s.load('attendance-time');
 assert.equal(dailyCheckins([row],day).length,1);assert.equal(attendanceClock(row),'');assert.equal(row.source,'manual');
 const bills=structuredClone([...s.records].filter(([k])=>k.startsWith('opsInvoices/')));
 await s.service.correctTeacherAttendanceTime({attendanceId:id,day,time:'00:00',expectedUpdatedAt:row.updatedAt},'teacher:t');
 row=s.records.get('opsAttendance/'+id);assert.equal(attendanceClock(row),'00:00');assert.equal(row.source,'manual');
 const duplicate=await s.service.checkIn('manual-piano','1234','device');assert.equal(duplicate.duplicate,true);
 assert.equal(s.records.get('opsAccounts/manual-piano').remaining,balance);assert.deepEqual([...s.records].filter(([k])=>k.startsWith('opsInvoices/')),bills);
 assert.equal([...s.records.keys()].some(k=>k.startsWith('opsNotices/')),false);
 await s.service.recordAttendance({studentId:'manual-piano',day,status:'cancelled',units:0,expectedUpdatedAt:row.updatedAt},'owner');
 assert.equal(dailyCheckins([s.records.get('opsAttendance/'+id)],day).length,0);
});

test('teacher drum check-in and time correction preserve course isolation, silent writes and duplicate protection',async()=>{
 const s=setup();await s.seed('drum',4);await s.seed('piano',8);s.records.get('opsAccounts/drum').subject='드럼';s.records.get('opsAccounts/piano').subject='피아노';
 s.records.get('opsAccounts/drum').sourceStudentId='piano';s.records.get('students/piano').instruments=['피아노','드럼'];
 const day=s.load('model').seoulDay();await s.service.teacherCheckIn({studentId:'drum',day,time:'00:00'},'teacher:drum');
 const id=`drum_${day}`,row=s.records.get('opsAttendance/'+id);assert.equal(row.source,'teacher');assert.equal(row.units,1);assert.equal(s.records.get('opsAccounts/drum').remaining,3);assert.equal(s.records.get('opsAccounts/piano').remaining,8);
 // A kiosk arrival can be corrected for drums with the same optimistic revision guard.
 delete row.arrivalAt;row.source='kiosk';await s.service.correctTeacherAttendanceTime({attendanceId:id,day,time:'00:00',expectedUpdatedAt:row.updatedAt},'teacher:drum');
 assert.equal(s.records.get('opsAttendance/'+id).arrivalAt,new Date(day+'T00:00:00+09:00').toISOString());
 assert.equal((await s.service.checkIn('drum','1234','device')).duplicate,true);assert.equal(s.records.get('opsAccounts/drum').remaining,3);assert.equal(s.records.get('opsAccounts/piano').remaining,8);assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsNotices/')).length,0);
});

async function earlyRenewalFixture(){
 const s=setup();await s.seed('p',19);
 const a=s.records.get('opsAccounts/p');Object.assign(a,{planUnits:20,planAmount:220000,currentPassId:'new',currentPassStart:'2026-11-24',openInvoiceId:'new',remaining:19,updatedAt:'v1',schedule:{rules:[{start:'2026-10-01',weekdays:[1,2,3,4,5]}],moves:[]}});
 const invoice=(id,start,paid)=>({id,studentId:'p',name:'가상 학생',units:20,amount:220000,paid,status:paid?'paid':'open',passId:id,lessonDate:start,allocationState:'allocated',allocatedUnits:20,creditUnits:0,createdAt:start,updatedAt:'v1'});
 s.records.set('opsInvoices/old',invoice('old','2026-10-28',220000));s.records.set('opsInvoices/new',invoice('new','2026-11-24',0));
 s.records.set('opsPayments/receipt',{id:'receipt',studentId:'p',invoiceId:'old',passId:'old',lessonDate:'2026-10-28',paymentDate:'2026-11-16',amount:220000,method:'카드'});
 for(const day of ['2026-10-28','2026-10-29','2026-10-30',...['02','03','04','05','06','09','10','11','12','13','16','17','18','19','20','23','24'].map(d=>'2026-11-'+d)]){
  const id='p_'+day;s.records.set('opsAttendance/'+id,{id,studentId:'p',name:'가상 학생',day,status:'present',units:1,passId:day==='2026-11-24'?'new':'old',at:day,updatedAt:'v1',source:'kiosk'});
 }
 return s;
}
const correctionInput={invoiceId:'new',lessonDate:'2026-11-25',correctBoundary:true,expectedUpdatedAt:'v1',expectedAccountUpdatedAt:'v1'};
test('early renewal correction moves only pass ownership, preserves attendance and money, and never credits another pass',async()=>{
 const s=await earlyRenewalFixture(),facts=()=>[...s.records].filter(([k])=>k.startsWith('opsAttendance/')).map(([,r])=>{const {passId,updatedAt,...fact}=r;return fact;});
 const before=facts(),money=structuredClone(s.records.get('opsPayments/receipt')),paidInvoice=structuredClone(s.records.get('opsInvoices/old'));
 await s.service.linkInvoiceLesson(correctionInput,'owner');
 assert.equal(s.records.get('opsAccounts/p').remaining,20);assert.equal(s.records.get('opsAccounts/p').currentPassStart,'2026-11-25');
 assert.equal(s.records.get('opsAttendance/p_2026-11-24').passId,'old');assert.equal(s.records.has('opsAttendance/p_2026-11-25'),false);
 assert.equal(s.records.get('opsInvoices/new').lessonDate,'2026-11-25');assert.equal(s.records.get('opsInvoices/new').cycleStart,'2026-11-25');assert.equal(s.records.get('opsInvoices/new').paid,0);assert.equal(s.records.get('opsInvoices/new').allocatedUnits,20);
 assert.deepEqual(facts(),before);assert.deepEqual(s.records.get('opsPayments/receipt'),money);assert.deepEqual(s.records.get('opsInvoices/old'),paidInvoice);
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsInvoices/')).length,2);
 await assert.rejects(s.service.linkInvoiceLesson(correctionInput,'owner'),/변경/);
 assert.equal(s.records.get('opsAccounts/p').remaining,20);
});
test('boundary correction counts a lesson already recorded on the corrected first day, without recreating it',async()=>{
 const s=await earlyRenewalFixture();s.records.set('opsAttendance/p_2026-11-25',{id:'p_2026-11-25',studentId:'p',day:'2026-11-25',status:'present',units:1,passId:'new',at:'today'});
 s.records.get('opsAccounts/p').remaining=18;
 await s.service.linkInvoiceLesson(correctionInput,'owner');assert.equal(s.records.get('opsAccounts/p').remaining,19);assert.equal(s.records.get('opsAttendance/p_2026-11-25').at,'today');
});
test('boundary correction rejects incomplete prior cycles and concurrent attendance without writes',async()=>{
 const s=await earlyRenewalFixture();s.records.delete('opsAttendance/p_2026-11-23');const before=structuredClone(s.records);
 await assert.rejects(s.service.linkInvoiceLesson(correctionInput,'owner'),/마지막 회차/);assert.deepEqual(s.records,before);
 s.records.get('opsAccounts/p').updatedAt='concurrent';const fresh=structuredClone(s.records);await assert.rejects(s.service.linkInvoiceLesson(correctionInput,'owner'),/변경/);assert.deepEqual(s.records,fresh);
});
test('legacy preview and stale write requests cannot duplicate an allocated current pass on another date',async t=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-11-25T03:00:00Z')});
 const s=await earlyRenewalFixture(),a=s.records.get('opsAccounts/p'),invoices=[s.records.get('opsInvoices/new'),s.records.get('opsInvoices/old')],attendance=[...s.records.values()].filter(r=>r.day&&r.studentId==='p');
 const data={day:'2026-11-25',accounts:[a],students:[{id:'p'}],attendance,invoices:invoices.filter(i=>i.status==='open'),settledInvoices:invoices.filter(i=>i.status==='paid'),sequenceContext:{positions:{},cycleStarts:[{studentId:'p',day:'2026-10-28'}]}};
 assert.equal(s.load('upcoming-billing').billingProjection(data,'2026-11-25').upcoming.length,0);
 const before=structuredClone(s.records);
 await assert.rejects(s.service.prepareUpcomingInvoice({studentId:'p',lessonDate:'2026-11-25',expectedUpdatedAt:'v1'},'owner'),/기존 수강권/);
 await assert.rejects(s.service.monthlyPayment({studentId:'p',lessonDate:'2026-11-25',requestId:'duplicate',expectedUpdatedAt:'v1',amount:220000,method:'카드',paymentDate:'2026-11-25',passAllocation:'activate'},'owner'),/기존 수강권/);
 assert.deepEqual(s.records,before);
});
test('identity guard permits a genuine next cycle despite an unpaid previous pass and respects pauses and makeups',()=>{
 const s=setup(),find=s.load('pass-boundary').currentPassInvoiceForDay;
 const a={id:'p',planUnits:4,remaining:1,currentPassId:'old',currentPassStart:'2026-11-01',schedule:{rules:[{start:'2026-11-01',weekdays:[1,2,3,4,5]}],moves:[]}};
 const i={id:'old',studentId:'p',passId:'old',status:'open',allocationState:'allocated'};
 assert.equal(find(a,[i],[],'2026-11-26','2026-11-25'),undefined);
 for(const status of ['paused','makeup_reserved','makeup'])assert.equal(find(a,[i],[{studentId:'p',day:'2026-11-25',status,units:0}],'2026-11-26','2026-11-25')?.id,'old');
 assert.equal(find(a,[{...i,studentId:'another'}],[],'2026-11-25','2026-11-25'),undefined);
});
test('unpaid canonical invoice owns a delayed first slot in previews and server transactions',async t=>{
 // This scenario needs consecutive open days, regardless of the wall clock.
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-22T07:00:00Z')});
 const s=await canonicalServiceFixture(),a=s.records.get('opsAccounts/v2');
 const today=s.load('model').seoulDay(),future=new Date(Date.parse(today)+86400000).toISOString().slice(0,10);
 Object.assign(a,{remaining:0,schedule:{rules:[{start:today,weekdays:[0,1,2,3,4,5,6]}],moves:[]}});
 const final=s.f.row('2026-10-04');s.records.set('opsAttendance/'+final.id,{...final,passId:'a'});
 const next={id:'next',passId:'next',studentId:'v2',units:4,amount:180000,paid:0,status:'open',lessonDate:today,allocationState:'pending',createdAt:today};s.records.set('opsInvoices/next',next);
 s.records.set('opsAttendance/v2_'+today,{id:'v2_'+today,studentId:'v2',day:today,status:'paused',units:0});
 const records=[...s.records.values()].filter(r=>r.day&&r.studentId==='v2'),invoices=[...s.records.values()].filter(r=>r.studentId==='v2'&&r.amount!==undefined&&r.status),seed=s.records.get('opsCourseLedgers/v2').seed;
 const context={positions:{},cycleStarts:[],canonical:{v2:{seed,records,invoices,today}}};
 const result=s.load('attendance-forecast').attendanceForecastSequence([a],records,[],context,[future],today);
 assert.equal(result.sequence.firstSlotInvoices.get('v2_'+future),'next');
 const projection=s.load('upcoming-billing').billingProjection({day:today,accounts:[a],students:[{id:'v2'}],attendance:records,invoices:[next],settledInvoices:invoices.filter(i=>i.status==='paid'),sequenceContext:context},today);
 assert.equal(projection.upcoming.some(i=>i.lessonDate===future),false);
 await assert.rejects(s.service.prepareUpcomingInvoice({studentId:'v2',lessonDate:future,expectedUpdatedAt:a.updatedAt},'owner'),/이미 있습니다/);
});
test('corrected pass continues at lesson one and one deduction without another invoice or receipt',async()=>{
 const s=await earlyRenewalFixture();await s.service.linkInvoiceLesson(correctionInput,'owner');
 const beforeInvoices=[...s.records.keys()].filter(k=>k.startsWith('opsInvoices/'));
 await s.service.recordAttendance({studentId:'p',day:'2026-11-25',status:'present',units:1},'owner');
 assert.equal(s.records.get('opsAccounts/p').remaining,19);assert.equal(s.records.get('opsAttendance/p_2026-11-25').passId,'new');
 assert.deepEqual([...s.records.keys()].filter(k=>k.startsWith('opsInvoices/')),beforeInvoices);
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsPayments/')).length,1);
 const a=s.records.get('opsAccounts/p'),records=[...s.records.values()].filter(r=>r.studentId==='p'&&r.day),seq=s.load('attendance-sequence').attendanceSequence([a],records,[]);
 assert.equal(seq.labels.get('p_2026-11-24'),'20');assert.equal(seq.labels.get('p_2026-11-25'),'1');
});


test('nightly closing is idempotent, preserves explicit records and never queues messages',async t=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-11-30T13:00:00Z')});
 const s=setup(), day='2026-11-30';
 for(const id of ['waiting','present','absent','travel','sick','paused','cancelled','late_cancel','makeup_reserved','inactive','leave','unscheduled','moved','imported']){
  await s.seed(id,1);
  Object.assign(s.records.get(`opsAccounts/${id}`),{autoBilling:true,schedule:{rules:[{start:day,weekdays:[1]}],moves:[]}});
 }
 for(const status of ['present','absent','travel','sick','paused','cancelled','late_cancel','makeup_reserved'])
  s.records.set(`opsAttendance/${status}_${day}`,{id:`${status}_${day}`,studentId:status,day,status,units:0});
 s.records.get('opsAccounts/inactive').active=false;
 s.records.get('students/leave').lifecycle={status:'paused',until:'2026-12-01'};
 s.records.get('opsAccounts/unscheduled').schedule.rules[0].weekdays=[2];
 s.records.get('opsAccounts/moved').schedule.moves=[{from:day,to:'2026-12-01'}];
 s.records.get('opsAccounts/imported').importId='legacy';
 s.records.set('opsImports/legacy',{asOf:day});
 const before=new Map([...s.records].filter(([k])=>k.startsWith('opsAttendance/')));
 const close=s.load('nightly-attendance').closeNightlyAttendance;
 const results=await Promise.all([close(1),close(1)]);
 assert.equal(results.reduce((n,r)=>n+r.cancelled,0),1);
 assert.equal(s.records.get('opsAccounts/waiting').remaining,0);
 assert.equal(s.records.get(`opsAttendance/waiting_${day}`).status,'late_cancel');
 for(const [key,value] of before)assert.deepEqual(s.records.get(key),value);
 for(const id of ['inactive','leave','unscheduled','moved','imported'])assert.equal(s.records.has(`opsAttendance/${id}_${day}`),false);
 assert.equal([...s.records.keys()].some(k=>k.startsWith('opsNotices/')),false);
 assert.equal((await close(1)).cancelled,0);
});
test('nightly closing rechecks concurrent attendance, lifecycle and schedule and supports zero deduction',async t=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-11-30T13:00:00Z')});
 const s=setup(), day='2026-11-30';await s.seed('waiting',8);
 const account=s.records.get('opsAccounts/waiting');account.schedule={rules:[{start:day,weekdays:[1]}],moves:[]};
 const input={studentId:'waiting',day,status:'late_cancel',units:1};
 account.active=false;
 assert.equal((await s.service.recordAttendance(input,'system','scheduled-close')).attendance.length,0);
 account.active=true;
 s.records.get('students/waiting').courseLifecycles={waiting:{status:'withdrawn'}};
 assert.equal((await s.service.recordAttendance(input,'system','scheduled-close')).attendance.length,0);
 delete s.records.get('students/waiting').courseLifecycles;
 const results=await Promise.all([
  s.service.recordAttendance({...input,status:'present'},'owner'),
  s.service.recordAttendance(input,'system','scheduled-close'),
 ]);
 assert.equal(results[1].attendance.length,0);
 assert.equal(s.records.get(`opsAttendance/waiting_${day}`).status,'present');
 await s.seed('zero',8);s.records.get('opsAccounts/zero').schedule=account.schedule;
 assert.equal((await s.load('nightly-attendance').closeNightlyAttendance(0)).cancelled,1);
 assert.equal(s.records.get('opsAccounts/zero').remaining,8);
 assert.equal(s.records.get(`opsAttendance/zero_${day}`).units,0);
});
test('nightly closing does no work before cutoff and isolates a failing course',async t=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-11-30T12:59:59Z')});
 const s=setup(),close=s.load('nightly-attendance').closeNightlyAttendance;
 assert.equal((await close(1)).reason,'before-22-kst');assert.equal(s.records.size,0);
 t.mock.timers.setTime(new Date('2026-11-30T13:00:00Z').getTime());
 for(const id of ['bad','good']){await s.seed(id,8);s.records.get(`opsAccounts/${id}`).schedule={rules:[{start:'2026-11-30',weekdays:[1]}],moves:[]};}
 const original=s.service.recordAttendance;
 s.service.recordAttendance=(input,...args)=>input.studentId==='bad'?Promise.reject(Error('test conflict')):original(input,...args);
 const result=await close(1);assert.equal(result.failed,1);assert.equal(result.cancelled,1);
 const run=s.records.get(`opsAttendanceClosures/${result.runId}`);assert.equal(run.status,'partial-failure');
 s.service.recordAttendance=original;
 assert.equal((await close(1)).cancelled,1);assert.equal(s.records.get('opsAccounts/good').remaining,7);
});
test('nightly closing deducts exactly one canonical piano lesson and preserves receipts',async t=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-10-04T13:00:00Z')});
 const s=await canonicalServiceFixture();
 const account=s.records.get('opsAccounts/v2');account.subject='피아노';account.sourceStudentId='v2';account.schedule={rules:[{start:'2026-10-01',weekdays:[0]}],moves:[]};
 const receipts=structuredClone([...s.records].filter(([k])=>k.startsWith('opsPayments/')));
 const close=s.load('nightly-attendance').closeNightlyAttendance;
 assert.equal((await close(1)).cancelled,1);
 assert.equal(s.records.get('opsAccounts/v2').remaining,0);
 assert.equal(s.records.get('opsAttendance/v2_2026-10-04').units,1);
 assert.equal((await close(1)).cancelled,0);
 assert.equal(s.records.get('opsAccounts/v2').remaining,0);
 assert.deepEqual([...s.records].filter(([k])=>k.startsWith('opsPayments/')),receipts);
 assert.equal([...s.records.keys()].some(k=>k.startsWith('opsNotices/')),false);
});

test('December forecasts preserve a November pause instead of inventing an attended lesson across months',()=>{
 const s=setup(),forecast=s.load('attendance-forecast').attendanceForecastSequence;
 const account={id:'weekly',active:true,ledgerVersion:2,planUnits:4,planAmount:180000,remaining:2,schedule:{rules:[{start:'2026-11-16',weekdays:[1]}],moves:[]}};
 const invoice={id:'pass',passId:'pass',studentId:'weekly',lessonDate:'2026-11-16',cycleStart:'2026-11-16',units:4,amount:180000,paid:180000,status:'paid',allocationState:'allocated'};
 const seed={version:2,from:'2026-11-16',passes:[{id:'pass',invoiceId:'pass',start:'2026-11-16',units:4,amount:180000}],archived:[],adjustments:[],createdAt:'',sourceFingerprint:''};
 const row=(day,status='present')=>({id:`weekly_${day}`,studentId:'weekly',day,status,units:status==='present'?1:0});
 const records=[row('2026-11-16'),row('2026-11-23'),row('2026-11-30','paused')];
 const context={positions:{weekly:2},cycleStarts:[],canonical:{weekly:{seed,records,invoices:[invoice],today:'2026-11-30'}}};
 const before=structuredClone({account,context});
 const dates=['2026-12-07','2026-12-14','2026-12-21','2026-12-28'];
 const december=forecast([account],[],[],context,dates,'2026-11-30');
 assert.equal(december.forecast.get('weekly_2026-12-07'),'3');
 assert.equal(december.forecast.get('weekly_2026-12-14'),'4');
 assert.equal(december.forecast.get('weekly_2026-12-21'),'1');
 assert.deepEqual({account,context},before);
 // All known native statuses must stay authoritative outside the viewed month.
 for(const status of ['paused','cancelled','makeup_reserved','makeup','travel','sick','absent','late_cancel','present']){
  const known={...context,canonical:{weekly:{...context.canonical.weekly,records:[...records.slice(0,2),row('2026-11-30',status)]}}};
  const next=forecast([account],[],[],known,dates,'2026-11-30');
  const same=forecast([account],known.canonical.weekly.records,[],known,dates,'2026-11-30');
  assert.equal(next.forecast.get('weekly_2026-12-07'),same.forecast.get('weekly_2026-12-07'),status);
 }
 // Imported history and approved deferrals also occupy the original lesson day.
 for(const pauseSeed of [{...seed,history:records},{...seed,history:records.slice(0,2),deferredDays:['2026-11-30']}]){
  const imported={...context,canonical:{weekly:{...context.canonical.weekly,seed:pauseSeed,records:[]}}};
  assert.equal(forecast([account],[],[],imported,dates,'2026-11-30').forecast.get('weekly_2026-12-07'),'3');
 }
});


async function firstAdvanceFixture({activated=false}={}){
 const s=setup();await s.seed('advance',activated?6:0);
 const a=s.records.get('opsAccounts/advance');Object.assign(a,{currentPassId:activated?'renewal':'previous',currentPassStart:activated?'2026-12-17':'2026-12-01',lastPassLessonDay:activated?'2026-12-18':'2026-12-12',openInvoiceId:'renewal'});
 for(const [id,start,paid] of [['previous','2026-12-01',160000],['renewal',activated?'2026-12-17':'',0]])s.records.set('opsInvoices/'+id,{id,studentId:a.id,name:a.name,units:8,amount:160000,paid,status:paid?'paid':'open',passId:id,lessonDate:start,allocationState:id==='previous'||activated?'allocated':'pending',allocatedUnits:id==='previous'||activated?8:0,creditUnits:0,createdAt:'2026-12-01T00:00:00Z',updatedAt:'v1'});
 for(const day of ['01','02','03','04','05','10','11','12'])s.records.set('opsAttendance/advance_2026-12-'+day,{id:'advance_2026-12-'+day,studentId:a.id,day:'2026-12-'+day,status:'present',units:1,passId:'previous',updatedAt:'v1'});
 s.records.set('opsAttendance/advance_2026-12-17',{id:'advance_2026-12-17',studentId:a.id,day:'2026-12-17',status:'absent',units:0,passId:'previous',updatedAt:'v1'});
 if(activated){s.records.set('opsAttendance/advance_2026-12-16',{id:'advance_2026-12-16',studentId:a.id,day:'2026-12-16',status:'makeup',units:1,relatedDay:'2026-12-17',passId:'previous',updatedAt:'v1'});s.records.set('opsAttendance/advance_2026-12-18',{id:'advance_2026-12-18',studentId:a.id,day:'2026-12-18',status:'present',units:1,passId:'renewal',updatedAt:'v1'});}
 return s;
}
function firstAdvancePayment(s,requestId='advance-receipt',amount=160000){const a=s.records.get('opsAccounts/advance'),i=s.records.get('opsInvoices/renewal');return {studentId:a.id,invoiceId:i.id,lessonDate:'2026-12-17',requestId,amount,method:'지역화폐',paymentDate:'2026-12-16',expectedUpdatedAt:a.updatedAt,expectedInvoiceUpdatedAt:i.updatedAt};}
test('first advance makeup activates renewal at original absence date and collects without adding credits twice',async()=>{
 const s=await firstAdvanceFixture();
 await s.service.recordAttendance({studentId:'advance',day:'2026-12-16',status:'makeup',units:1,relatedDay:'2026-12-17'},'owner');
 const a=s.records.get('opsAccounts/advance');assert.equal(a.remaining,7);assert.equal(a.currentPassStart,'2026-12-17');
 for(const day of ['16','17'])assert.equal(s.records.get('opsAttendance/advance_2026-12-'+day).passId,'renewal');
 const payment=firstAdvancePayment(s);await s.service.monthlyPayment(payment,'owner');await s.service.monthlyPayment(payment,'owner');
 assert.equal(s.records.get('opsAccounts/advance').remaining,7);assert.equal(s.records.get('opsInvoices/renewal').paid,160000);assert.equal(s.records.get('opsPayments/advance-receipt').paymentDate,'2026-12-16');
 assert.equal([...s.records.keys()].filter(k=>k.startsWith('opsPayments/')).length,1);
 await s.service.recordAttendance({studentId:'advance',day:'2026-12-18',status:'present',units:1},'owner');
 assert.equal(s.records.get('opsAccounts/advance').remaining,6);assert.equal(s.records.get('opsAttendance/advance_2026-12-18').passId,'renewal');
});
test('first advance makeup payment repairs legacy source and makeup links atomically and preserves partial payments',async()=>{
 const s=await firstAdvanceFixture({activated:true}),before=s.records.get('opsAccounts/advance').remaining;
 const options=s.load('monthly-payment').monthlyPaymentOptions({accounts:[s.records.get('opsAccounts/advance')],attendance:[...s.records].filter(([k])=>k.startsWith('opsAttendance/')).map(([,v])=>v),invoices:[...s.records].filter(([k])=>k.startsWith('opsInvoices/')).map(([,v])=>v)},'advance','2026-12-17');
 assert.deepEqual(options.match.map(i=>i.id),['renewal']);
 await s.service.monthlyPayment(firstAdvancePayment(s,'part1',60000),'owner');
 for(const day of ['16','17'])assert.equal(s.records.get('opsAttendance/advance_2026-12-'+day).passId,'renewal');
 await s.service.monthlyPayment(firstAdvancePayment(s,'part2',100000),'owner');
 assert.equal(s.records.get('opsAccounts/advance').remaining,before);assert.equal(s.records.get('opsInvoices/renewal').paid,160000);
 assert.equal([...s.records.values()].filter(r=>r.action==='sync-first-makeup-pass').length,1);
});
test('first advance makeup never overrides ordinary attendance, duplicate contracts or a different source',async()=>{
 for(const kind of ['ordinary','duplicate','different-source','stale']){
  const s=await firstAdvanceFixture({activated:true}),input=firstAdvancePayment(s);
  if(kind==='ordinary')Object.assign(s.records.get('opsAttendance/advance_2026-12-17'),{status:'present',units:1});
  if(kind==='duplicate')s.records.set('opsInvoices/duplicate',{...s.records.get('opsInvoices/renewal'),id:'duplicate',passId:'duplicate'});
  if(kind==='different-source')s.records.get('opsAttendance/advance_2026-12-16').relatedDay='2026-12-10';
  if(kind==='stale')input.expectedUpdatedAt='stale';
  const before=structuredClone(s.records);await assert.rejects(s.service.monthlyPayment(input,'owner'));assert.deepEqual(s.records,before);
 }
});
test('first advance makeup check-in completes a reservation and preserves its original first date',async()=>{
 const s=await firstAdvanceFixture(),today=s.load('model').seoulDay();
 // Keep the kiosk test date-independent: original lesson is tomorrow, all previous lessons precede today.
 const tomorrow=s.load('model').seoulDay(new Date(Date.now()+86400000));
 const source=s.records.get('opsAttendance/advance_2026-12-17');s.records.delete('opsAttendance/advance_2026-12-17');Object.assign(source,{id:'advance_'+tomorrow,day:tomorrow});s.records.set('opsAttendance/'+source.id,source);
 s.records.set('opsAttendance/advance_'+today,{id:'advance_'+today,studentId:'advance',day:today,status:'makeup_reserved',units:0,relatedDay:tomorrow,passId:'previous'});
 await s.service.checkIn('advance','1234','device');
 assert.equal(s.records.get('opsAccounts/advance').remaining,7);assert.equal(s.records.get('opsInvoices/renewal').lessonDate,tomorrow);assert.equal(s.records.get('opsAttendance/advance_'+today).passId,'renewal');assert.equal(s.records.get('opsAttendance/'+source.id).passId,'renewal');
 await s.service.checkIn('advance','1234','device');assert.equal(s.records.get('opsAccounts/advance').remaining,7);
});

test('canonical first advance makeup creates a payable renewal before the original first date',async t=>{
 // This scenario needs consecutive open days, regardless of the wall clock.
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-22T07:00:00Z')});
 const s=await canonicalServiceFixture();
 await s.service.recordAttendance({studentId:'v2',day:'2026-10-04',status:'present',units:1},'owner');
 const today=s.load('model').seoulDay(),tomorrow=s.load('model').seoulDay(new Date(Date.now()+86400000));
 await s.service.recordAttendance({studentId:'v2',day:tomorrow,status:'absent',units:0},'owner');
 await s.service.recordAttendance({studentId:'v2',day:today,status:'makeup',units:1,relatedDay:tomorrow},'owner');
 const source=s.records.get('opsAttendance/v2_'+tomorrow),makeup=s.records.get('opsAttendance/v2_'+today);
 const invoice=[...s.records].filter(([k])=>k.startsWith('opsInvoices/')).map(([,v])=>v).find(i=>i.lessonDate===tomorrow);
 assert.ok(invoice);assert.equal(invoice.passId,source.passId);assert.equal(makeup.passId,source.passId);assert.equal(invoice.paid,0);
 const before=s.records.get('opsAccounts/v2').remaining;
 await s.service.monthlyPayment({studentId:'v2',invoiceId:invoice.id,lessonDate:tomorrow,paymentDate:today,method:'지역화폐',amount:180000,requestId:'advance-v2',expectedUpdatedAt:s.records.get('opsAccounts/v2').updatedAt,expectedInvoiceUpdatedAt:invoice.updatedAt},'owner');
 assert.equal(s.records.get('opsInvoices/'+invoice.id).paid,180000);assert.equal(s.records.get('opsAccounts/v2').remaining,before);
 assert.equal(s.records.get('opsCourseLedgers/v2').projection.passes.find(p=>p.id===source.passId).remaining,3);
});

test('first advance makeup starts a reserved changed-size pass once at its original date',async()=>{
 const s=await firstAdvanceFixture(),a=s.records.get('opsAccounts/advance'),i=s.records.get('opsInvoices/renewal');
 a.nextPass={invoiceId:i.id,units:4,amount:100000,mode:'date',start:'2026-12-17',reservedOn:'2026-12-12',note:''};Object.assign(i,{units:4,amount:100000,reservedPass:true,lessonDate:'2026-12-17'});
 await s.service.recordAttendance({studentId:'advance',day:'2026-12-16',status:'makeup',units:1,relatedDay:'2026-12-17'},'owner');
 const result=s.records.get('opsAccounts/advance');assert.equal(result.remaining,3);assert.equal(result.planUnits,4);assert.equal(result.nextPass,null);assert.equal(result.currentPassStart,'2026-12-17');
 await s.service.monthlyPayment(firstAdvancePayment(s,'reserved-receipt',100000),'owner');assert.equal(s.records.get('opsAccounts/advance').remaining,3);
});


async function singleBookingFixture(t,id='single'){
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-22T07:00:00Z')});
 const s=setup();await s.seed(id,8);
 const a=s.records.get('opsAccounts/'+id);a.schedule={rules:[{start:'2026-12-01',weekdays:[5],times:{5:{start:'15:00',end:'16:00'}}}],moves:[],updatedAt:'schedule-v1'};
 return {...s,id,book:()=>s.service.saveSchedule({action:'saveSingleLesson',studentId:id,day:'2026-12-24',units:1,note:'Christmas replacement',expectedUpdatedAt:s.records.get('opsAccounts/'+id).schedule.updatedAt},'owner')};
}
test('single lesson booking forecasts once, appears in roster, and changes no attendance, credits or receipts',async t=>{
 const s=await singleBookingFixture(t),before=structuredClone(s.records.get('opsAccounts/'+s.id));await s.book();
 const a=s.records.get('opsAccounts/'+s.id);assert.equal(a.remaining,8);assert.deepEqual(a.schedule.rules,before.schedule.rules);
 assert.equal([...s.records.keys()].filter(k=>/^ops(Attendance|Invoices|Payments)\//.test(k)).length,0);
 const {plannedLesson,lessonUnitsOn,changeSchedule}=s.load('schedule');assert.equal(plannedLesson(a.schedule,'2026-12-24').single,true);assert.equal(lessonUnitsOn(a.schedule,'2026-12-24'),1);assert.equal(plannedLesson(a.schedule,'2026-12-31'),null);assert.equal(plannedLesson(a.schedule,'2026-12-25'),null);
 const roster=s.load('daily-roster').dailyExpectedLessons({accounts:[a],students:[{id:s.id}],attendance:[]},'2026-12-24');assert.equal(roster[0].status,'waiting');assert.equal(roster[0].lessonTime,'');
 const seq=s.load('attendance-forecast').attendanceForecastSequence([a],[],[],{positions:{[s.id]:0},cycleStarts:[]},['2026-12-24','2026-12-25','2026-12-31'],'2026-12-22');assert.equal(seq.forecast.get(s.id+'_2026-12-24'),'1');assert.equal(seq.forecast.has(s.id+'_2026-12-25'),false);
 const changed=changeSchedule(a.schedule,{start:'2026-12-22',weekdays:[1],expectedUpdatedAt:a.schedule.updatedAt},'next');assert.deepEqual(changed.singleLessons,a.schedule.singleLessons);
});
test('single lesson reservation charges once on kiosk arrival, including duplicate and manual confirmation',async t=>{
 const s=await singleBookingFixture(t);await s.book();t.mock.timers.setTime(new Date('2026-12-24T06:00:00Z').getTime());
 await s.service.checkIn(s.id,'1234','device');await s.service.checkIn(s.id,'1234','device');
 const r=s.records.get('opsAttendance/'+s.id+'_2026-12-24');assert.equal(r.units,1);assert.equal(s.records.get('opsAccounts/'+s.id).remaining,7);
 await s.service.recordAttendance({studentId:s.id,day:r.day,status:'present',units:1,expectedUpdatedAt:r.updatedAt},'owner');assert.equal(s.records.get('opsAccounts/'+s.id).remaining,7);
});
test('single lesson manual attendance charges only after attendance and cancels back to the original balance',async t=>{
 const s=await singleBookingFixture(t);await s.book();t.mock.timers.setTime(new Date('2026-12-24T06:00:00Z').getTime());
 await s.service.recordAttendance({studentId:s.id,day:'2026-12-24',status:'present',units:1},'owner');assert.equal(s.records.get('opsAccounts/'+s.id).remaining,7);
 const r=s.records.get('opsAttendance/'+s.id+'_2026-12-24');await s.service.recordAttendance({studentId:s.id,day:r.day,status:'cancelled',units:0,expectedUpdatedAt:r.updatedAt},'owner');assert.equal(s.records.get('opsAccounts/'+s.id).remaining,8);
});
test('single lesson no-show is excluded from nightly deduction and a stale scheduled-close call',async t=>{
 const s=await singleBookingFixture(t);await s.book();t.mock.timers.setTime(new Date('2026-12-24T13:05:00Z').getTime());
 const result=await s.load('nightly-attendance').closeNightlyAttendance(1);assert.equal(result.checked,0);assert.equal(result.cancelled,0);
 const stale=await s.service.recordAttendance({studentId:s.id,day:'2026-12-24',status:'late_cancel',units:1},'system','scheduled-close');assert.equal(stale.attendance.length,0);assert.equal(s.records.get('opsAccounts/'+s.id).remaining,8);assert.equal(s.records.has('opsAttendance/'+s.id+'_2026-12-24'),false);
 for(const status of ['absent','late_cancel'])await assert.rejects(s.service.recordAttendance({studentId:s.id,day:'2026-12-24',status,units:status==='absent'?0:1},'owner'),/단발/);
});
test('single lesson duplicate, conflicting, closed, stale and inactive bookings reject atomically',async t=>{
 const s=await singleBookingFixture(t);await s.book();
 const base={action:'saveSingleLesson',studentId:s.id,day:'2026-12-24',units:1,expectedUpdatedAt:s.records.get('opsAccounts/'+s.id).schedule.updatedAt};
 for(const patch of [{},{day:'2026-12-25'},{day:'2026-12-21'},{day:'2027-01-08'},{day:'2026-12-26',expectedUpdatedAt:'stale'},{day:'2026-12-26',units:0},{day:'2026-12-26',units:1.5}]){const before=structuredClone(s.records);await assert.rejects(s.service.saveSchedule({...base,...patch},'owner'));assert.deepEqual(s.records,before);}
 s.records.set('opsAttendance/'+s.id+'_2026-12-26',{studentId:s.id,day:'2026-12-26',status:'absent',units:0});await assert.rejects(s.service.saveSchedule({...base,day:'2026-12-26'},'owner'),/기록/);
 s.records.get('opsAccounts/'+s.id).active=false;await assert.rejects(s.service.saveSchedule({...base,day:'2026-12-27'},'owner'),/수강 중/);
});
test('single lesson cancel or move never changes balance or recurring weekdays',async t=>{
 const s=await singleBookingFixture(t);await s.book();let a=s.records.get('opsAccounts/'+s.id);const rules=structuredClone(a.schedule.rules);
 await s.service.saveSchedule({action:'moveLesson',studentId:s.id,from:'2026-12-24',to:'2026-12-26',expectedUpdatedAt:a.schedule.updatedAt},'owner');
 a=s.records.get('opsAccounts/'+s.id);assert.equal(a.schedule.singleLessons[0].day,'2026-12-26');assert.deepEqual(a.schedule.rules,rules);assert.equal(a.remaining,8);
 await s.service.saveSchedule({action:'saveSingleLesson',studentId:s.id,day:'2026-12-26',cancel:true,expectedUpdatedAt:a.schedule.updatedAt},'owner');a=s.records.get('opsAccounts/'+s.id);assert.deepEqual(a.schedule.singleLessons,[]);assert.equal(a.remaining,8);
});
test('single lesson canonical booking preserves rights until actual attendance and cannot be cancelled after attending',async t=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-22T07:00:00Z')});const s=await canonicalServiceFixture();
 const before=structuredClone(s.records.get('opsPayments/receipt'));
 await s.service.saveSchedule({action:'saveSingleLesson',studentId:'v2',day:'2026-12-24',units:1,expectedUpdatedAt:''},'owner');
 assert.equal(s.records.get('opsAccounts/v2').remaining,1);assert.deepEqual(s.records.get('opsPayments/receipt'),before);
 t.mock.timers.setTime(new Date('2026-12-24T06:00:00Z').getTime());await s.service.recordAttendance({studentId:'v2',day:'2026-12-24',status:'present',units:1},'owner');assert.equal(s.records.get('opsAccounts/v2').remaining,0);
 const a=s.records.get('opsAccounts/v2');await assert.rejects(s.service.saveSchedule({action:'saveSingleLesson',studentId:'v2',day:'2026-12-24',cancel:true,expectedUpdatedAt:a.schedule.updatedAt},'owner'),/출결/);assert.equal(a.remaining,0);
});
test('single lesson respects custom closures even without a recurring schedule',async t=>{
 const s=await singleBookingFixture(t);delete s.records.get('opsAccounts/'+s.id).schedule;
 s.records.set('opsAcademyCalendar/days',{overrides:{'2026-12-24':true},updatedAt:'calendar-v1'});
 const before=structuredClone(s.records);
 await assert.rejects(s.service.saveSchedule({action:'saveSingleLesson',studentId:s.id,day:'2026-12-24',units:1,expectedUpdatedAt:''},'owner'),/휴원일/);
 assert.deepEqual(s.records,before);
});

async function prestartFixture(t){
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-30T03:00:00Z')});
 const s=setup(),start='2026-12-31';
 const {studentId}=await s.service.registerStudent({requestId:'advance-registration',name:'테스트',phone:'010-0000-1001',
  group:'어린이 피아노(1관)',planUnits:4,remaining:4,planAmount:120000,firstLessonDate:start},'owner');
 const account=()=>s.records.get('opsAccounts/'+studentId);
 const invoiceId=account().openInvoiceId,invoice=()=>s.records.get('opsInvoices/'+invoiceId);
 const input=()=>({studentId,mode:'date',start,units:8,amount:160000,amendCurrent:true,
   expectedUpdatedAt:account().updatedAt,expectedInvoiceId:invoiceId,expectedInvoiceUpdatedAt:invoice().updatedAt||''});
 const save=(v=input())=>s.service.saveNextPass(v,'owner');
 const bills=()=>[...s.records].filter(([k])=>k.startsWith('opsInvoices/')).map(([,v])=>v);
 return {...s,start,studentId,account,invoiceId,invoice,input,save,bills};
}

test('prestart edit reuses the original contract through schedule change, first check-in and payment',async t=>{
 const s=await prestartFixture(t),initial=s.input();
 assert.equal(s.load('next-pass').currentPassInvoice(s.account(),s.bills()).id,s.invoiceId);
 const concurrent=await Promise.allSettled([s.save(initial),s.save(initial)]);
 assert.equal(concurrent.filter(r=>r.status==='fulfilled').length,1);
 await s.save();
 await s.service.saveSchedule({action:'saveSchedule',studentId:s.studentId,start:s.start,weekdays:[2,4],expectedUpdatedAt:''},'owner');
 const a=s.account(),i=s.invoice();
 assert.deepEqual([a.planUnits,a.remaining,a.planAmount,a.currentPassId,a.currentPassStart,a.openInvoiceId,a.upcomingPasses],
   [8,8,160000,s.invoiceId,s.start,s.invoiceId,[]]);
 assert.deepEqual([i.units,i.amount,i.paid,i.allocatedUnits,i.cycleStart,i.status],[8,160000,0,8,s.start,'open']);
 assert.equal(s.bills().length,1);
 const ledger=s.records.get('opsCourseLedgers/'+s.studentId);
 assert.equal(ledger.seed.passes.length,1);assert.equal(ledger.seed.passes[0].units,8);
 assert.equal(ledger.projection.passes[0].remaining,8);
 const snapshot={accounts:[a],invoices:s.bills(),students:[{id:s.studentId}],day:'2026-12-30',attendance:[],sequenceContext:{
   positions:{},cycleStarts:[{studentId:a.id,day:s.start}],canonical:{[a.id]:{seed:ledger.seed,records:[],invoices:s.bills(),today:'2026-12-30'}}}};
 assert.equal(s.load('upcoming-billing').billingProjection(snapshot,snapshot.day).upcoming.length,0);
 assert.ok(![...s.records.keys()].some(k=>/^ops(Attendance|Payments|Notices)\//.test(k)));
 t.mock.timers.setTime(new Date('2026-12-31T05:00:00Z').getTime());
 await s.service.checkIn(a.id,'1001','device');await s.service.checkIn(a.id,'1001','device');
 assert.equal(s.account().remaining,7);assert.equal(s.bills().length,1);
 assert.equal(s.records.get('opsAttendance/'+a.id+'_'+s.start).passId,s.invoiceId);
 await testPayment(s,{invoiceId:s.invoiceId,requestId:'receive-once',amount:160000,method:'카드'},'owner');
 assert.equal(s.account().remaining,7);assert.equal(s.bills().length,1);
});
test('prestart edit blocks stale clients, mismatched invoice, duplicate reservation and duplicate active invoice',async t=>{
 const s=await prestartFixture(t);
 for(const patch of [{amendCurrent:false},{expectedInvoiceId:'other'},{expectedInvoiceUpdatedAt:'stale'},{mode:'depleted',amendCurrent:false,start:''},{start:'2026-12-30',amendCurrent:false}]){
  const before=structuredClone(s.records);
  await assert.rejects(s.save({...s.input(),...patch}));assert.deepEqual(s.records,before);
 }
 s.records.set('opsInvoices/other',{...s.invoice(),id:'other',passId:'other'});
 assert.equal(s.load('next-pass').currentPassInvoice(s.account(),s.bills()),undefined);
 await assert.rejects(s.save());assert.equal(s.account().remaining,4);
});
test('prestart edit protects receipts and never grants a second credit for prepayment',async t=>{
 const s=await prestartFixture(t);
 await testPayment(s,{invoiceId:s.invoiceId,requestId:'paid',amount:120000,method:'카드'},'owner');
 const before=structuredClone(s.records);
 await assert.rejects(s.save(),/수납/);assert.deepEqual(s.records,before);
 await s.save({...s.input(),amount:120000});
 assert.equal(s.account().remaining,8);assert.equal(s.bills().length,1);
 assert.equal(s.invoice().paid,120000);assert.equal(s.invoice().status,'paid');
 assert.deepEqual(s.records.get('opsPayments/paid'),before.get('opsPayments/paid'));
});

test('daily quick attendance records the time once and checks current schedule before charging',async()=>{
 const s=setup();await s.seed('quick',8);
 const day=s.load('model').seoulDay(), account=s.records.get('opsAccounts/quick');
 const {dailyCheckinInput}=s.load('daily-roster');
 account.schedule={rules:[],moves:[],singleLessons:[{day,units:2}]};
 const input=dailyCheckinInput(account,undefined,day,day);
 assert.equal(input.units,2);
 assert.equal(dailyCheckinInput(account,undefined,day,'2000-01-01'),null);
 for(const status of ['present','makeup','absent','late_cancel','sick','travel','paused','excused_sick']){
  assert.equal(dailyCheckinInput(account,{status},day,day),null);
 }
 await assert.rejects(s.service.recordAttendance({...input,units:1},'owner'),/변경/);
 await s.service.recordAttendance(input,'owner');
 const row=s.records.get('opsAttendance/quick_'+day);
 assert.equal(row.source,'manual');assert.equal(row.status,'present');
 assert.equal(s.load('model').seoulDay(new Date(row.arrivalAt)),day);
 assert.equal(s.load('daily-checkins').dailyCheckins([row],day).length,1);
 await assert.rejects(s.service.recordAttendance(input,'owner'),/변경/);
 assert.equal(s.records.get('opsAccounts/quick').remaining,6);
 assert.equal(s.records.has('opsNotices/attendance_quick_'+day),false);
});
test('daily quick makeup retains the source date and does not charge an already charged absence',async()=>{
 const s=setup();await s.seed('quick',8);
 const day=s.load('model').seoulDay(), relatedDay='2026-09-02';
 const {dailyCheckinInput}=s.load('daily-roster');
 await s.service.recordAttendance({studentId:'quick',day:relatedDay,status:'late_cancel',units:1},'owner');
 await s.service.recordAttendance({studentId:'quick',day,status:'makeup_reserved',units:0,relatedDay,note:'보강'},'owner');
 const account=s.records.get('opsAccounts/quick'), key='opsAttendance/quick_'+day;
 const input=dailyCheckinInput(account,s.records.get(key),day,day);
 assert.equal(input.status,'makeup');
 assert.equal(dailyCheckinInput(account,{additionalOnly:true,status:'cancelled',additionalMakeups:[{status:'makeup_reserved'}]},day,day),null);
 await s.service.recordAttendance(input,'owner');
 const row=s.records.get(key);
 assert.equal(row.relatedDay,relatedDay);assert.equal(row.units,0);assert.equal(row.note,'보강');
 assert.equal(row.status,'makeup');assert.ok(row.arrivalAt);assert.equal(s.records.get('opsAccounts/quick').remaining,7);
});
