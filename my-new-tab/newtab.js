'use strict';

const $ = (id) => document.getElementById(id);

const DEFAULTS = {
  bgSource: 'bing',
  bgMode: 'daily',
  unsplashKey: '',
  unsplashQuery: 'nature landscape',
  showSeconds: false,
  showTopSites: true,
  laikaToken: '',
  laikaProject: '',
  laikaStatus: 'open,in_progress',
  tasksSide: 'right',
};

const tasksEnabled = () => settings.tasksSide !== 'hidden';

function applyLayout() {
  document.body.classList.toggle('tasks-left', settings.tasksSide === 'left');
  if (!tasksEnabled()) resetDetailNow();
  $('tasks').classList.toggle('hidden', !tasksEnabled());
}

/* ---------- свёрнутая панель задач (запоминается в localStorage) ---------- */
const COLLAPSED_KEY = 'tasksCollapsed';

function readCollapsed() {
  try { return localStorage.getItem(COLLAPSED_KEY) === '1'; } catch (_) { return false; }
}

function setCollapsed(collapsed, animate = true) {
  const panel = $('tasks');
  if (collapsed) resetDetailNow();
  panel.classList.toggle('collapsed', collapsed);
  try {
    if (collapsed) localStorage.setItem(COLLAPSED_KEY, '1');
    else localStorage.removeItem(COLLAPSED_KEY);
  } catch (_) { /* без localStorage просто не запомним */ }
  if (animate) {
    panel.classList.remove('popping');
    panel.getBoundingClientRect();
    panel.classList.add('popping');
    $(collapsed ? 'tasks-expand' : 'tasks-collapse').focus({ preventScroll: true });
  }
}

let settings = { ...DEFAULTS };

const store = {
  get: (keys) => chrome.storage.local.get(keys),
  set: (obj) => chrome.storage.local.set(obj),
};

const todayKey = () => {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};

/* =========================================================
   Clock & date
   ========================================================= */
function tick() {
  const now = new Date();
  const opts = { hour: '2-digit', minute: '2-digit' };
  if (settings.showSeconds) opts.second = '2-digit';
  $('clock').textContent = now.toLocaleTimeString('ru-RU', opts);

  const ds = now.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' });
  $('date').textContent = ds.charAt(0).toUpperCase() + ds.slice(1);

  setTimeout(tick, 1000 - (Date.now() % 1000) + 5);
}

/* =========================================================
   Backgrounds
   ========================================================= */
function targetSize() {
  const dpr = window.devicePixelRatio || 1;
  const w = Math.min(3840, Math.round(screen.width * dpr));
  const h = Math.min(2400, Math.round(screen.height * dpr));
  return { w, h };
}

const sources = {
  // Bing «картинка дня»: ~16 последних, без ключа. Пул кэшируется на день.
  async bing() {
    const { bingPool } = await store.get('bingPool');
    if (bingPool && bingPool.day === todayKey() && bingPool.items.length) return bingPool.items;

    const items = [];
    const seen = new Set();
    for (const idx of [0, 7]) {
      try {
        const r = await fetch(`https://www.bing.com/HPImageArchive.aspx?format=js&idx=${idx}&n=8&mkt=ru-RU`);
        if (!r.ok) continue;
        const j = await r.json();
        for (const im of j.images || []) {
          if (seen.has(im.urlbase)) continue;
          seen.add(im.urlbase);
          items.push({
            url: `https://www.bing.com${im.urlbase}_UHD.jpg`,
            title: im.title || '',
            credit: im.copyright || '',
            link: im.copyrightlink || 'https://www.bing.com',
          });
        }
      } catch (_) { /* пробуем следующую страницу */ }
    }
    if (!items.length) throw new Error('Bing не ответил');
    await store.set({ bingPool: { day: todayKey(), items } });
    return items;
  },

  // Picsum: бесконечный рандом, без ключа.
  async picsum() {
    const { w, h } = targetSize();
    const seed = Math.random().toString(36).slice(2, 10);
    return [{
      url: `https://picsum.photos/seed/${seed}/${w}/${h}`,
      title: '',
      credit: 'Lorem Picsum',
      link: 'https://picsum.photos',
    }];
  },

  // Unsplash: по теме, нужен бесплатный Access Key.
  async unsplash() {
    if (!settings.unsplashKey) throw new Error('Для Unsplash нужен Access Key (⚙)');
    const q = (settings.unsplashQuery || '').trim();
    const url = 'https://api.unsplash.com/photos/random?orientation=landscape&content_filter=high'
      + (q ? `&query=${encodeURIComponent(q)}` : '');
    const r = await fetch(url, {
      headers: { Authorization: `Client-ID ${settings.unsplashKey.trim()}`, 'Accept-Version': 'v1' },
    });
    if (!r.ok) throw new Error(`Unsplash: HTTP ${r.status}`);
    const p = await r.json();
    const { w } = targetSize();
    return [{
      url: `${p.urls.raw}&w=${w}&q=85&fm=jpg&fit=max`,
      title: p.description || p.alt_description || '',
      credit: `Фото: ${p.user?.name || '—'} / Unsplash`,
      link: p.links?.html || 'https://unsplash.com',
    }];
  },
};

