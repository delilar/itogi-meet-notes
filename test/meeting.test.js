import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { once } from 'node:events';
import { makeServer } from '../server/http.js';
import { validateResult } from '../server/meeting.js';

const text = 'Договорились выпустить первую версию в пятницу. Аня подготовит макет, Борис проверит форму.';
const result = {
  summary: 'Выпуск в пятницу.',
  tasks: [
    { action: 'Подготовить макет', owner: 'Аня', deadline: null, quote: 'Аня подготовит макет' },
    { action: 'Проверить форму', owner: 'Борис', deadline: null, quote: 'Борис проверит форму' }
  ]
};

test('Общая дата и чужое имя не проходят проверку по цитате задачи', () => {
  const data = structuredClone(result);
  data.tasks[0].deadline = 'в пятницу';
  data.tasks[1].owner = 'Аня';
  const parsed = validateResult(data, text);
  assert.equal(parsed.tasks[0].deadline, null);
  assert.equal(parsed.tasks[1].owner, null);
  assert.equal(parsed.tasks[0].owner, 'Аня');
});

test('Явный срок сохраняется, переводы строк не ломают сверку', () => {
  const quote = 'Борис проверит форму до среды';
  const data = { summary: 'Обсудили форму.', tasks: [{ ...result.tasks[1], quote, deadline: 'до среды' }] };
  assert.deepEqual(validateResult(data, quote.replace(' форму', '\nформу')), data);
});

test('Нет поручений — пустой массив. Нет списка или цитаты — ошибка', () => {
  const empty = { summary: 'Обсудили опрос.', tasks: [] };
  assert.deepEqual(validateResult(empty, 'Опрос'), empty);
  assert.throws(() => validateResult({ summary: 'Опрос' }, text));
  assert.throws(() => validateResult(result, 'Другая встреча'));
});

async function client(t, analyze, timeout) {
  const server = makeServer(analyze, timeout);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return (value, headers = {}, method = 'POST') => new Promise((resolve, reject) => {
    const req = request({
      hostname: '127.0.0.1', port: server.address().port, path: '/api/summary', method,
      headers: { Origin: 'http://127.0.0.1:' + server.address().port, 'Content-Type': 'application/json', ...headers }
    }, res => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, data }));
    });
    req.on('error', reject);
    req.end(method === 'POST' ? JSON.stringify({ text: value }) : undefined);
  });
}

test('Валидация до вызова модели', async t => {
  let calls = 0;
  const post = await client(t, () => { calls++; return result; });
  for (const value of ['', ' \t\n', null, 123]) assert.equal((await post(value)).status, 400);
  assert.equal((await post('я'.repeat(30001))).status, 413);
  assert.equal((await post(text, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await post(text, { Origin: 'https://other.invalid' })).status, 403);
  assert.equal((await post(text, { Host: 'other.invalid' })).status, 403);
  assert.equal(calls, 0);
});

test('Принимает JSON с локальной страницы без разрешения CORS', async t => {
  const post = await client(t, () => result);
  const res = await post(text);
  assert.equal(res.headers['access-control-allow-origin'], undefined);
  assert.equal(res.status, 200);
  assert.deepEqual(JSON.parse(res.data), result);
});

test('Ошибка не раскрывает детали и разрешает повтор', async t => {
  let calls = 0;
  const post = await client(t, () => {
    if (!calls++) throw new Error('confidential');
    return result;
  });
  const res = await post(text);
  assert.equal(res.status, 502);
  assert.doesNotMatch(res.data, /confidential/);
  assert.equal((await post(text)).status, 200);
});

test('Один активный запрос, прерывание по таймеру', async t => {
  const started = Promise.withResolvers();
  const post = await client(t, (_, signal) => new Promise((_, reject) => {
    started.resolve();
    signal.addEventListener('abort', () => reject(signal.reason));
  }), 300);
  const first = post(text);
  await started.promise;
  assert.equal((await post(text)).status, 429);
  assert.equal((await first).status, 504);
});
