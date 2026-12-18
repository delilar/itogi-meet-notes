import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { LIMIT } from '../public/config.js';
import { validateResult } from './meeting.js';

const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain' };

async function readText(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > LIMIT * 6 + 100) throw new RangeError();
    chunks.push(chunk);
  }
  const { text } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (typeof text !== 'string' || !text.trim()) throw new TypeError();
  if (text.length > LIMIT) throw new RangeError();
  return text.trim();
}

export function makeServer(analyze, timeout = 90000) {
  let busy = false;
  return createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'");
    const send = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(typeof data === 'string' ? { error: data } : data));
    };
    const port = req.socket.localPort;
    if (!['localhost:' + port, '127.0.0.1:' + port].includes(req.headers.host)) return send(403, 'Недопустимый адрес.');
    const origin = req.headers.origin;
    if (origin && origin !== 'http://' + req.headers.host) {
      return send(403, 'Откройте приложение с разрешённого адреса.');
    }
    const path = req.url.split('?')[0];
    if (path !== '/api/summary') {
      const file = path === '/' ? 'index.html' : path.slice(1);
      const type = types[extname(file)];
      if (req.method !== 'GET' || !/^[a-z0-9-]+\.[a-z0-9]+$/i.test(file) || !type) {
        return send(404, 'Страница не найдена.');
      }
      try {
        const data = await readFile(new URL('../public/' + file, import.meta.url));
        res.writeHead(200, { 'Content-Type': type });
        return res.end(data);
      } catch {
        return send(404, 'Файл не найден.');
      }
    }
    if (req.method !== 'POST') return send(405, 'Используйте POST.');
    if (req.headers['content-type']?.split(';')[0] !== 'application/json') {
      return send(415, 'Ожидается JSON.');
    }
    let text;
    try {
      text = await readText(req);
    } catch (error) {
      return error instanceof RangeError ? send(413, 'Сократите текст до 30 000 символов.')
        : send(400, 'Введите текст встречи.');
    }
    if (busy) return send(429, 'Другая встреча ещё обрабатывается. Повторите через минуту.');
    busy = true;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    res.on('close', () => controller.abort());
    try {
      const result = await analyze(text, controller.signal);
      send(200, validateResult(result, text));
    } catch (error) {
      if (res.destroyed) return;
      if (controller.signal.aborted) send(504, 'Модель не успела ответить. Повторите запрос или сократите текст.');
      else if (error.code === 'ENOENT') send(503, 'Установите Codex CLI и выполните codex login.');
      else if (error.message === 'LIMIT') send(429, 'Лимит Codex исчерпан. Повторите запрос позже.');
      else if (error.message === 'CLI') send(503, 'Codex недоступен. Проверьте подключение и вход через codex login.');
      else send(502, 'Не удалось проверить ответ модели. Попробуйте ещё раз.');
    } finally {
      clearTimeout(timer);
      busy = false;
    }
  });
}