let frontLayer = 'bg-a';

function showImage(image) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const back = frontLayer === 'bg-a' ? 'bg-b' : 'bg-a';
      const el = $(back);
      el.style.backgroundImage = `url("${image.url.replace(/"/g, '%22')}")`;
      el.classList.add('visible');
      $(frontLayer).classList.remove('visible');
      frontLayer = back;
      setCredit(image);
      resolve();
    };
    img.onerror = () => reject(new Error('Картинка не загрузилась'));
    img.src = image.url;
  });
}

function setCredit(image) {
  const c = $('credit');
  const parts = [image.title, image.credit].filter(Boolean);
  c.textContent = parts.join(' — ');
  c.title = c.textContent;
  c.href = image.link || '#';
}

async function pickNewBackground() {
  const btn = $('next-bg');
  btn.classList.add('spin');
  try {
    const { bgState } = await store.get('bgState');
    const pool = await sources[settings.bgSource]();
    let candidates = pool.filter((i) => !bgState || i.url !== bgState.image?.url);
    if (!candidates.length) candidates = pool;
    const image = candidates[Math.floor(Math.random() * candidates.length)];
    await showImage(image);
    await store.set({ bgState: { day: todayKey(), source: settings.bgSource, image } });
  } catch (e) {
    $('credit').textContent = `⚠ ${e.message}`;
  } finally {
    btn.classList.remove('spin');
  }
}

async function initBackground() {
  const { bgState } = await store.get('bgState');
  const reusable = settings.bgMode === 'daily'
    && bgState
    && bgState.day === todayKey()
    && bgState.source === settings.bgSource;

  if (reusable) {
    try { await showImage(bgState.image); return; } catch (_) { /* картинка пропала — берём новую */ }
  }
  await pickNewBackground();
}

/* =========================================================
   Laika REST API  (https://laika.today/settings/api)
   ========================================================= */
const LAIKA_API = 'https://laika.today/api/v1';

const LAIKA_HINTS = {
  401: 'токен не распознан или отозван',
  403: 'у токена нет права «Чтение задач»',
  404: 'адрес или проект не найден',
  422: 'ошибка в параметрах',
  429: 'больше 60 запросов в минуту, подождите',
};

async function laikaGet(cfg, path, params = {}) {
  const token = (cfg.laikaToken || '').trim().replace(/^Bearer\s+/i, '');
  if (!token) throw new Error('Нет токена Лайки (⚙)');

  const url = new URL(LAIKA_API + path);
  for (const [k, v] of Object.entries(params)) {
    if (v !== '' && v !== null && v !== undefined) url.searchParams.set(k, v);
  }

  let r;
  try {
    r = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } });
  } catch (_) {
    throw new Error('Нет связи с Лайкой');
  }

  let body = null;
  try { body = await r.json(); } catch (_) { /* не JSON */ }

  if (!r.ok) {
    const hint = LAIKA_HINTS[r.status] || 'ошибка сервера';
    const msg = body?.message ? ` — «${String(body.message).slice(0, 200)}»` : '';
    throw new Error(`Лайка: HTTP ${r.status}, ${hint}${msg}`);
  }
  return body;
}

const listOf = (body) => (Array.isArray(body) ? body : Array.isArray(body?.data) ? body.data : []);

// id / slug проекта → название. Если не вышло — просто без названий.
async function loadProjects(cfg) {
  const map = new Map();
  try {
    for (const p of listOf(await laikaGet(cfg, '/projects'))) {
      const name = p.name ?? p.title ?? p.slug;
      if (!name) continue;
      if (p.id != null) map.set(String(p.id), String(name));
      if (p.slug) map.set(String(p.slug), String(name));
    }
  } catch (_) { /* не критично */ }
  return map;
}

