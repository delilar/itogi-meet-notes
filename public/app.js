import { LIMIT } from './config.js';

const $ = selector => document.querySelector(selector);
const local = ['127.0.0.1', 'localhost'].includes(location.hostname);
if (!local) {
  document.querySelector('.note span').textContent =
    'Текст отправляется в OpenAI через Vercel AI Gateway. Используйте обезличенные записи.';
}
const input = $('#text');
const form = $('form');
const dialog = $('dialog');
const example = "Договорились выпустить первую версию в пятницу. Аня подготовит макет, Борис проверит форму.";
const format = new Intl.NumberFormat('ru-RU');
let busy = false;
let retry = false;
let copyText = '';

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const use = document.createElementNS(svg.namespaceURI, 'use');
  use.setAttribute('href', '/icons.svg#' + name);
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('glyph');
  svg.append(use);
  return svg;
}
document.querySelectorAll('[data-icon]').forEach(el => el.replaceWith(icon(el.dataset.icon)));

function el(tag, text, style) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (style) node.className = style;
  return node;
}

function setTheme(dark) {
  document.documentElement.classList.toggle('dark', dark);
  $('#theme').replaceChildren(icon(dark ? 'sun' : 'moon'));
  $('#theme').title = dark ? 'Светлая тема' : 'Тёмная тема';
}
setTheme(matchMedia('(prefers-color-scheme: dark)').matches);
$('#theme').onclick = () => setTheme(!document.documentElement.classList.contains('dark'));

function modal(title, paragraphs, action, confirm) {
  $('#modal-title').textContent = title;
  $('#modal-body').replaceChildren(...paragraphs.map(p => el('p', p)));
  $('#cancel').hidden = !confirm;
  $('#ok').textContent = action;
  $('#ok').onclick = () => {
    dialog.close();
    confirm?.();
  };
  dialog.showModal();
}
$('#close').onclick = $('#cancel').onclick = () => dialog.close();
$('#help').onclick = () => modal('Как это работает', [
  'Вставьте текст встречи или попробуйте пример. Нажмите «Подвести итоги» или Ctrl + Enter.',
  local
    ? 'Сервер на вашем компьютере отправит текст модели OpenAI через Codex. Используются лимиты вашей учётной записи.'
    : 'Сервер передаст текст модели GPT-5 через Vercel AI Gateway. Вход не требуется. У демоверсии есть лимит запросов.',
  'В резюме попадут основные решения. Под каждой задачей можно раскрыть исходную цитату. Если срок или исполнитель не названы, их не будет в списке.',
  'В приложении нет истории встреч. После обновления страницы результат исчезнет. Скопируйте его, чтобы поделиться с командой.',
], 'Понятно');

function update() {
  const length = input.value.length;
  $('#count').textContent = format.format(length) + ' / ' + format.format(LIMIT);
  $('#count').classList.toggle('over', length > LIMIT);
  $('#clear').hidden = !length;
  $('#submit').replaceChildren(icon(busy ? 'refresh-cw' : retry ? 'refresh-cw' : 'sparkles'),
    busy ? 'Подводим итоги…' : retry ? 'Повторить запрос' : 'Подвести итоги');
  input.readOnly = busy;
  form.setAttribute('aria-busy', String(busy));
  for (const button of form.querySelectorAll('button')) button.disabled = busy;
}

function showError(message = '', invalid = false) {
  $('#preview').hidden = local || invalid || !message;
  $('#errors').hidden = !message;
  $('#errors').replaceChildren(icon('circle-alert'), el('span', message));
  input.setAttribute('aria-invalid', String(invalid));
  if (invalid) input.focus();
}

function changed() {
  retry = false;
  showError();
  update();
}
input.oninput = changed;
input.onkeydown = event => {
  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
    event.preventDefault();
    form.requestSubmit();
  }
};
function replaceText(text) {
  input.value = text;
  changed();
  input.focus();
}
$('#sample').onclick = () => {
  if (input.value.trim() && input.value !== example) {
    modal('Вставить пример?', ['Текущий текст будет заменён.'], 'Заменить', () => replaceText(example));
  } else replaceText(example);
};
$('#clear').onclick = () => modal('Очистить поле?', ['Текущий текст будет удалён.'], 'Очистить', () => replaceText(''));

