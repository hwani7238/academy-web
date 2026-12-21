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

const {attendanceForecast, forecastHistory} = load('attendance-forecast');
const {dailyExpectedLessons} = load('daily-roster');
const today = '2026-12-21';
const january = ['2027-01-01','2027-01-04','2027-01-08'];
const course = {id:'p',active:true,planUnits:8,remaining:4,schedule:{rules:[{start:'2026-12-01',weekdays:[1,5]}],moves:[]}};
const row = (day,status,units) => ({id:'p_'+day,studentId:'p',day,status,units});
const context = {positions:{},cycleStarts:[]};

test('winter closures skip the daily roster and carry Friday double lessons across New Year',()=>{
  const a = {...course,schedule:{rules:[{start:today,weekdays:[5],unitsByWeekday:{5:2}}],moves:[]}};
  const data = {students:[{id:'p'}],accounts:[a],attendance:[]};
  for (const day of ['2026-12-25','2027-01-01']) assert.deepEqual(dailyExpectedLessons(data,day),[]);
  const result = attendanceForecast([a],[],[],{...context,positions:{p:4}},['2026-12-25',...january],today);
  assert.deepEqual([...result],[['p_2027-01-08','5·6']]);
});

test('January previews include late December classes once and respect saved events without a canonical ledger',()=>{
  for (const [status,units,next] of [['paused',0,'6'],['present',2,'8'],['absent',0,'7'],['makeup_reserved',0,'6'],[null,0,'7']]) {
    const rows = [row('2026-12-18','present',4)];
    if (status) rows.push(row('2026-12-28',status,units));
    const prior = load('attendance-sequence').attendanceSequence([course],rows,[],context);
    const history = forecastHistory([course],rows,[],context,today,january[0]);
    const snapshot = {...context,positions:prior.positions,forecastHistory:history};
    const before = structuredClone(snapshot);
    const result = attendanceForecast([course],[],[],snapshot,january,today);
    assert.equal(result.get('p_2027-01-04'),next,status);
    assert.deepEqual([...result.keys()],['p_2027-01-04','p_2027-01-08']);
    assert.deepEqual(snapshot,before);
  }
});