function normalizeTask(it, projects) {
  const status = String(it.status ?? '').toLowerCase();
  const due = it.due_date ?? it.planned_for ?? null;
  let project = it.project?.name ?? it.project?.title ?? it.project_name ?? null;
  if (!project && it.project_id != null) project = projects.get(String(it.project_id)) ?? null;
  const priority = Number(it.priority);
  return {
    id: it.id,
    title: String(it.title ?? ''),
    done: status === 'done' || status === 'archived',
    inProgress: status === 'in_progress',
    priority: priority >= 1 && priority <= 4 ? priority : null,
    due: typeof due === 'string' ? due : null,
    project: typeof project === 'string' ? project : null,
  };
}

function sortTasks(tasks) {
  const dueKey = (t) => (t.due ? new Date(t.due).getTime() || Infinity : Infinity);
  return tasks.slice().sort((a, b) =>
    Number(a.done) - Number(b.done)
    || Number(b.inProgress) - Number(a.inProgress)
    || (a.priority ?? 9) - (b.priority ?? 9)
    || dueKey(a) - dueKey(b));
}

/* ---------- rendering ---------- */
function formatDue(due) {
  const d = new Date(due);
  if (Number.isNaN(d.getTime())) return { label: String(due), overdue: false };
  const startOfToday = new Date(); startOfToday.setHours(0, 0, 0, 0);
  return {
    label: d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }),
    overdue: d < startOfToday,
  };
}

function renderTasks(tasks) {
  const list = $('tasks-list');
  list.replaceChildren();
  const shown = sortTasks(tasks);
  const open = shown.filter((t) => !t.done).length;
  $('tasks-count').textContent = open ? String(open) : '';

  if (!shown.length) {
    const li = document.createElement('li');
    li.innerHTML = '<span></span><span class="muted">Задач нет 🎉</span>';
    list.append(li);
    return;
  }

  for (const t of shown) {
    const li = document.createElement('li');
    li.tabIndex = 0;
    li.setAttribute('role', 'button');
    li.title = 'Показать детали';
    if (t.done) li.classList.add('done');
    if (t.inProgress) li.classList.add('progress');
    li.addEventListener('click', () => openTask(li, t));
    li.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openTask(li, t); }
    });

    const dot = document.createElement('span');
    dot.className = 'dot';
    if (t.inProgress) dot.title = 'В работе';

    const body = document.createElement('div');
    const title = document.createElement('div');
    title.className = 'title';
    title.textContent = t.title;
    body.append(title);

    const metaParts = [];
    if (t.priority) {
      const span = document.createElement('span');
      span.textContent = `!${t.priority}`;
      span.className = `prio p${t.priority}`;
      metaParts.push(span);
    }
    if (t.project) metaParts.push(document.createTextNode(t.project));
    if (t.due) {
      const { label, overdue } = formatDue(t.due);
      const span = document.createElement('span');
      span.textContent = label;
      if (overdue && !t.done) span.className = 'overdue';
      metaParts.push(span);
    }
    if (metaParts.length) {
      const meta = document.createElement('div');
      meta.className = 'meta';
      metaParts.forEach((p, i) => { if (i) meta.append(' · '); meta.append(p); });
      body.append(meta);
    }

    li.append(dot, body);
    list.append(li);
  }
}

const tasksStatus = (msg) => { $('tasks-status').textContent = msg; };

// Время последнего обновления — в подсказке кнопки «обновить», а не внизу панели.
function setUpdatedAt(ts) {
  const btn = $('tasks-refresh');
  btn.title = ts
    ? `Обновить задачи\nОбновлено в ${new Date(ts).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}`
    : 'Обновить задачи';
}

/* ---------- task detail ---------- */
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const detailCache = new Map();
let detailState = null;
let pendingTasks = null;

const STATUS_LABELS = {
  open: 'Открыта',
  in_progress: 'В работе',
  done: 'Выполнена',
  archived: 'В архиве',
};

async function fetchTaskDetail(id) {
  if (detailCache.has(id)) return detailCache.get(id);
  const body = await laikaGet(settings, `/items/${encodeURIComponent(id)}`);
  const it = body && body.data && !Array.isArray(body.data) ? body.data : body;
  detailCache.set(id, it);
  return it;
}

