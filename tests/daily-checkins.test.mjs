import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

const exported = {};
const code = ts.transpileModule(fs.readFileSync('src/lib/operations/daily-checkins.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText;
const helpers={};new Function('exports',ts.transpileModule(fs.readFileSync('src/lib/operations/additional-makeups.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText)(helpers);
new Function('require','exports', code)(()=>helpers,exported);
const { dailyCheckins } = exported;

test('daily attendance includes completed manual lessons but excludes leave, reservations and cancelled check-ins', () => {
  const day = '2026-10-01';
  const row = (id, source, status, units = 1) => ({id, day, source, status, units});
  const rows = [row('travel', 'manual', 'travel', 0), row('absent', 'manual', 'absent', 0),
    row('manual-present', 'manual', 'present'), row('manual-makeup', 'manual', 'makeup'),
    row('unknown-origin', undefined, 'present'), row('kiosk', 'kiosk', 'present'),
    row('adjusted-kiosk', 'kiosk', 'makeup', 0), row('cancelled-kiosk', 'kiosk', 'cancelled', 0),
    row('sick-kiosk', 'kiosk', 'sick', 0), row('late-cancel', 'kiosk', 'late_cancel'),
    {...row('yesterday', 'kiosk', 'present'), day: '2026-09-30'}];
  const before = structuredClone(rows);
  assert.deepEqual(dailyCheckins(rows, day).map(r => r.id), ['manual-present', 'manual-makeup', 'kiosk', 'adjusted-kiosk']);
  assert.deepEqual(rows, before);
  assert.deepEqual(dailyCheckins(rows.slice(0, 5), day).map(r=>r.id), ['manual-present','manual-makeup']);
  // An explicitly corrected time preserves the same manual attendance record.
  assert.equal(dailyCheckins([{...rows[2], arrivalAt: `${day}T05:00:00Z`}], day)[0].source, 'manual');
  assert.deepEqual(dailyCheckins([row('reserved','manual','makeup_reserved',0)],day),[]);
  assert.equal(dailyCheckins([row('older-kiosk', 'kiosk', undefined)], day).length, 1);
});

test('additional bookings never count as arrival; actual extra completion counts once',()=>{
 const row={id:'a',day:'2026-12-03',status:'cancelled',source:'manual',additionalOnly:true,units:0,additionalMakeups:[{status:'makeup_reserved',units:0}]};
 assert.equal(dailyCheckins([row],row.day).length,0);
 assert.equal(dailyCheckins([{...row,status:'present',units:1}],row.day).length,1);
 assert.equal(dailyCheckins([{...row,additionalMakeups:[{status:'makeup',units:1}]}],row.day).length,1);
});
