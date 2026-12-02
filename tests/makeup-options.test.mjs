import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import ts from 'typescript';
const require=createRequire(import.meta.url),cache={};
function load(name){
 if(cache[name])return cache[name];
 const exports=cache[name]={};
 const code=ts.transpileModule(fs.readFileSync(`src/lib/operations/${name}.ts`,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 new Function('require','exports',code)(id=>id.startsWith('./')?load(id.slice(2)):require(id),exports);return exports;
}
const {makeupSourceOptions:options}=load('makeup-options');
const row=(studentId,day,status='absent',extra={})=>({studentId,id:`${studentId}_${day}`,day,status,units:0,...extra});
const data=()=>({accounts:[{id:'piano',schedule:{rules:[{start:'2026-12-01',weekdays:[1]}],moves:[]}},{id:'drums'}],attendance:[],forecastAttendance:[],sequenceContext:{positions:{},cycleStarts:[]}});

test('all students can select saved next-month and next-year absences without a visible calendar ordinal',()=>{
 const d=data();d.forecastAttendance=[row('piano','2027-01-04'),row('drums','2027-01-05','sick'),row('piano','2027-02-01','travel')];
 const before=structuredClone(d);
 assert.deepEqual(options(d,'piano','2026-12-02',{}).map(r=>r.day),['2027-02-01','2027-01-04']);
 assert.deepEqual(options(d,'drums','2026-12-02',{}).map(r=>r.day),['2027-01-05']);
 assert.equal(options(d,'piano','2027-01-04',{}).some(r=>r.day==='2027-01-04'),false);
 assert.deepEqual(d,before);
});
test('completed or booked sources are excluded across months and courses; editing its own booking stays possible',()=>{
 const d=data();d.forecastAttendance=[row('piano','2027-01-04'),row('piano','2027-01-11'),row('drums','2027-01-04'),row('piano','2027-02-01','makeup_reserved',{relatedDay:'2027-01-11'})];
 d.makeupBookings=[{studentId:'piano',day:'2026-11-30',relatedDay:'2027-01-04'}];
 assert.deepEqual(options(d,'piano','2026-12-02',{}),[]);
 assert.equal(options(d,'drums','2026-12-02',{}).length,1);
 assert.deepEqual(options(d,'piano','2026-11-30',{}).map(r=>r.day),['2027-01-04']);
 d.attendance=[row('piano','2026-11-30','cancelled')];
 assert.deepEqual(options(d,'piano','2026-12-02',{}).map(r=>r.day),['2027-01-04']);
});
test('only recorded class absences are selectable; pauses, cancelled records, deferrals and range non-class days are excluded',()=>{
 const d=data(),range={id:'trip',start:'2027-01-04',end:'2027-01-06'};
 d.forecastAttendance=[row('piano','2027-01-04','travel',{range}),row('piano','2027-01-05','travel',{range}),row('piano','2027-01-06','sick'),row('piano','2027-01-11','paused'),row('piano','2027-01-18','cancelled'),row('piano','2027-01-25')];
 d.sequenceContext.canonical={piano:{seed:{deferredDays:['2027-01-25']},records:[]}};
 const missed={'piano_2027-01-11':'2','piano_2027-01-18':'3','piano_2027-01-25':'4'};
 assert.deepEqual(options(d,'piano','2026-12-02',missed).map(r=>r.day),['2027-01-06','2027-01-04']);
});
test('canonical records and saved charged absences retain their source and prevent a second charge in the form',()=>{
 const d=data();d.sequenceContext.canonical={piano:{seed:{history:[]},records:[row('piano','2027-01-04','absent',{units:1}),row('piano','2026-11-23','sick')]}};
 const choices=options(d,'piano','2026-12-02',{'piano_2026-11-23':'6'});
 assert.deepEqual(choices,[{day:'2027-01-04',ordinal:'',charged:true},{day:'2026-11-23',ordinal:'6',charged:false}]);
});