// Текст исходной записи (то, что вводили в быструю строку). Поле может называться по-разному.
function sourceTextOf(it) {
  if (!it || typeof it !== 'object') return '';
  const rec = it.capture ?? it.source_capture ?? it.entry ?? it.record ?? null;
  const t = (rec && typeof rec === 'object' ? (rec.text ?? rec.body ?? rec.content) : null)
    ?? it.capture_text ?? it.source_text ?? '';
  return typeof t === 'string' ? t.trim() : '';
}

// Текст с кликабельными ссылками, без innerHTML.
function appendLinkified(el, text) {
  const re = /https?:\/\/[^\s<>"')\]]+/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) el.append(text.slice(last, m.index));
    const a = document.createElement('a');
    a.href = m[0];
    a.textContent = m[0];
    a.target = '_blank';
    a.rel = 'noreferrer';
    el.append(a);
    last = m.index + m[0].length;
  }
  if (last < text.length) el.append(text.slice(last));
}

function renderDetail(box, task, it) {
  box.replaceChildren();

  const meta = document.createElement('div');
  meta.className = 'detail-meta';
  const chip = (text, cls) => {
    const s = document.createElement('span');
    s.className = `chip${cls ? ` ${cls}` : ''}`;
    s.textContent = text;
    meta.append(s);
  };
  const status = String(it?.status ?? (task.done ? 'done' : task.inProgress ? 'in_progress' : 'open')).toLowerCase();
  chip(STATUS_LABELS[status] || status, status === 'in_progress' ? 'accent' : '');
  if (task.priority) chip(`Приоритет ${task.priority}`, task.priority === 1 ? 'danger' : '');
  if (it?.type === 'idea') chip('Идея');
  if (task.project) chip(task.project);
  // В списке «срок» может быть подменён «планом», а в карточке показываем их раздельно.
  const due = it ? it.due_date : task.due;
  if (due) {
    const { label, overdue } = formatDue(due);
    chip(`Срок: ${label}`, overdue && !task.done ? 'danger' : '');
  }
  if (it?.planned_for) chip(`План: ${formatDue(it.planned_for).label}`);
  box.append(meta);

  const desc = typeof it?.description === 'string' ? it.description.trim() : '';
  const src = sourceTextOf(it);

  const section = (heading, text) => {
    if (heading) {
      const h = document.createElement('h4');
      h.textContent = heading;
      box.append(h);
    }
    const p = document.createElement('div');
    p.className = 'detail-text';
    appendLinkified(p, text);
    box.append(p);
  };

  if (desc) {
    // Описание в Лайке обычно в Markdown.
    const md = document.createElement('div');
    md.className = 'md';
    md.append(window.renderMarkdown(desc));
    box.append(md);
  }
  if (src && src !== desc && src !== task.title) section('Исходная запись', src);
  if (!desc && !(src && src !== task.title)) {
    const empty = document.createElement('div');
    empty.className = 'muted';
    empty.textContent = 'Описания нет';
    box.append(empty);
  }

  box.append(copyPromptButton(String(it?.title ?? task.title), it?.id ?? task.id));
}

// Тот же промпт, что копирует Лайка: взять задачу в работу через MCP-сервер Laika.
function taskPrompt(title, id) {
  return `Возьми в работу задачу Laika «${title}».\n`
    + `Прочитай её через get_task("${id}") в MCP-сервере Laika. Если что-то неясно — сначала задай уточняющие вопросы, потом начинай.\n`
    + 'В начале поставь статус «в работе» (update_task), в конце закрой задачу через complete_task с коротким итогом.';
}

function copyPromptButton(title, id) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn ghost copy-prompt';
  const label = 'Скопировать промпт';
  btn.textContent = label;
  btn.title = 'Промпт для агента: взять задачу в работу';
  let timer = 0;
  btn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(taskPrompt(title, id));
      btn.textContent = 'Скопировано ✓';
    } catch {
      btn.textContent = 'Не удалось скопировать';
    }
    clearTimeout(timer);
    timer = setTimeout(() => { btn.textContent = label; }, 1600);
  });
  return btn;
}

// FLIP: элемент визуально стартует со старого места и плавно едет на новое.
function flip(el, dy, ms = 340) {
  if (!dy) return;
  el.style.transition = 'none';
  el.style.transform = `translateY(${dy}px)`;
  el.getBoundingClientRect();
  el.style.transition = `transform ${ms}ms cubic-bezier(.2,.8,.2,1)`;
  el.style.transform = '';
  setTimeout(() => { el.style.transition = ''; }, ms + 30);
}