function taskRow(task, index) {
  const row = el('article');
  const body = el('div');
  body.append(el('h3', task.action));
  const tags = el('div', '', 'tags');
  if (task.owner) {
    const owner = el('span', '', 'owner');
    owner.append(el('b', task.owner[0].toUpperCase()), task.owner);
    tags.append(owner);
  }
  if (task.deadline) {
    const date = el('span', '', 'date');
    date.append(icon('calendar-days'), task.deadline);
    tags.append(date);
  }
  const details = el('details');
  const title = el('summary', 'Цитата');
  title.append(icon('chevron-down'));
  details.append(title, el('blockquote', task.quote));
  tags.append(details);
  body.append(tags);
  row.append(el('span', String(index + 1), 'number'), body);
  return row;
}

$('#preview').onclick = () => {
  // Recorded with the local Codex adapter. Never substitute this for a live response.
  showResult({
    summary: 'Первую версию договорились выпустить в пятницу.',
    tasks: [
      { action: 'Подготовить макет', owner: 'Аня', quote: 'Аня подготовит макет' },
      { action: 'Проверить форму', owner: 'Борис', quote: 'Борис проверит форму.' }
    ]
  }, true);
};

function showResult({ summary, tasks }, preview = false) {
  $('#preview-info').hidden = !preview;
  $('#preview-info p').textContent = preview ? example : '';
  $('#edit').lastChild.textContent = preview ? 'Вернуться к тексту' : 'Изменить текст';
  $('#new').hidden = preview;
  $('#summary').textContent = summary;
  $('#total').textContent = tasks.length;
  const empty = 'На встрече не обсуждали задачи.';
  $('#tasks').replaceChildren(...(tasks.length ? tasks.map(taskRow) : [el('p', empty)]));
  const lines = tasks.map((task, index) => (index + 1) + '. ' +
    [task.owner, task.action, task.deadline].filter(Boolean).join(' — '));
  copyText = ['Резюме встречи', summary, '', 'Задачи', ...(lines.length ? lines : [empty])].join('\n');
  $('#editor').hidden = true;
  $('#result').hidden = false;
  $('#summary-title').focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

$('#copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(copyText);
    $('#copy').replaceChildren(icon('check'), el('span', 'Скопировано'));
    $('#status').textContent = 'Итоги скопированы';
    setTimeout(() => $('#copy').replaceChildren(icon('copy'), el('span', 'Копировать')), 2000);
  } catch {
    modal('Скопируйте текст вручную', [copyText], 'Закрыть');
  }
};
function edit() {
  $('#result').hidden = true;
  $('#editor').hidden = false;
  input.focus();
}
$('#edit').onclick = edit;
$('#new').onclick = () => modal('Начать новую встречу?', ['Текущий текст и результаты будут удалены.'],
  'Начать', () => {
    $('#summary').textContent = copyText = '';
    $('#tasks').replaceChildren();
    edit();
    replaceText('');
  });

form.onsubmit = async event => {
  event.preventDefault();
  if (busy) return;
  const text = input.value.trim();
  if (!text) return showError('Вставьте текст встречи или выберите пример.', true);
  if (input.value.length > LIMIT) return showError('Сократите текст до 30 000 символов.', true);
  showError();
  busy = true;
  update();
  $('#status').textContent = 'Подводим итоги встречи';
  try {
    const response = await fetch('/api/summary', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }), signal: AbortSignal.timeout(95000)
    });
    const data = await response.json();
    if (!response.ok) {
      retry = true;
      showError(data.error || 'Не удалось обработать встречу. Попробуйте ещё раз.');
    } else {
      retry = false;
      showResult(data);
    }
  } catch (error) {
    retry = true;
    showError(error.name === 'TimeoutError' ? 'Ответ задерживается. Повторите запрос.' :
      'Нет связи с сервером. Проверьте подключение и повторите запрос.');
  } finally {
    busy = false;
    $('#status').textContent = '';
    update();
  }
};
update();
