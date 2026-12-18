import { summarize } from './codex.js';
import { makeServer } from './http.js';

const PORT = Number(process.env.PORT ?? 4178);
if (!Number.isInteger(PORT) || PORT < 1024 || PORT > 65535) {
  throw new Error('PORT должен быть целым числом от 1024 до 65535.');
}

makeServer(summarize).listen(PORT, '127.0.0.1', () => {
  console.log('Итоги · http://127.0.0.1:' + PORT);
});
