'use strict';

/*
  Небольшой безопасный рендер Markdown → DOM.
  Без innerHTML: HTML из описания показывается как текст и никогда не исполняется.
  Поддержка: заголовки, абзацы, **жирный**, *курсив*, ~~зачёркнутый~~, `код`,
  блоки кода ```, списки (вложенные, нумерованные, чекбоксы [ ] / [x]),
  цитаты >, таблицы, разделители ---, ссылки [текст](url) и голые URL.
*/
(function () {
  const SAFE_URL = /^(https?:|mailto:)/i;

  /* ---------- inline ---------- */

  // \* \_ и т. п. → символы из Private Use Area, чтобы их не принял за разметку.
  const ESCAPABLE = /\\([\\`*_{}[\]()#+\-.!~|>])/g;
  const escapeMarks = (s) => s.replace(ESCAPABLE, (_, ch) => String.fromCharCode(0xE000 + ch.charCodeAt(0)));
  const unescapeMarks = (s, keepSlash = false) =>
    s.replace(/[-]/g, (c) => (keepSlash ? '\\' : '') + String.fromCharCode(c.charCodeAt(0) - 0xE000));

  const INLINE_RE = new RegExp([
    '(`+)([\\s\\S]+?)\\1(?!`)', //                                      1, 2 — `код`
    '\\*\\*(\\S(?:[\\s\\S]*?\\S)?)\\*\\*', //                           3 — **жирный**
    '__(\\S(?:[\\s\\S]*?\\S)?)__', //                                   4 — __жирный__
    '~~(\\S(?:[\\s\\S]*?\\S)?)~~', //                                   5 — ~~зачёркнутый~~
    '\\*([^\\s*](?:[\\s\\S]*?[^\\s*])?)\\*', //                         6 — *курсив*
    '(?<![\\p{L}\\p{N}_])_([^\\s_](?:[\\s\\S]*?[^\\s_])?)_(?![\\p{L}\\p{N}_])', // 7 — _курсив_
    // 8, 9, 10 — [текст](url); в url допускаются парные скобки: wiki/Foo_(bar)
    '(!?)\\[([^\\]]*)\\]\\(\\s*<?((?:[^()\\s<>]|\\([^()\\s]*\\))+)>?(?:\\s+"[^"]*")?\\s*\\)',
    '(https?:\\/\\/[^\\s<>"\']*[^\\s<>"\'.,;:!?)\\]])', //              11 — голый URL
  ].join('|'), 'gu');

  function addText(parent, text) {
    const parts = unescapeMarks(text).split('\n');
    parts.forEach((p, i) => {
      if (i) parent.append(document.createElement('br'));
      if (p) parent.append(p);
    });
  }

  function link(url, parent) {
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noreferrer';
    parent.append(a);
    return a;
  }

  function renderInline(text, parent) {
    let last = 0;
    for (const m of text.matchAll(INLINE_RE)) {
      if (m.index > last) addText(parent, text.slice(last, m.index));
      last = m.index + m[0].length;

      if (m[1] !== undefined) {
        const code = document.createElement('code');
        let body = unescapeMarks(m[2], true);
        if (/^ .* $/.test(body)) body = body.slice(1, -1);
        code.textContent = body;
        parent.append(code);
      } else if (m[3] !== undefined || m[4] !== undefined) {
        const b = document.createElement('strong');
        renderInline(m[3] ?? m[4], b);
        parent.append(b);
      } else if (m[5] !== undefined) {
        const s = document.createElement('del');
        renderInline(m[5], s);
        parent.append(s);
      } else if (m[6] !== undefined || m[7] !== undefined) {
        const em = document.createElement('em');
        renderInline(m[6] ?? m[7], em);
        parent.append(em);
      } else if (m[9] !== undefined) {
        const url = unescapeMarks(m[10]);
        const label = m[9] || url;
        if (!SAFE_URL.test(url)) { addText(parent, label); continue; }
        const a = link(url, parent);
        if (m[8]) a.append('🖼 ');
        renderInline(label, a);
      } else if (m[11] !== undefined) {
        const url = unescapeMarks(m[11]);
        link(url, parent).textContent = url;
      }
    }
    if (last < text.length) addText(parent, text.slice(last));
  }

  /* ---------- blocks ---------- */

  const RE = {
    fence: /^\s{0,3}(`{3,}|~{3,})/,
    heading: /^\s{0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/,
    hr: /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/,
    quote: /^\s{0,3}>\s?/,
    list: /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/,
    tableSep: /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/,
  };

  const isTableStart = (line, next) =>
    line.includes('|') && next !== undefined && next.includes('-') && RE.tableSep.test(next);

  const startsBlock = (line, next) =>
    RE.fence.test(line) || RE.heading.test(line) || RE.hr.test(line)
    || RE.quote.test(line) || RE.list.test(line) || isTableStart(line, next);

  const indentOf = (s) => s.match(/^\s*/)[0].length;

  function splitRow(line) {
    let s = line.trim();
    if (s.startsWith('|')) s = s.slice(1);
    if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
    return s.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
  }

  function renderTable(rows, sep, parent) {
    const aligns = splitRow(sep).map((c) =>
      (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : ''));
    const wrap = document.createElement('div');
    wrap.className = 'md-table';
    const table = document.createElement('table');
    rows.forEach((row, r) => {
      const tr = document.createElement('tr');
      splitRow(row).forEach((cell, i) => {
        const td = document.createElement(r === 0 ? 'th' : 'td');
        if (aligns[i]) td.style.textAlign = aligns[i];
        renderInline(escapeMarks(cell), td);
        tr.append(td);
      });
      (r === 0 ? (table.tHead || table.createTHead()) : (table.tBodies[0] || table.createTBody())).append(tr);
    });
    wrap.append(table);
    parent.append(wrap);
  }

  function renderList(items, parent) {
    const stack = []; // { indent, ordered, list }
    for (const it of items) {
      while (stack.length && stack[stack.length - 1].indent > it.indent) stack.pop();
      let top = stack[stack.length - 1];
      // Тот же уровень, но другой тип списка (- → 1.) — начинаем новый список рядом.
      if (top && top.indent === it.indent && top.ordered !== it.ordered) {
        stack.pop();
        top = stack[stack.length - 1];
      }
      if (!top || it.indent > top.indent) {
        const list = document.createElement(it.ordered ? 'ol' : 'ul');
        if (it.ordered && it.start !== 1) list.start = it.start;
        const host = top ? (top.list.lastElementChild || top.list) : parent;
        host.append(list);
        top = { indent: it.indent, ordered: it.ordered, list };
        stack.push(top);
      }
      const li = document.createElement('li');
      let text = it.text;
      const check = text.match(/^\[([ xX])\]\s+/);
      if (check) {
        const done = check[1] !== ' ';
        li.className = `md-task${done ? ' done' : ''}`;
        const box = document.createElement('span');
        box.className = 'md-check';
        box.textContent = done ? '✓' : '';
        li.append(box);
        text = text.slice(check[0].length);
      }
      const body = document.createElement('span');
      renderInline(escapeMarks(text), body);
      li.append(body);
      top.list.append(li);
    }
  }

  function renderBlocks(lines, parent) {
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i++; continue; }
      let m;

      // ```код```
      if ((m = line.match(RE.fence))) {
        const fence = m[1];
        const buf = [];
        i++;
        while (i < lines.length && !lines[i].trimStart().startsWith(fence)) buf.push(lines[i++]);
        i++;
        const pre = document.createElement('pre');
        const code = document.createElement('code');
        code.textContent = buf.join('\n');
        pre.append(code);
        parent.append(pre);
        continue;
      }

      // # Заголовок
      if ((m = line.match(RE.heading))) {
        const h = document.createElement('div');
        h.className = `md-h md-h${m[1].length}`;
        h.setAttribute('role', 'heading');
        h.setAttribute('aria-level', String(m[1].length));
        renderInline(escapeMarks(m[2]), h);
        parent.append(h);
        i++;
        continue;
      }

      // ---
      if (RE.hr.test(line)) {
        parent.append(document.createElement('hr'));
        i++;
        continue;
      }

      // > цитата
      if (RE.quote.test(line)) {
        const buf = [];
        while (i < lines.length && lines[i].trim() && RE.quote.test(lines[i])) {
          buf.push(lines[i].replace(RE.quote, ''));
          i++;
        }
        const bq = document.createElement('blockquote');
        renderBlocks(buf, bq);
        parent.append(bq);
        continue;
      }

      // | таблица |
      if (isTableStart(line, lines[i + 1])) {
        const rows = [line];
        const sep = lines[i + 1];
        i += 2;
        while (i < lines.length && lines[i].trim() && lines[i].includes('|')) rows.push(lines[i++]);
        renderTable(rows, sep, parent);
        continue;
      }

      // - список / 1. список
      if (RE.list.test(line)) {
        const items = [];
        while (i < lines.length) {
          const l = lines[i];
          const lm = l.match(RE.list);
          if (lm) {
            const ordered = /\d/.test(lm[2]);
            items.push({ indent: lm[1].length, ordered, start: ordered ? parseInt(lm[2], 10) : 1, text: lm[3] });
            i++;
          } else if (l.trim() && items.length && indentOf(l) > items[items.length - 1].indent && !startsBlock(l.trimStart(), lines[i + 1])) {
            items[items.length - 1].text += `\n${l.trim()}`; // продолжение пункта
            i++;
          } else if (!l.trim() && lines[i + 1] !== undefined && RE.list.test(lines[i + 1])) {
            i++; // пустая строка между пунктами
          } else {
            break;
          }
        }
        renderList(items, parent);
        continue;
      }

      // Абзац: строки до пустой или до начала другого блока
      const buf = [line.trim()];
      i++;
      while (i < lines.length && lines[i].trim() && !startsBlock(lines[i], lines[i + 1])) buf.push(lines[i++].trim());
      const p = document.createElement('p');
      renderInline(escapeMarks(buf.join('\n')), p);
      parent.append(p);
    }
  }

  window.renderMarkdown = function renderMarkdown(text) {
    const frag = document.createDocumentFragment();
    const lines = String(text ?? '').replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n');
    renderBlocks(lines, frag);
    return frag;
  };
})();
