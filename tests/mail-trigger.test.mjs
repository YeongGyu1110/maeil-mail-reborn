// node --test tests/ 로 돌린다 (설치할 것 없음)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker, { dispatchMailWorkflow } from '../worker/src/index.js';

const env = { GITHUB_REPO: 'owner/repo', GITHUB_REF: 'master', WORKFLOW_FILE: 'daily-mail.yml', GITHUB_TOKEN: 'token' };
const noWait = async () => {};

// fetch가 responses를 차례로 돌려주게 한다. Error를 넣으면 그 차례에 네트워크 오류를 낸다
function stubFetch(t, ...responses) {
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'warn', () => {});
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url, init });
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return new Response(next.body ?? null, { status: next.status });
  });
  return calls;
}

test('발송 시각이 되면 워크플로를 정식 발송(scheduled)으로 실행한다', async (t) => {
  const calls = stubFetch(t, { status: 204 });
  await worker.scheduled({}, env);

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.github.com/repos/owner/repo/actions/workflows/daily-mail.yml/dispatches');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer token');
  assert.ok(calls[0].init.headers['User-Agent']);
  assert.deepEqual(JSON.parse(calls[0].init.body), { ref: 'master', inputs: { mode: 'scheduled' } });
});

test('GitHub가 잠깐 응답하지 못하면 다시 부른다', async (t) => {
  const calls = stubFetch(t, { status: 502 }, new Error('connection reset'), { status: 204 });
  await dispatchMailWorkflow(env, { wait: noWait });
  assert.equal(calls.length, 3);
});

test('세 번 모두 실패하면 실패로 남긴다', async (t) => {
  const calls = stubFetch(t, { status: 503 }, { status: 503 }, { status: 503 });
  await assert.rejects(dispatchMailWorkflow(env, { wait: noWait }), /503/);
  assert.equal(calls.length, 3);
});

test('토큰이 틀리면 다시 부르지 않고 바로 실패로 남긴다', async (t) => {
  const calls = stubFetch(t, { status: 401, body: '{"message":"Bad credentials"}' });
  await assert.rejects(dispatchMailWorkflow(env, { wait: noWait }), /401.*Bad credentials/);
  assert.equal(calls.length, 1);
});
