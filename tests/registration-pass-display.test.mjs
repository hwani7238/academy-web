import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const require = createRequire(import.meta.url);
const component = {};
const source = fs.readFileSync('src/components/operations/RegistrationPassCells.tsx', 'utf8');
const {outputText} = ts.transpileModule(source, {compilerOptions:{
  module:ts.ModuleKind.CommonJS, jsx:ts.JsxEmit.ReactJSX, target:ts.ScriptTarget.ES2022,
}});
new Function('require','exports',outputText)(id =>
  id === './ScheduleSummary' ? { ScheduleSummary: () => null } : require(id), component);

const nextPass = Object.freeze({units:16, amount:200000, mode:'date', start:'2026-12-30'});
function render(changes={}) {
  const account = Object.freeze({planUnits:12, planAmount:170000, remaining:0, nextPass, ...changes});
  return renderToStaticMarkup(createElement(component.RegistrationPassCells, {
    account, name:'가상 학생', today:'2026-12-30', busy:false,
  }));
}

test('exhausted pass displays reserved count and tuition together before attendance',()=>{
  for(const mode of ['date','depleted']){
    const html = render({nextPass:{...nextPass, mode}});
    assert.match(html,/>16회<\/button>/);
    assert.match(html,/<td>200,000원<\/td>/);
    assert.match(html,/첫 출석 전/);
    assert.doesNotMatch(html,/12회|170,000원|다음 16회/);
  }
  assert.match(render({nextPass:{...nextPass,start:'2027-01-05'}}),/01\/05부터 · 첫 출석 전/);
  assert.match(render({remaining:-1}),/<td>200,000원/);
});

test('remaining lessons keep current terms and reservations stay secondary',()=>{
  const html = render({remaining:2});
  assert.match(html,/>12회<\/button>/);
  assert.match(html,/<td>170,000원<\/td>/);
  assert.match(html,/다음 16회 · 200,000원/);
  assert.doesNotMatch(html,/첫 출석 전/);
});

test('no reservation, activation and billing exemption retain their own display',()=>{
  assert.match(render({nextPass:null}),/>12회<\/button>.*<td>170,000원/);
  assert.doesNotMatch(render({planUnits:16,planAmount:200000,nextPass:null,remaining:15}),/첫 출석 전/);
  assert.match(render({billingExempt:true}),/<td>수납 불필요/);
  assert.doesNotMatch(render({billingExempt:true}),/200,000원/);
});
