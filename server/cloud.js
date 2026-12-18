import { parseText, MAX_BYTES } from './input.js';
import { validateResult } from './meeting.js';
import { GatewayError } from './gateway.js';

function reply(status, body) {
  return Response.json(typeof body === 'string' ? { error: body } : body, {
    status,
    headers: {
      'Cache-Control': 'private, no-store',
      ...(status === 429 ? { 'Retry-After': '60' } : {})
    }
  });
}

// Best-effort per warm instance. Hosting and Gateway quotas apply separately.
export function makeHandler(analyze, timeout = 80000) {
  let active = 0;
  let resetAt = 0;
  let total = 0;
  const counts = new Map();

  return async function handle(request) {
    if (request.method !== 'POST') return reply(405, 'Используйте POST.');
    const { headers } = request;
    const origin = headers.get('origin');
    if ((origin && origin !== new URL(request.url).origin) ||
        headers.get('sec-fetch-site') === 'cross-site') {
      return reply(403, 'Откройте приложение с его основного адреса.');
    }
    if (headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
      return reply(415, 'Ожидается JSON.');
    }

    let text;
    try {
      if (Number(headers.get('content-length')) > MAX_BYTES) throw new RangeError();
      const bytes = await request.arrayBuffer();
      if (bytes.byteLength > MAX_BYTES) throw new RangeError();
      text = parseText(new TextDecoder().decode(bytes));
    } catch (error) {
      return error instanceof RangeError ? reply(413, 'Сократите текст до 30 000 символов.')
        : reply(400, 'Введите текст встречи.');
    }

    const now = Date.now();
    if (now >= resetAt) {
      counts.clear();
      total = 0;
      resetAt = now + 60000;
    }
    const ip = headers.get('x-vercel-forwarded-for') || headers.get('x-real-ip') || 'unknown';
    const used = counts.get(ip) || 0;
    if (used >= 5 || total >= 20 || active >= 4) {
      return reply(429, 'Слишком много запросов. Повторите через минуту.');
    }
    counts.set(ip, used + 1);
    total++;
    active++;
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(timeout)]);
    try {
      // The platform injects the short-lived project credential on the server.
      const result = await analyze(text, headers.get('x-vercel-oidc-token'), signal);
      return reply(200, validateResult(result, text));
    } catch (error) {
      if (signal.aborted) return reply(504, 'Модель не успела ответить. Попробуйте сократить текст.');
      if (error instanceof GatewayError) {
        if (error.verificationRequired) {
          console.warn('AI Gateway status 403: customer_verification_required');
          return reply(503, 'Для обработки новых встреч владельцу сайта нужно активировать AI Gateway в Vercel. Пока можно посмотреть сохранённый пример.');
        }
        console.warn('AI Gateway status', error.status);
        if (error.status === 429) return reply(429, 'Модель занята. Повторите через минуту.');
        if (error.status === 402) return reply(503, 'Лимит демонстрации исчерпан. Попробуйте позже.');
        return reply(503, 'Модель временно недоступна. Повторите запрос позже.');
      }
      return reply(502, 'Не удалось проверить ответ модели. Попробуйте ещё раз.');
    } finally {
      active--;
    }
  };
}
