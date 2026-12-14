import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const compiled = new Map();
function setup(responses, notification = {state: 'queued'}) {
    const calls = [];
    const log = {authorId: 'teacher', reportToken: 'private-token', notification};
    const data = {
        'students/student/logs/log': log,
        'students/student': {name: '테스트', phone: '010-0000-0000'},
        'users/teacher': {role: 'teacher', status: 'approved'},
    };
    function doc(path) {
        return {path, collection: name => ({doc: id => doc(path+'/'+name+'/'+id)}),
            update: async patch => Object.assign(data[path],patch)};
    }
    const get = ref => ({exists: !!data[ref.path], data: () => data[ref.path], get:key=>data[ref.path]?.[key]});
    let pending = Promise.resolve();
    const db = {doc, runTransaction: callback => {
        const run = pending.then(() => callback({
            get, getAll: async (...refs) => refs.map(get), update: (ref, patch) => Object.assign(data[ref.path],patch),
        }));
        pending = run.catch(()=>{});
        return run;
    }};
    async function fetch(url, options) {
        calls.push({url, ...options});
        const response = responses.shift();
        if (response instanceof Error) throw response;
        return Response.json(response);
    }
    function load(path) {
        if (!compiled.has(path)) compiled.set(path,ts.transpileModule(readFileSync(path,'utf8'),{
            compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
        }).outputText);
        const exports = {};
        const needs = id => {
            if (id === '@/lib/firebase-admin') return {adminAuth: {verifyIdToken: async uid=>({uid})}, adminDb:db};
            if (id === 'node:timers/promises') return {setTimeout:async()=>{}};
            return id.startsWith('@/') ? load('src/'+id.slice(2)+'.ts') : require(id);
        };
        const env = {NHN_APP_KEY:'app',NHN_SECRET_KEY:'secret',NHN_SENDER_KEY:'sender'};
        new Function('require','exports','fetch','process',compiled.get(path))(needs,exports,fetch,{env});
        return exports;
    }
    const route = load('src/app/api/send-alimtalk/route.ts');
    const post = (body={studentId:'student',logId:'log'}, uid='teacher') => route.POST(new Request('https://wheemusic.com/api/send-alimtalk',{
        method:'POST',headers:{Authorization:'Bearer '+uid},body:JSON.stringify(body),
    }));
    return {post,log,calls};
}

const timeout = () => new TypeError('fetch failed',{cause:{code:'UND_ERR_CONNECT_TIMEOUT'}});
const ok = {header:{isSuccessful:true},message:{requestId:'request',sendResults:[{recipientSeq:0,resultCode:0}]}};
const delivered = {header:{isSuccessful:true},message:{messageStatus:'COMPLETED',resultCode:'1000'}};

test('connect timeouts reuse the same key, and final delivery requires a provider receipt',async()=>{
    const {post,log,calls} = setup([timeout(),timeout(),ok,delivered]);
    await post();
    assert.equal(log.notification.state,'delivered');
    assert.equal(calls.length,4);
    assert.equal(new Set(calls.slice(0,3).map(c=>c.headers['X-NC-API-IDEMPOTENCY-KEY'])).size,1);
    assert.match(calls[3].url,/messages\/request\/0$/);
    assert.equal(JSON.parse(calls[0].body).recipientList[0].templateParameter.link,'wheemusic.com/report/student/log?t=private-token');
    await post();
    assert.equal(calls.length,4);
});

test('failed connection can be retried once even on a double tap',async()=>{
    const {post,log,calls} = setup([timeout(),timeout(),timeout(),ok,delivered]);
    await post();
    assert.equal(log.notification.state,'failed');
    const retry = {studentId:'student',logId:'log',action:'retry',attempt:log.notification.attempt};
    await Promise.all([post(retry),post(retry)]);
    assert.equal(calls.filter(c=>c.method==='POST').length,4);
    assert.equal(log.notification.state,'delivered');
});

test('unknown send outcome blocks blind resends, and pending delivery can be checked without sending',async()=>{
    const s=setup([new Error('lost response')]);
    await s.post();
    assert.equal(s.log.notification.state,'unknown');
    await s.post();
    assert.equal(s.calls.length,1);
    const p=setup([ok,timeout(),delivered]);
    await p.post();
    assert.equal(p.log.notification.state,'accepted');
    await p.post({studentId:'student',logId:'log',action:'check'});
    assert.equal(p.log.notification.state,'delivered');
    assert.equal(p.calls.filter(c=>c.method==='POST').length,1);
});

test('individual recipient errors and failed delivery never appear as success',async()=>{
    const s=setup([{header:{isSuccessful:true},message:{sendResults:[{resultCode:-1}]}}]);
    await s.post();
    assert.equal(s.log.notification.state,'failed');
    const p=setup([ok,{header:{isSuccessful:true},message:{messageStatus:'FAILED',resendStatus:'RSC01'}}]);
    await p.post();
    assert.equal(p.log.notification.state,'failed');
});

test('rejects unapproved users, disabled notifications and read feedback, supports already-open pages',async()=>{
    const s=setup([]);
    assert.equal((await s.post(undefined,'unknown')).status,403);
    s.log.viewed=true;
    assert.equal((await s.post()).status,409);
    assert.equal(s.calls.length,0);
    const off=setup([],{state:'disabled'});
    assert.equal((await off.post()).status,409);
    const legacy=setup([ok,delivered],null);
    await legacy.post({phone:'unused',templateId:'FEEDBACK_LOG_V2',templateParameter:{link:'wheemusic.com/report/student/log?t=private-token'}});
    assert.equal(legacy.log.notification.state,'delivered');
    assert.equal(JSON.parse(legacy.calls[0].body).recipientList[0].recipientNo,'01000000000');
});
