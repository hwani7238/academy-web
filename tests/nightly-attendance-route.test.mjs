import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

test('closing route requires cron authentication, charges one lesson and reports failures', async () => {
  class HttpError extends Error { constructor(status) { super('Unauthorized'); this.status = status; } }
  let authorized = false, calls = 0, failed = 0;
  const route = {};
  const code = ts.transpileModule(fs.readFileSync('src/app/api/cron/close-attendance/route.ts','utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  new Function('require','exports',code)(id => id.endsWith('/auth') ? {
    HttpError, cron: () => { if (!authorized) throw new HttpError(401); },
  } : { closeNightlyAttendance: async units => { calls++; assert.equal(units,1); return { failed, cancelled: 2 }; } }, route);
  const request = new Request('https://manage.wheemusic.com/api/cron/close-attendance');
  assert.equal((await route.GET(request)).status,401); assert.equal(calls,0);
  authorized = true;
  const response = await route.GET(request);
  assert.equal(response.status,200); assert.equal(response.headers.get('Cache-Control'),'no-store');
  assert.equal((await response.json()).ok,true);
  failed = 1;
  assert.equal((await route.GET(request)).status,500);
});