const offsetInList = (li) => li.getBoundingClientRect().top - $('tasks-list').getBoundingClientRect().top;

async function openTask(li, task) {
  if (detailState) return;
  const panel = $('tasks');
  const list = $('tasks-list');
  const box = $('task-detail');
  const st = { li, task, scroll: list.scrollTop, ready: false, closing: false };
  detailState = st;

  // Запрос деталей стартует сразу, параллельно с анимацией.
  const detailP = fetchTaskDetail(task.id).then((it) => ({ it }), (error) => ({ error }));

  // Фиксируем высоту панели, чтобы под описание осталось место.
  const h = panel.getBoundingClientRect().height;
  panel.style.height = `${h}px`;
  panel.getBoundingClientRect();
  panel.style.height = `${Math.min(Math.max(h, 440), window.innerHeight * 0.72)}px`;

  const first = offsetInList(li);
  panel.classList.add('detail-mode');
  li.classList.add('selected');
  const others = [...list.children].filter((x) => x !== li);
  others.forEach((o) => o.classList.add('fading'));
  box.replaceChildren();
  box.classList.remove('visible');

  await wait(230);
  if (detailState !== st) return; // панель успели свернуть или скрыть
  others.forEach((o) => { o.hidden = true; });
  panel.classList.add('detail-open');
  list.scrollTop = 0;
  flip(li, first - offsetInList(li));
  $('tasks-back').focus({ preventScroll: true });

  await wait(180);
  st.ready = true;
  if (detailState !== st || st.closing) return;
  const loading = document.createElement('div');
  loading.className = 'muted';
  loading.textContent = 'Загружаю…';
  box.append(loading);
  box.classList.add('visible');

  const res = await detailP;
  if (detailState !== st || st.closing) return;
  if (res.error) {
    box.replaceChildren();
    const err = document.createElement('div');
    err.className = 'err';
    err.textContent = `⚠ ${res.error.message}`;
    box.append(err);
  } else {
    renderDetail(box, task, res.it);
  }
  box.scrollTop = 0;
}

async function closeTask() {
  const st = detailState;
  if (!st || !st.ready || st.closing) return;
  st.closing = true;
  const panel = $('tasks');
  const list = $('tasks-list');
  const box = $('task-detail');
  const { li } = st;

  box.classList.remove('visible');
  await wait(160);
  if (detailState !== st) return; // панель успели свернуть или скрыть

  const first = offsetInList(li);
  panel.classList.remove('detail-open');
  const others = [...list.children].filter((x) => x !== li);
  others.forEach((o) => { o.hidden = false; });
  list.scrollTop = st.scroll;
  flip(li, first - offsetInList(li));
  panel.classList.remove('detail-mode');

  // Плавно возвращаем панели её естественную высоту.
  const locked = panel.getBoundingClientRect().height;
  panel.style.height = '';
  const natural = panel.getBoundingClientRect().height;
  panel.style.height = `${locked}px`;
  panel.getBoundingClientRect();
  panel.style.height = `${natural}px`;

  // Принудительный пересчёт стилей, чтобы снятие .fading запустило плавное появление.
  list.getBoundingClientRect();
  others.forEach((o) => o.classList.remove('fading'));
  await wait(360);
  if (detailState !== st) return;

  panel.style.height = '';
  li.classList.remove('selected');
  box.replaceChildren();
  detailState = null;
  li.focus({ preventScroll: true });
  if (pendingTasks) {
    const t = pendingTasks;
    pendingTasks = null;
    renderTasks(t);
  }
}

// Мгновенно, без анимации, закрывает карточку задачи (перед сворачиванием или скрытием панели).
function resetDetailNow() {
  const st = detailState;
  if (!st) return;
  detailState = null;
  const panel = $('tasks');
  panel.classList.remove('detail-mode', 'detail-open');
  panel.style.height = '';
  for (const li of $('tasks-list').children) {
    li.hidden = false;
    li.classList.remove('fading', 'selected');
    li.style.transition = '';
    li.style.transform = '';
  }
  $('tasks-list').scrollTop = st.scroll;
  const box = $('task-detail');
  box.classList.remove('visible');
  box.replaceChildren();
  if (pendingTasks) {
    const t = pendingTasks;
    pendingTasks = null;
    renderTasks(t);
  }
}

