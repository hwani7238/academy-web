import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const exports = {};
new Function('require','exports',ts.transpileModule(fs.readFileSync('src/lib/operations/nightly-attendance.ts','utf8'), {
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
}).outputText)(()=>({}),exports);
test('attendance closing starts exactly at 22:00 KST and never backfills after midnight',()=>{
  const day = value => exports.attendanceCloseDay(new Date(value));
  assert.equal(day('2026-11-30T12:59:59.999Z'),null);
  assert.equal(day('2026-11-30T13:00:00Z'),'2026-11-30');
  assert.equal(day('2026-11-30T14:59:59.999Z'),'2026-11-30');
  assert.equal(day('2026-11-30T15:00:00Z'),null);
  assert.equal(day('2026-12-01T13:00:00Z'),'2026-12-01');
});
