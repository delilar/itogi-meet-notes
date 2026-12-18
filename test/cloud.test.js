import test from 'node:test';
import assert from 'node:assert/strict';
import { makeHandler } from '../server/cloud.js';
import { GatewayError, summarizeViaGateway } from '../server/gateway.js';

const url = 'https://example.test/api/summary';
const text = 'Борис проверит форму до среды.';
const data = {
  summary: 'Обсудили форму.',
  tasks: [{ action: 'Проверить форму', owner: 'Борис', deadline: 'до среды', quote: text }]
};

function request(value = text, headers = {}) {
  return new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: new URL(url).origin, ...headers },
    body: JSON.stringify({ text: value })
  });
}

test('Облачная функция проверяет запрос до обращения к модели', async () => {
  let calls = 0;
  const handle = makeHandler(() => { calls++; return data; });
  assert.equal((await handle(new Request(url))).status, 405);
  assert.equal((await handle(request('  '))).status, 400);
  assert.equal((await handle(request('я'.repeat(30001)))).status, 413);
  assert.equal((await handle(request(text, { origin: 'https://other.invalid' }))).status, 403);
  assert.equal((await handle(request(text, { 'content-type': 'text/plain' }))).status, 415);
  assert.equal(calls, 0);
});

test('Запрос в AI Gateway фиксирует GPT-5, JSON-схему и передаёт текст отдельно', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async (endpoint, options) => {
    assert.equal(endpoint, 'https://ai-gateway.vercel.sh/v1/chat/completions');
    assert.equal(options.headers.Authorization, 'Bearer fixture');
    const body = JSON.parse(options.body);
    assert.equal(body.model, 'openai/gpt-5');
    assert.equal(body.response_format.json_schema.strict, true);
    assert.deepEqual(JSON.parse(body.messages[1].content), { transcript: text });
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(data) } }] });
  });
  const result = await makeHandler(summarizeViaGateway)(request(text, { 'x-vercel-oidc-token': 'fixture' }));
  assert.equal(result.status, 200);
  assert.match(result.headers.get('cache-control'), /no-store/);
  assert.deepEqual(await result.json(), data);
  assert.equal(mock.mock.callCount(), 1);
});

test('Ошибки провайдера и выдуманные цитаты не попадают в ответ', async () => {
  for (const [upstream, expected] of [[402, 503], [403, 503], [429, 429], [500, 503]]) {
    const handle = makeHandler(() => { throw new GatewayError(upstream); });
    const res = await handle(request());
    assert.equal(res.status, expected);
    assert.doesNotMatch(await res.text(), /Bearer|Gateway request failed/);
  }
  assert.equal((await makeHandler(() => data)(request('Совсем другая встреча.'))).status, 502);
});

test('Отказ в активации отличается от временного сбоя и не раскрывает ссылку владельца', async t => {
  const responses = [
    Response.json({ error: {
      type: 'customer_verification_required',
      message: 'Private link https://example.test/owner'
    } }, { status: 403 }),
    new Response('Forbidden', { status: 403 })
  ];
  t.mock.method(globalThis, 'fetch', async () => responses.shift());
  const handle = makeHandler(summarizeViaGateway);
  const post = () => handle(request(text, { 'x-vercel-oidc-token': 'fixture' }));
  const result = await post();
  assert.equal(result.status, 503);
  const { error } = await result.json();
  assert.match(error, /владельцу сайта/);
  assert.doesNotMatch(error, /https|Private|Повторите/);
  const other = await post();
  assert.equal(other.status, 503);
  assert.doesNotMatch((await other.json()).error, /активировать/);
});

test('Шестой запрос за минуту отклоняется, другой посетитель может продолжить', async () => {
  const handle = makeHandler(() => data);
  for (let i = 0; i < 5; i++) assert.equal((await handle(request())).status, 200);
  const limited = await handle(request());
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('retry-after'), '60');
  assert.equal((await handle(request(text, { 'x-real-ip': '192.0.2.3' }))).status, 200);
});