let tasksLoading = false;
async function loadTasks() {
  if (!tasksEnabled()) return; // «Не показывать»: ничего не запрашиваем
  if (!settings.laikaToken) {
    $('tasks-list').replaceChildren();
    $('tasks-count').textContent = '';
    tasksStatus('Открой ⚙ и вставь токен API Лайки');
    return;
  }
  if (tasksLoading) return;
  tasksLoading = true;
  const btn = $('tasks-refresh');
  btn.classList.add('spin');
  try {
    const params = { status: settings.laikaStatus || DEFAULTS.laikaStatus, limit: 100 };
    if (settings.laikaProject) params.project = settings.laikaProject;
    const [items, projects] = await Promise.all([
      laikaGet(settings, '/items', params),
      loadProjects(settings),
    ]);
    const tasks = listOf(items).map((it) => normalizeTask(it, projects)).filter((t) => t.title);
    detailCache.clear();
    // Пока открыта карточка задачи, список не перерисовываем — применим после «Назад».
    if (detailState) pendingTasks = tasks;
    else renderTasks(tasks);
    const at = Date.now();
    await store.set({ tasksCache: { at, tasks } });
    setUpdatedAt(at);
    tasksStatus('');
  } catch (e) {
    tasksStatus(`⚠ ${e.message}`);
  } finally {
    tasksLoading = false;
    btn.classList.remove('spin');
  }
}

// Показываем задачи из кэша и, если он устарел, запрашиваем свежие.
async function showTasks() {
  if (!tasksEnabled()) return;
  const { tasksCache } = await store.get('tasksCache');
  if (tasksCache?.tasks) {
    renderTasks(tasksCache.tasks);
    setUpdatedAt(tasksCache.at);
  }
  const stale = !tasksCache || Date.now() - tasksCache.at > 60 * 1000;
  if (stale) loadTasks();
}

async function initTasks() {
  setCollapsed(readCollapsed(), false);
  showTasks();
  setInterval(loadTasks, 5 * 60 * 1000);
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible' || !tasksEnabled()) return;
    const { tasksCache: c } = await store.get('tasksCache');
    if (!c || Date.now() - c.at > 2 * 60 * 1000) loadTasks();
  });
}

/* =========================================================
   Settings drawer
   ========================================================= */
const form = $('settings-form');

function fillForm() {
  for (const [k, v] of Object.entries(settings)) {
    const el = form.elements[k];
    if (!el) continue;
    if (el.type === 'checkbox') el.checked = Boolean(v);
    else el.value = v;
  }
  toggleUnsplash();
}

function readForm() {
  const out = { ...settings };
  for (const k of Object.keys(DEFAULTS)) {
    const el = form.elements[k];
    if (!el) continue;
    out[k] = el.type === 'checkbox' ? el.checked : el.value.trim();
  }
  if (!out.laikaStatus) out.laikaStatus = DEFAULTS.laikaStatus;
  return out;
}

function toggleUnsplash() {
  form.querySelector('.unsplash-only').hidden = form.elements.bgSource.value !== 'unsplash';
}

function openSettings() { fillForm(); $('settings').hidden = false; }
function closeSettings() { $('settings').hidden = true; }

async function testConnection() {
  const out = $('discover-out');
  const cfg = readForm();
  out.replaceChildren();
  if (!cfg.laikaToken) {
    const err = document.createElement('div');
    err.className = 'err';
    err.textContent = 'Сначала вставь токен';
    out.append(err);
    return;
  }
  out.textContent = 'Проверяю…';
  try {
    // Сначала задачи: если с токеном что-то не так, ошибка будет здесь.
    await laikaGet(cfg, '/items', { limit: 1 });
    const projects = listOf(await laikaGet(cfg, '/projects'));

    const dl = $('project-names');
    dl.replaceChildren();
    for (const p of projects) {
      const opt = document.createElement('option');
      opt.value = p.slug ?? String(p.id);
      opt.label = p.name ?? p.title ?? '';
      dl.append(opt);
    }

    out.replaceChildren();
    const ok = document.createElement('div');
    ok.className = 'muted';
    ok.textContent = `Подключено ✓ Проектов: ${projects.length}. Можно выбрать проект ниже или оставить пустым.`;
    out.append(ok);
  } catch (e) {
    out.replaceChildren();
    const err = document.createElement('div');
    err.className = 'err';
    err.textContent = `⚠ ${e.message}`;
    out.append(err);
  }
}

