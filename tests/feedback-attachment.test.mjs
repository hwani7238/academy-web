import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const source = fs.readFileSync('src/lib/feedback/attachment.ts', 'utf8');
const moduleExports = {};
new Function('exports', ts.transpileModule(source, {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020},
}).outputText)(moduleExports);

const timeout = {code: 'storage/retry-limit-exceeded'};
const missing = {code: 'storage/object-not-found'};

function attachment(uploadResults, lookupResults) {
    const entry = {path: 'test/unique-object', state: 'new'};
    const calls = [];
    const stages = [];
    async function next(kind, results) {
        calls.push(kind);
        assert.ok(results.length, 'unexpected ' + kind);
        const result = results.shift();
        if (result?.code) throw result;
        return result;
    }
    const save = () => moduleExports.prepareAttachment(entry,
        () => next('upload', uploadResults), () => next('lookup', lookupResults),
        stage => stages.push(stage));
    return {save, calls, stages};
}

test('lost final upload acknowledgement reuses the stored file on the first save and subsequent retries', async () => {
    const file = attachment([timeout], ['url']);
    assert.equal(await file.save(), 'url');
    assert.equal(await file.save(), 'url');
    assert.deepEqual(file.calls, ['upload', 'lookup']);
});

test('interrupted upload retries the same attachment only after checking it is missing', async () => {
    const file = attachment([timeout, true], [missing, 'url']);
    assert.equal(await file.save(), 'url');
    assert.deepEqual(file.calls, ['upload', 'lookup', 'upload', 'lookup']);
});

test('when download URL lookup keeps timing out, another save resumes lookup only', async () => {
    const file = attachment([true], [timeout, timeout, 'url']);
    await assert.rejects(file.save(), error => error === timeout);
    assert.equal(file.stages.at(-1), '파일 주소 확인');
    assert.equal(await file.save(), 'url');
    assert.deepEqual(file.calls, ['upload', 'lookup', 'lookup', 'lookup']);
});

test('two failed transfers stop, preserve the draft checkpoint and allow another save', async () => {
    const file = attachment([timeout, timeout, true], [missing, missing, 'url']);
    await assert.rejects(file.save());
    assert.equal(file.stages.at(-1), '파일 전송');
    assert.equal(await file.save(), 'url');
    assert.deepEqual(file.calls, ['upload', 'lookup', 'upload', 'lookup', 'upload', 'lookup']);
});

test('permission errors stop immediately without an extra write', async () => {
    const denied = {code: 'storage/unauthorized'};
    const file = attachment([denied], []);
    await assert.rejects(file.save(), error => error === denied);
    assert.deepEqual(file.calls, ['upload']);
});