async function saveSettings(ev) {
  ev.preventDefault();
  const prev = settings;
  const next = readForm();
  settings = next;
  await store.set({ settings });
  applyLayout();
  closeSettings();

  if (prev.bgSource !== next.bgSource || prev.unsplashQuery !== next.unsplashQuery) pickNewBackground();
  if (prev.showTopSites !== next.showTopSites) renderTopSites();
  if (['laikaToken', 'laikaProject', 'laikaStatus'].some((k) => prev[k] !== next[k])) {
    await store.set({ tasksCache: null });
    loadTasks();
  } else if (prev.tasksSide === 'hidden' && next.tasksSide !== 'hidden') {
    showTasks(); // панель снова включили
  }
}

/* =========================================================
   Часто посещаемые сайты (как на стандартной новой вкладке)
   ========================================================= */
const TOP_SITES_COUNT = 5;

// Иконка сайта из кэша самого Chrome (разрешение "favicon"), без запросов наружу.
function faviconUrl(pageUrl) {
  const u = new URL(chrome.runtime.getURL('/_favicon/'));
  u.searchParams.set('pageUrl', pageUrl);
  u.searchParams.set('size', '64');
  return u.toString();
}

function siteTile(site) {
  let host = '';
  try { host = new URL(site.url).hostname.replace(/^www\./, ''); } catch (_) { /* оставим пустым */ }
  const title = (site.title || '').trim() || host || site.url;

  const a = document.createElement('a');
  a.className = 'site';
  a.href = site.url;
  a.title = `${title}\n${site.url}`;

  const icon = document.createElement('span');
  icon.className = 'site-icon';
  const img = document.createElement('img');
  img.alt = '';
  img.src = faviconUrl(site.url);
  img.addEventListener('error', () => {
    const letter = document.createElement('span');
    letter.className = 'site-letter';
    letter.textContent = (host || title).charAt(0);
    img.replaceWith(letter);
  }, { once: true });
  icon.append(img);

  const label = document.createElement('span');
  label.className = 'site-title';
  label.textContent = title;

  a.append(icon, label);
  return a;
}

async function renderTopSites() {
  const box = $('top-sites');
  let sites = [];
  if (settings.showTopSites && chrome.topSites) {
    try { sites = await chrome.topSites.get(); } catch (_) { /* нет разрешения — просто не показываем */ }
  }
  sites = sites.filter((s) => /^https?:/i.test(s.url)).slice(0, TOP_SITES_COUNT);
  box.replaceChildren(...sites.map(siteTile));
  document.body.classList.toggle('has-sites', sites.length > 0);
}

/* =========================================================
   Scrollbars: показываем ползунок только во время прокрутки (как на Mac)
   ========================================================= */
function initScrollbars() {
  const timers = new WeakMap();
  document.addEventListener('scroll', (e) => {
    const el = e.target;
    if (!(el instanceof Element)) return;
    el.classList.add('is-scrolling');
    clearTimeout(timers.get(el));
    timers.set(el, setTimeout(() => el.classList.remove('is-scrolling'), 900));
  }, true);
}

/* =========================================================
   Boot
   ========================================================= */
async function boot() {
  const stored = (await store.get('settings')).settings || {};
  settings = { ...DEFAULTS, ...stored };

  applyLayout();
  initScrollbars();
  tick();
  initBackground();
  initTasks();
  renderTopSites();

  $('next-bg').addEventListener('click', pickNewBackground);
  $('tasks-refresh').addEventListener('click', loadTasks);
  $('tasks-back').addEventListener('click', closeTask);
  $('tasks-collapse').addEventListener('click', () => setCollapsed(true));
  $('tasks-expand').addEventListener('click', () => setCollapsed(false));
  $('tasks').addEventListener('animationend', (e) => {
    if (e.target === e.currentTarget) e.currentTarget.classList.remove('popping');
  });
  $('open-settings').addEventListener('click', openSettings);
  $('close-settings').addEventListener('click', closeSettings);
  $('discover').addEventListener('click', testConnection);
  form.elements.bgSource.addEventListener('change', toggleUnsplash);
  form.addEventListener('submit', saveSettings);
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('settings').hidden) closeSettings();
    else closeTask();
  });
}

boot();
