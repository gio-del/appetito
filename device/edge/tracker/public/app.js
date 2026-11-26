'use strict';
// Issue tracker UI: board + detail drawer over /api/issues. No dependencies, no inline
// styles/scripts (the CSP forbids them): DOM built with h(), markdown rendered from escaped text.
// Explanations use `tip` (data-tip, tap/hover popover from icons.js, issue 154), not `title`: phones have no hover.

const COLS = [
  ['proposed', 'Proposte'], ['backlog', 'Backlog'], ['todo', 'Da fare'], ['in-progress', 'In corso'], ['blocked', 'Bloccate'], ['done', 'Fatte'],
];
const COL_NAME = Object.fromEntries(COLS);
const BOARD_COLS = COLS.filter(([c]) => c !== 'proposed'); // issue 505: «Proposte» lives in «Ti aspetta»
const PRIOS = [['urgent', 'Urgente'], ['high', 'Alta'], ['medium', 'Media'], ['low', 'Bassa'], ['none', 'Nessuna']];
const PRIO_NAME = Object.fromEntries(PRIOS);
const PRIO_RANK = { urgent: 0, high: 1, medium: 2, low: 3, none: 4 };
// Same list as REJECT_REASONS in server.js.
const REJECT_REASONS = ['non mi interessa', 'non ora', 'troppo complessa', 'già coperta', 'sbagliata'];
const MOBILE = matchMedia('(max-width: 760px)');

const $ = s => document.querySelector(s);
const S = { questions: 0, waitOpen: new URLSearchParams(location.search).get('tab') === 'proposed', tabChecked: false, staleAfter: 30, filtersOpen: localGet('filtersOpen') === '1', stale: new URLSearchParams(location.search).has('stale'), hideChildren: localGet('hideChildren') === '1', pickTab: new URLSearchParams(location.search).has('label'), issues: [], q: '', prio: '', entry: '', label: (new URLSearchParams(location.search).get('label') || '').slice(0, 40), tab: COLS.map(([c]) => c).find(c => c === new URLSearchParams(location.search).get('tab')) || localGet('tab') || 'in-progress', open: null, detail: null, project: '', pj: { projects: {} } };

function localGet(k) { try { return localStorage.getItem('tracker.' + k); } catch { return null; } }
function localSet(k, v) { try { localStorage.setItem('tracker.' + k, v); } catch { /* private mode */ } }

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'tip') el.dataset.tip = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

// ---------- API ----------

class ApiError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
async function api(method, url, body) {
  const r = await fetch(url, {
    method, credentials: 'same-origin',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && url !== '/api/login' && url !== '/api/setup') { showLogin(); throw new ApiError(401, 'login'); }
  if (!r.ok) throw new ApiError(r.status, data.error || r.statusText);
  return data;
}

let toastTimer;
function toast(msg, bad) {
  const t = $('#toast');
  t.textContent = msg; t.className = 'toast' + (bad ? ' bad' : ''); t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
}
function fail(e) {
  if (e.status === 401) return;
  toast(e.status === 409 ? 'La issue è cambiata nel frattempo: ricaricata, riprova.' : 'Errore: ' + e.message, true);
}

// ---------- markdown (subset used by the issue files) ----------

const esc = s => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
function inline(s) {
  return s.split(/(`[^`]+`)/).map((p, i) => i % 2 ? `<code>${esc(p.slice(1, -1))}</code>` : esc(p)
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*(?!\s)(.+?)\*(?!\w)/g, '$1<em>$2</em>')
    .replace(/~~(.+?)~~/g, '<del>$1</del>')
  ).join('');
}
// Task items carry data-line (index in the source) so a click can toggle that exact line.
function md(src) {
  const L = src.split('\n');
  let out = '', para = [];
  const flush = () => { if (para.length) out += `<p>${inline(para.join(' '))}</p>`; para = []; };
  for (let i = 0; i < L.length; i++) {
    const l = L[i];
    if (/^\s*```/.test(l)) {
      flush();
      const code = [];
      while (++i < L.length && !/^\s*```/.test(L[i])) code.push(L[i]);
      out += `<pre><code>${esc(code.join('\n'))}</code></pre>`;
    } else if (/^#{1,6} /.test(l)) {
      flush();
      const n = Math.min(l.indexOf(' ') + 1, 5);
      out += `<h${n}>${inline(l.replace(/^#+ /, ''))}</h${n}>`;
    } else if (/^\s*\|/.test(l) && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(L[i + 1] || '')) {
      flush();
      const row = (r, t) => '<tr>' + r.trim().replace(/^\||\|$/g, '').split('|').map(c => `<${t}>${inline(c.trim())}</${t}>`).join('') + '</tr>';
      out += '<table><thead>' + row(l, 'th') + '</thead><tbody>';
      i++;
      while (i + 1 < L.length && /^\s*\|/.test(L[i + 1])) out += row(L[++i], 'td');
      out += '</tbody></table>';
    } else if (/^\s*([-*+]|\d+[.)]) /.test(l)) {
      flush();
      const items = [];
      for (; i < L.length; i++) {
        const m = /^(\s*)([-*+]|\d+[.)]) (.*)$/.exec(L[i]);
        if (m) items.push({ indent: m[1].length, ordered: /\d/.test(m[2]), text: m[3], line: i });
        else if (L[i].trim() && /^\s+/.test(L[i]) && items.length) items[items.length - 1].text += ' ' + L[i].trim();
        else { i--; break; }
      }
      out += list(items);
    } else if (/^>\s?/.test(l)) {
      flush();
      const q = [];
      for (; i < L.length && /^>\s?/.test(L[i]); i++) q.push(L[i].replace(/^>\s?/, ''));
      i--;
      out += `<blockquote>${md(q.join('\n'))}</blockquote>`;
    } else if (/^\s*(---+|\*\*\*+)\s*$/.test(l)) { flush(); out += '<hr>'; }
    else if (!l.trim()) flush();
    else para.push(l.trim());
  }
  flush();
  return out;
}
function list(items) {
  let out = '';
  const stack = [];
  for (const it of items) {
    while (stack.length && it.indent < stack[stack.length - 1].indent) out += `</li></${stack.pop().tag}>`;
    const top = stack[stack.length - 1];
    if (!top || it.indent > top.indent) { const tag = it.ordered ? 'ol' : 'ul'; stack.push({ indent: it.indent, tag }); out += `<${tag}>`; }
    else out += '</li>';
    const t = /^\[([ xX])\] (.*)$/.exec(it.text);
    out += t
      ? `<li class="task${t[1] !== ' ' ? ' done' : ''}"><input type="checkbox" data-line="${it.line}"${t[1] !== ' ' ? ' checked' : ''}><span>${inline(t[2])}</span>`
      : `<li>${inline(it.text)}`;
  }
  while (stack.length) out += `</li></${stack.pop().tag}>`;
  return out;
}

// ---------- small widgets ----------

const statusIcon = col => h('span', { class: 'st st-' + col, tip: COL_NAME[col] });
function prioIcon(p) {
  if (p === 'urgent') return h('span', { class: 'pr pr-urgent', tip: 'Urgente' }, '!');
  return h('span', { class: 'pr pr-' + p, tip: PRIO_NAME[p] }, h('i'), h('i'), h('i'));
}
function labelColor(name) {
  let n = 0;
  for (const c of name) n = (n * 31 + c.codePointAt(0)) >>> 0;
  return `hsl(${n % 360} 65% 58%)`;
}
function labelChip(name, onRemove) {
  const el = h('span', { class: 'lbl' }, name, onRemove && h('button', { 'aria-label': 'Rimuovi ' + name, onclick: onRemove }, '×'));
  el.style.setProperty('--c', labelColor(name));
  return el;
}
function progress(t, what = 'completati') {
  if (!t.total) return null;
  const bar = h('i');
  bar.style.width = Math.round(100 * t.done / t.total) + '%';
  return h('span', { class: 'prog', tip: `${t.done} di ${t.total} ${what}` }, h('span', { class: 'prog-bar' }, bar), `${t.done}/${t.total}`);
}
function relTime(iso) {
  const d = (Date.now() - new Date(iso)) / 1000;
  if (d < 60) return 'ora';
  if (d < 3600) return Math.floor(d / 60) + ' min fa';
  if (d < 86400) return Math.floor(d / 3600) + ' h fa';
  if (d < 86400 * 30) return Math.floor(d / 86400) + ' g fa';
  return new Date(iso).toLocaleDateString('it-IT');
}
// Chip on a sub-issue pointing to its parent; a click opens the parent, not the card.
function parentChip(i) {
  if (!i.parent) return null;
  return h('button', { class: 'parent-chip', title: 'Apri la issue padre',
    onclick: e => { e.stopPropagation(); openIssue(i.parent); } }, `↑ ${i.parent} ${i.parentTitle || ''}`.trim());
}
// "Blocked on: issue NNN[, MMM]" -> "Bloccata da #NNN" with each id opening that issue (issue 033).
function blockedChip(i) {
  if (!i.blockedOn) return null;
  const m = /^issues?\s+(#?\d{3,}(?:\s*(?:,|&|and|e)\s*#?\d{3,})*)\s*(?:\(.*\))?$/i.exec(i.blockedOn.trim());
  if (!m) return h('span', { class: 'blocked-on', tip: 'Bloccata: la manutenzione automatica non la prende finché non si sblocca' }, icon('lock'), i.blockedOn);
  return h('span', { class: 'blocked-on', tip: 'La manutenzione automatica la prende quando queste issue sono chiuse' }, icon('lock'), 'Bloccata da ', m[1].match(/\d{3,}/g).map(id =>
    h('button', { class: 'parent-chip', title: 'Apri la issue che la blocca',
      onclick: e => { e.stopPropagation(); openIssue(id); } }, '#' + id)));
}
// "Not before: YYYY-MM-DD" still ahead (issue 145): ops-auto waits for that day, nobody has to act.
// `full`: the drawer's "Non prima del" row (issue 153), year included.
function ownerChip(i) {
  return i.ownerConfirmed ? h('span', { class: 'not-before', tip: `Scelta da te il ${i.ownerConfirmed.split('-').reverse().join('/')}: la pulizia automatica non la sposta` }, 'scelta tua') : null;
}
function notBeforeChip(i, full) {
  if (!i.notBefore) return null;
  const [y, m, d] = i.notBefore.split('-');
  return h('span', { class: 'not-before', tip: `La manutenzione automatica la prende dal ${d}/${m}` }, full ? `⏳ ${d}/${m}/${y}` : [icon('clock'), `dal ${d}/${m}`]);
}
// Relations in the drawer (issue 058): one chip per issue, opening it; optional × to remove the link.
function linkChips(list, onRemove) {
  return list.map(c => h('span', { class: 'link-chip' },
    h('button', { class: 'parent-chip', title: c.title, onclick: e => { e.stopPropagation(); openIssue(c.id); } },
      statusIcon(c.column), `#${c.id} ${c.title}`),
    onRemove && h('button', { class: 'btn ghost icon', 'aria-label': 'Rimuovi #' + c.id, title: 'Rimuovi il collegamento', onclick: () => onRemove(c) }, '×')));
}
// "NNN" or "#NNN" typed by the owner -> an existing issue id other than `self`, or null (with a toast).
function askIssue(question, self) {
  const v = (prompt(question) || '').trim().replace(/^#/, '');
  if (!v) return null;
  const id = /^\d+$/.test(v) ? v.padStart(3, '0') : '';
  if (!id || id === self || !S.issues.some(i => i.id === id)) { toast(`Issue «${v}» non trovata`, true); return null; }
  return id;
}

// Where a proposal came from (issues 027, 048): the server derives `entry` from `Source:` (set from the
// proposer's token) and `Origin:`; an unknown second-brain origin counts as mail, the cautious case.
const ENTRIES = {
  system: { name: 'sistema', title: 'Proposta generata dal sistema',
    warn: ['Proposta del sistema. ', 'Generata dal giro giornaliero a partire dallo stato del server. Approvata, diventa lavoro per Claude; scartata, il motivo guida le prossime proposte.'] },
  note: { name: 'tua nota', title: 'Da una tua nota, riscritta dal second brain',
    warn: ['Nata da una tua nota, riscritta dal second brain: ', 'controlla che dica quello che volevi. Approvata, diventa lavoro per Claude.'] },
  mail: { name: 'mail', title: 'Da una mail inoltrata: il testo può venire da estranei',
    warn: ['Nata da una mail inoltrata: ', 'il contenuto può venire da estranei. Leggila con attenzione prima di approvare.'] },
};
const projectBadge = i => i.project ? h('span', { class: 'src', tip: 'Proposta per un altro Project del Gateway: la issue nascerà sul suo host' }, i.project) : null;
function sourceBadge(i) {
  const e = ENTRIES[i.entry];
  return e ? h('span', { class: `src src-${i.entry}`, tip: e.title }, e.name) : null;
}
// Stale backlog (issue 063): a Backlog issue with no decision for HS_BACKLOG_STALE_DAYS days (settings page).
const staleBadge = i => i.stale ? h('span', { class: 'stale', tip: `Nessuna decisione da ${i.stale} giorni (soglia ${S.staleAfter}, pagina Impostazioni)` }, `ferma da ${i.stale} giorni`) : null;
// Scarta reason chips (proposals and stale backlog): returns the element and a getter for the chosen one.
function reasonChips() {
  let reason = '';
  const el = h('div', { class: 'reasons', role: 'group', 'aria-label': 'Motivo per scartare' }, REJECT_REASONS.map(r =>
    h('button', { class: 'reason', 'aria-pressed': 'false', onclick: e => {
      reason = reason === r ? '' : r;
      for (const b of el.children) b.setAttribute('aria-pressed', String(b.textContent === reason));
      e.currentTarget.blur();
    } }, r)));
  return [el, () => reason];
}
const allLabels = () => [...new Set(S.issues.flatMap(i => i.labels))].sort();

// ---------- board ----------

function visible(i) {
  if (S.stale && !i.stale) return false;
  if (S.hideChildren && i.parent) return false;
  if (S.prio && i.priority !== S.prio) return false;
  if (S.label && !i.labels.includes(S.label)) return false;
  if (S.entry && i.entry !== S.entry) return false;
  if (S.q) {
    const q = S.q.toLowerCase();
    if (!(i.title.toLowerCase().includes(q) || i.id.includes(q) || i.parent === q || i.labels.some(l => l.includes(q)))) return false;
  }
  return true;
}

// Issues of the other Projects (issue 184): read-only copy of GitHub (issue 091), shown in the same columns
// (open → Da fare, closed → Fatte). Untrusted text: h() sets textContent only.
function pjItems() {
  const p = S.pj.projects[S.project];
  if (!p) return [];
  return p.issues.map(i => ({ id: i.id, title: i.title, column: i.state === 'closed' ? 'done' : 'todo', labels: i.labels || [], priority: 'none',
    updated: i.updated || '', closed: i.state === 'closed' ? i.updated || '' : '', url: i.url, trusted: i.trusted, author: i.author }));
}
function pjCard(i) {
  return h('article', { class: 'card pj-card', tabindex: 0, 'data-id': i.id, onclick: () => i.url && window.open(i.url, '_blank', 'noopener,noreferrer') },
    h('div', { class: 'card-top' }, statusIcon(i.column), i.id),
    h('div', { class: 'card-title' }, i.title),
    h('div', { class: 'card-meta' },
      h('span', { class: i.trusted ? 'muted' : 'pj-untrusted' }, i.trusted ? i.author : 'non fidata · ' + i.author),
      i.labels.map(l => labelChip(l)),
      i.updated ? h('span', { tip: 'Aggiornata ' + new Date(i.updated).toLocaleString('it-IT') }, relTime(i.updated)) : null));
}

// Proposal approved for another Project (issues 189, 613): the work is not done here, it follows on GitHub.
// Live state from the mirror (open / closed); the text is untrusted: h() sets textContent only.
function forwardInfo(f) {
  const m = S.pj.projects[f.project]?.issues.find(x => x.number === f.number);
  const state = m ? (m.state === 'closed' ? 'chiusa' : 'aperta') : 'stato non disponibile';
  const url = m?.url || f.url;
  return h('div', { class: 'forward' }, h('span', { class: 'badge ' + (m?.state === 'closed' ? 'b-ok' : 'b-warn') }, 'Inoltrata'),
    ' ', url ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, `${f.project}#${f.number}`) : `${f.project}#${f.number}`,
    ' · ', h('span', { class: 'fw-state' }, state), h('small', { class: 'muted' }, ' Il lavoro non è fatto qui: lo segue il Project su GitHub.'));
}

// Card state line (issue 505): what the card waits for, with an always visible icon; «Bloccata da #N» keeps its own chips.
function stateLine(i) {
  if (i.column === 'done' || i.column === 'proposed') return null;
  const b = blockedChip(i);
  if (/^user\b/i.test(i.blockedOn || '')) return h('span', { class: 'stl bad', tip: 'Aspetta una tua risposta o un tuo passo' }, icon('help'), 'aspetta te');
  if (b) return h('span', { class: 'stl bad' }, b);
  if (i.column === 'in-progress') return h('span', { class: 'stl warn', tip: 'La manutenzione automatica o Claude ci sta lavorando' }, icon('clock'), 'in corso');
  return null;
}

function card(i) {
  const el = h('article', { class: 'card', tabindex: 0, draggable: MOBILE.matches ? null : 'true','data-id': i.id,
    onclick: () => openIssue(i.id), onkeydown: e => { if (e.key === 'Enter') openIssue(i.id); } },
  h('div', { class: 'card-top' }, `#${i.id}`, prioIcon(i.priority)),
  h('div', { class: 'card-title' }, i.title),
  h('div', { class: 'card-meta' },
    stateLine(i),
    sourceBadge(i),
    projectBadge(i),
    staleBadge(i),
    parentChip(i),
    notBeforeChip(i),
    ownerChip(i),
    i.labels.map(l => labelChip(l)),
    i.children?.total ? h('span', { class: 'subs' }, icon('branch'), progress(i.children, 'sotto-issue chiuse')) : null,
    progress(i.tasks),
    i.comments ? h('span', { class: 'ncom', tip: 'Commenti' }, icon('chat'), String(i.comments)) : null,
    h('span', { tip: 'Aggiornata ' + new Date(i.updated).toLocaleString('it-IT') }, relTime(i.updated))));
  el.addEventListener('dragstart', e => { e.dataTransfer.setData('text/plain', i.id); el.classList.add('dragging'); });
  el.addEventListener('dragend', () => el.classList.remove('dragging'));
  return el;
}

function sortIssues(a, b, col) {
  if (col === 'done') return (b.closed || '').localeCompare(a.closed || '') || b.id.localeCompare(a.id);
  return PRIO_RANK[a.priority] - PRIO_RANK[b.priority] || b.updated.localeCompare(a.updated);
}

// «Ti aspetta» (issue 505): what only the owner can decide, above the board: open questions (the Domande page)
// and the proposals (Approva/Scarta in the drawer). Hidden when there is nothing.
function renderWait(shown, ext) {
  const box = $('#wait'), props = ext ? [] : S.issues.filter(i => i.column === 'proposed' && visible(i)).sort((a, b) => b.updated.localeCompare(a.updated));
  const nq = ext ? 0 : S.questions;
  box.replaceChildren();
  box.hidden = !nq && !props.length;
  if (box.hidden) return;
  box.append(h('h2', null, 'Ti aspetta'));
  if (nq) box.append(h('a', { class: 'wait-row', href: 'domande.html', id: 'wait-q' }, h('span', { class: 'badge b-bad' }, String(nq)),
    h('span', { class: 't' }, h('b', null, 'Domande per te'), h('small', null, 'Una alla volta, con la risposta già pronta')), icon('chevron', 'go')));
  if (props.length) {
    const open = S.waitOpen;
    box.append(h('button', { class: 'wait-row', id: 'wait-p', 'aria-expanded': String(open), onclick: () => { S.waitOpen = !S.waitOpen; renderBoard(); } },
      h('span', { class: 'badge b-warn' }, String(props.length)),
      h('span', { class: 't' }, h('b', null, 'Proposte da decidere'), h('small', null, 'Approva o scarta')), icon('chevron', 'go')));
    if (open) box.append(h('div', { class: 'wait-list' }, props.map(i => h('button', { class: 'wait-prop', 'data-id': i.id, onclick: () => openIssue(i.id) },
      h('span', { class: 'n' }, '#' + i.id), h('span', { class: 'ti' }, i.title), sourceBadge(i)))));
  }
}

function renderBoard() {
  const board = $('#board'), tabs = $('#tabs');
  const ext = !!S.project, shown = ext ? pjItems().filter(i => !S.q || i.title.toLowerCase().includes(S.q.toLowerCase()) || i.id.includes(S.q.toLowerCase())) : S.issues.filter(visible);
  // Opened with ?label= (e.g. from the dashboard): on the phone, show the first column that has a match.
  if (S.pickTab && S.issues.length) { S.pickTab = false; const c = BOARD_COLS.find(([col]) => shown.some(i => i.column === col)); if (c) S.tab = c[0]; }
  board.replaceChildren(); tabs.replaceChildren(); syncFilterToggle();
  renderWait(shown, ext);
  // Proposals live in «Ti aspetta» (issue 505), not in a column. A saved/linked tab that no longer exists, or a
  // column that is empty when the page opens, gives way to the first one with something inside.
  if (!BOARD_COLS.some(([c]) => c === S.tab)) S.tab = 'in-progress';
  if (!S.tabChecked && S.issues.length) {
    S.tabChecked = true;
    if (!shown.some(i => i.column === S.tab)) { const c = ['in-progress', 'todo', 'blocked', 'backlog', 'done'].find(col => shown.some(i => i.column === col)); if (c) S.tab = c; }
  }
  for (const [col, name] of BOARD_COLS) {
    const items = shown.filter(i => i.column === col && !(col === 'done' && i.forward)).sort((a, b) => sortIssues(a, b, col));
    tabs.append(h('button', { role: 'tab', 'aria-selected': String(S.tab === col), 'aria-label': `${name}: ${items.length}`,
      onclick: () => { S.tab = col; localSet('tab', col); renderBoard(); } }, h('span', { class: 'tab-name' }, name), h('span', { class: 'tab-n' }, items.length)));
    const listEl = h('div', { class: 'col-list' }, items.length ? items.map(ext ? pjCard : card) : h('div', { class: 'empty' }, 'Nessuna issue'));
    const colEl = h('section', { class: 'col' + (S.tab === col ? ' active' : ''), 'data-col': col },
      h('div', { class: 'col-head' }, statusIcon(col), name, h('span', { class: 'count' }, items.length),
        !ext && col !== 'done' && h('button', { class: 'btn ghost icon add', title: 'Nuova in ' + name, onclick: () => newIssue(col) }, '+')),
      listEl);
    colEl.addEventListener('dragover', e => { e.preventDefault(); colEl.classList.add('drop'); });
    colEl.addEventListener('dragleave', e => { if (!colEl.contains(e.relatedTarget)) colEl.classList.remove('drop'); });
    colEl.addEventListener('drop', e => {
      e.preventDefault(); colEl.classList.remove('drop');
      const id = e.dataTransfer.getData('text/plain');
      const i = S.issues.find(x => x.id === id);
      if (!ext && i && i.column !== col && i.column !== 'proposed') move(i, col);
    });
    board.append(colEl);
  }
  tabs.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
}

function renderFilters() {
  const fp = $('#f-prio'), fl = $('#f-label');
  fp.replaceChildren(h('option', { value: '' }, 'Priorità: tutte'), ...PRIOS.map(([v, n]) => h('option', { value: v }, n)));
  fp.value = S.prio;
  const labels = allLabels();
  if (S.label && !labels.includes(S.label)) S.label = '';
  fl.replaceChildren(h('option', { value: '' }, 'Etichetta: tutte'), ...labels.map(l => h('option', { value: l }, l)));
  fl.value = S.label;
  // «Backlog ferme» (issue 063): shown only when there are some, or while active.
  const n = S.issues.filter(i => i.stale).length, fst = $('#f-stale');
  fst.hidden = !n && !S.stale;
  fst.textContent = `Backlog ferme (${n})`;
  fst.setAttribute('aria-pressed', String(S.stale));
  // «Nascondi sotto-issue» (issue 123): same rule; the parents keep their ⑂ indicator.
  const nc = S.issues.filter(i => i.parent).length, fhc = $('#f-children');
  fhc.hidden = !nc && !S.hideChildren;
  fhc.textContent = `Nascondi sotto-issue (${nc})`;
  fhc.setAttribute('aria-pressed', String(S.hideChildren));
  const fpj = $('#f-project'), names = Object.keys(S.pj.projects);
  fpj.hidden = !names.length;
  fpj.replaceChildren(h('option', { value: '' }, 'Progetto: home-server'), ...names.map(n => h('option', { value: n }, 'Progetto: ' + n)));
  fpj.value = S.project;
  const fe = $('#f-entry');
  fe.replaceChildren(h('option', { value: '' }, 'Proposta da: tutte'), ...Object.entries(ENTRIES).map(([v, e]) => h('option', { value: v }, e.name)));
  fe.value = S.entry;
  syncClear();
}

// «×» next to an active Priorità/Etichetta filter (issue 061): shown only when a value is set.
const CLEAR = { 'f-prio': 'prio', 'f-label': 'label' };
function syncClear() {
  for (const [id, k] of Object.entries(CLEAR)) {
    $(`[data-clear="${id}"]`).hidden = !S[k];
    $(`#${id}`).classList.toggle('active', !!S[k]);
  }
}

// Phones (issue 155): the filters fold behind «Filtri · N»; N counts every active filter so a folded one
// is never lost, and the × next to it clears them all.
function activeFilters() { return [S.prio, S.label, S.entry, S.stale, S.hideChildren, S.project].filter(Boolean).length; }
function syncFilterToggle() {
  const n = activeFilters(), t = $('#f-toggle'), open = S.filtersOpen;
  $('.filters').classList.toggle('open', open);
  t.setAttribute('aria-expanded', String(open));
  t.replaceChildren(icon('filter'), n ? `Filtri · ${n}` : 'Filtri');
  t.classList.toggle('active', n > 0);
  $('#f-reset').hidden = !n;
}

// Header pill with the state of ops-auto (issue 067), linking to /auto.html.
const AUTO_PILL = { working: ['bot', 'al lavoro', 'live'], idle: ['moon', 'in attesa', 'calm'], empty: ['moon', 'niente in coda', 'ok'],
  paused: ['pause', 'in pausa', 'warn'], quota: ['gauge', 'quota', 'warn'], error: ['alert', 'errore', 'bad'], dirty: ['branch', 'modifiche', 'warn'], busy: ['user', 'repo in uso', 'info'], resume: ['half', 'riprende', 'info'] };
let autoState = null;
async function refreshAuto() {
  try { autoState = await api('GET', '/api/auto'); } catch { return; }
  const st = autoState.status;
  const [ic, txt, tone] = autoState.pending ? ['hourglass', 'avvio richiesto', 'info'] : AUTO_PILL[st?.code] || ['bot', 'automatico', ''];
  const pill = $('#auto-pill');
  pill.className = `auto-pill ${tone}`;
  const state = st?.code === 'working' && st.current ? `#${st.current.id}` : txt;
  pill.setAttribute('aria-label', `Automatico: ${state}`);
  pill.replaceChildren(icon(ic), h('span', { class: 'tx' }, 'Automatico'), h('span', { class: 'stx' }, state));
}

async function refresh() {
  try {
    const data = await api('GET', '/api/issues');
    refreshAuto();
    S.issues = data.issues;
    S.staleAfter = data.staleAfter || S.staleAfter;
    showApp();
    try { S.pj = await api('GET', '/api/projects-issues'); } catch { S.pj = { projects: {} }; }
    if (S.project && !S.pj.projects[S.project]) S.project = '';
    try { S.questions = (await api('GET', '/api/questions')).cards.length; } catch { S.questions = 0; }
    renderFilters();
    renderBoard();
  } catch (e) { fail(e); }
}

// Moving to "Bloccate" asks what it waits for (the files use user / hardware / free text).
async function move(i, col, version) {
  const body = { version: version || i.version, column: col };
  if (col === 'blocked') {
    const w = prompt('Bloccata da cosa? (user, hardware, …)', 'user');
    if (!w || !w.trim()) return;
    body.blockedOn = w.trim();
  }
  try {
    const upd = await api('PATCH', `/api/issues/${i.id}`, body);
    toast(`#${i.id} → ${COL_NAME[upd.column]}`);
  } catch (e) { fail(e); }
  await refresh();
  if (S.open === i.id) await openIssue(i.id);
}

// ---------- detail ----------

// Navigation: every drawer view (issue, new issue) is a history entry, so the phone's Back goes to the
// previous view instead of leaving the app. state.depth counts our entries, so ✕ can unwind them all.
const depth = () => history.state?.depth || 0;
function go(hash, push = true) {
  if (location.hash === hash || location.hash === hash + '/rispondi') return;
  if (push) history.pushState({ depth: depth() + 1 }, '', hash);
  else history.replaceState({ depth: depth() }, '', hash);
}

async function openIssue(id, push = true, reply = false) {
  S.wantReply = reply;
  let d;
  try { d = await api('GET', `/api/issues/${id}`); } catch (e) { fail(e); return; }
  S.open = id; S.detail = d;
  go('#' + id, push);
  $('#drawer').hidden = false;
  renderDetail();
}
function hideDrawer() { $('#drawer').hidden = true; S.open = null; S.detail = null; }
function closeDrawer() {
  if (depth()) history.go(-depth()); // popstate hides the drawer
  else { hideDrawer(); history.replaceState(null, '', location.pathname); }
}
addEventListener('popstate', () => {
  const m = /^#(\d+)(\/rispondi)?$/.exec(location.hash);
  if (m) openIssue(m[1], false, !!m[2]);
  else if (location.hash === '#nuova') newIssue('todo', null, false);
  else hideDrawer();
});

async function patch(body) {
  const d = S.detail;
  try {
    await api('PATCH', `/api/issues/${d.id}`, { version: d.version, ...body });
    const fwd = d.column === 'proposed' && d.project && body.approve;
    await openIssue(d.id);
    refresh();
    if (fwd) toast(`Inoltrata a ${d.project}: la issue su GitHub arriva tra un paio di minuti`);
    return true;
  } catch (e) {
    fail(e);
    if (e.status === 409) await openIssue(d.id);
    return false;
  }
}

function renderDetail() {
  const d = S.detail;
  $('#d-id').textContent = `#${d.id}  ·  ${d.file}`;
  $('#d-dirty').textContent = d.history.uncommitted ? '· modifiche non ancora committate' : '';
  const body = $('#d-body');

  const title = h('h2', { class: 'd-title', id: 'd-title', title: 'Clicca per modificare' }, d.title);
  title.addEventListener('click', () => {
    const inp = h('input', { type: 'text', class: 'title-input', value: d.title, maxlength: 200 });
    const save = async () => { const v = inp.value.trim(); if (v && v !== d.title) await patch({ title: v }); else renderDetail(); };
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') { e.stopPropagation(); renderDetail(); } });
    inp.addEventListener('blur', save);
    title.replaceWith(inp); inp.focus();
  });

  // Only proposals sit in "Proposte"; nothing can be moved back into it.
  const colSel = h('select', { 'aria-label': 'Stato' },
    COLS.filter(([v]) => v !== 'proposed' || d.column === 'proposed').map(([v, n]) => h('option', { value: v }, n)));
  colSel.value = d.column;
  colSel.addEventListener('change', () => move(d, colSel.value, d.version));
  const prioSel = h('select', { 'aria-label': 'Priorità' }, PRIOS.map(([v, n]) => h('option', { value: v }, n)));
  prioSel.value = d.priority;
  prioSel.addEventListener('change', () => patch({ priority: prioSel.value }));

  const labIn = h('input', { type: 'text', placeholder: '+ etichetta', list: 'label-list', maxlength: 30 });
  const addLabel = () => {
    const v = labIn.value.trim().toLowerCase();
    if (v && !d.labels.includes(v)) patch({ labels: [...d.labels, v] });
  };
  labIn.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addLabel(); } });
  labIn.addEventListener('change', addLabel);
  const labels = h('div', { class: 'label-edit' },
    d.labels.map(l => labelChip(l, e => { e.stopPropagation(); patch({ labels: d.labels.filter(x => x !== l) }); })),
    labIn, h('datalist', { id: 'label-list' }, allLabels().filter(l => !d.labels.includes(l)).map(l => h('option', { value: l }))));

  let blocked = null;
  if (d.column === 'blocked') {
    blocked = h('input', { type: 'text', value: d.blockedOn, maxlength: 60, 'aria-label': 'Bloccata da' });
    blocked.addEventListener('change', () => { const v = blocked.value.trim(); if (v) patch({ blockedOn: v }); });
  }

  // Parent: one level only, so an issue with children can't get one and only top-level issues are offered.
  let parentEl;
  if (d.children.length) parentEl = h('span', { class: 'muted' }, 'Nessuno (ha sotto-issue)');
  else {
    parentEl = h('select', { 'aria-label': 'Padre' }, h('option', { value: '' }, 'Nessuno'),
      S.issues.filter(i => i.id !== d.id && !i.parent && (i.state === 'open' || i.id === d.parent))
        .map(i => h('option', { value: i.id }, `#${i.id} ${i.title}`)));
    parentEl.value = d.parent;
    parentEl.addEventListener('change', () => patch({ parent: parentEl.value }));
  }

  // Relations (issue 058): Related both sides (editable), the rest derived from the other issues' fields.
  const L = d.links;
  const relAdd = h('select', { 'aria-label': 'Aggiungi correlata' }, h('option', { value: '' }, '+ correlata'),
    S.issues.filter(i => i.id !== d.id && !d.relatedAll.includes(i.id) && i.state !== 'done').map(i => h('option', { value: i.id }, `#${i.id} ${i.title}`)));
  relAdd.addEventListener('change', () => { if (relAdd.value) patch({ related: [...d.relatedAll, relAdd.value] }); });
  const related = h('div', { class: 'links' }, linkChips(L.related, c => patch({ related: d.relatedAll.filter(x => x !== c.id) })), relAdd);
  const markDup = d.state === 'open' && h('button', { class: 'btn ghost', onclick: () => {
    const id = askIssue('Duplicato di quale issue? (numero, es. 032). Prima copia lì quello che serve: questa verrà chiusa.', d.id);
    if (id && confirm(`Chiudere #${d.id} come duplicato di #${id}?`)) patch({ duplicateOf: id });
  } }, 'Segna come duplicato di…');

  // Manual start of ops-auto on this issue (issue 067): only issues its selector would pick.
  const ast = autoState && autoState.status;
  const autoWhy = !autoState ? '' : autoState.pending ? 'richiesta già in attesa' : ast?.code === 'working' ? `già al lavoro su #${ast.current?.id}`
    : ast?.repo?.dirty ? 'modifiche non committate nel repo' : ast?.gates?.manualQuotaUntil ? 'quota settimanale esaurita' : '';
  const autoGo = d.pickable && h('button', { class: 'btn auto-go', disabled: !!autoWhy, title: autoWhy || 'La manutenzione automatica parte su questa issue entro un minuto', onclick: async e => {
    const b = e.currentTarget; b.disabled = true;
    try { await api('POST', '/api/auto/run', { issue: d.id }); toast(`Avvio richiesto su #${d.id}: parte entro un minuto`); refreshAuto(); }
    catch (err) { if (err.status !== 401) toast('Errore: ' + err.message, true); b.disabled = false; }
  } }, icon('play'), 'Lavora su questa issue');

  const props = h('div', { class: 'props' },
    h('span', { class: 'k' }, 'Stato'), h('div', null, colSel),
    blocked && [h('span', { class: 'k' }, 'Bloccata da'), h('div', null, blocked, /^issues?\s/i.test(d.blockedOn) && blockedChip(d))],
    d.notBefore && [h('span', { class: 'k' }, 'Non prima del'), h('div', null, notBeforeChip(d, true))],
    h('span', { class: 'k' }, 'Priorità'), h('div', null, prioSel),
    h('span', { class: 'k' }, 'Etichette'), labels,
    h('span', { class: 'k' }, 'Padre'), h('div', null, parentEl, d.parent && parentChip(S.issues.find(i => i.id === d.id) || d)),
    h('span', { class: 'k' }, 'Correlate'), related,
    L.blocks.length > 0 && [h('span', { class: 'k' }, 'Blocca'), h('div', { class: 'links' }, linkChips(L.blocks))],
    L.duplicateOf.length > 0 && [h('span', { class: 'k' }, 'Duplicato di'), h('div', { class: 'links' }, linkChips(L.duplicateOf))],
    L.duplicates.length > 0 && [h('span', { class: 'k' }, 'Duplicati'), h('div', { class: 'links' }, linkChips(L.duplicates))],
    markDup && [h('span', { class: 'k' }, ''), h('div', null, markDup)],
    autoGo && [h('span', { class: 'k' }, 'Automatico'), h('div', null, autoGo)],
    d.source && [h('span', { class: 'k' }, 'Proposta da'), h('div', null, sourceBadge(d))],
    d.project && [h('span', { class: 'k' }, 'Project'), h('div', null, projectBadge(d))],
    d.forward && [h('span', { class: 'k' }, 'Inoltrata'), forwardInfo(d.forward)],
    d.origin && [h('span', { class: 'k' }, 'Origine'), d.originUrl
      ? h('a', { class: 'origin', href: d.originUrl, title: 'Apri in Obsidian' }, d.origin)
      : h('span', { class: 'origin' }, d.origin)],
    d.rejectReason && [h('span', { class: 'k' }, 'Scartata perché'), h('span', null, d.rejectReason)],
    h('span', { class: 'k' }, 'Aperta'), h('span', null, d.opened || '—'),
    d.closed && [h('span', { class: 'k' }, 'Chiusa'), h('span', null, d.closed)]);

  // Description: rendered, checkboxes toggle their source line; "Modifica" swaps in a textarea.
  const descView = h('div', { class: 'md', html: d.desc ? md(d.desc) : '<p class="muted">Nessuna descrizione.</p>' });
  descView.addEventListener('change', e => {
    const n = e.target.dataset?.line;
    if (n == null) return;
    const lines = d.desc.split('\n');
    lines[+n] = lines[+n].replace(/\[([ xX])\]/, e.target.checked ? '[x]' : '[ ]');
    patch({ desc: lines.join('\n') });
  });
  const descBox = h('div', null, descView);
  const editBtn = h('button', { class: 'btn ghost', onclick: () => {
    const ta = h('textarea', { rows: Math.min(30, Math.max(8, d.desc.split('\n').length + 2)) });
    ta.value = d.desc;
    const saveBtn = h('button', { class: 'btn primary', onclick: async () => {
      saveBtn.disabled = true;
      if (!await patch({ desc: ta.value })) saveBtn.disabled = false;
    } }, 'Salva');
    descBox.replaceChildren(ta, h('div', { class: 'edit-actions' }, h('button', { class: 'btn', onclick: () => renderDetail() }, 'Annulla'), saveBtn));
    editBtn.hidden = true; ta.focus();
  } }, 'Modifica');

  const subs = d.parent ? null : [
    h('div', { class: 'section-h' }, `Sotto-issue (${d.children.filter(c => c.state === 'done').length}/${d.children.length})`,
      h('button', { class: 'btn ghost', onclick: () => newIssue('todo', d) }, '+ Sotto-issue')),
    d.children.length
      ? h('ul', { class: 'children' }, d.children.map(c => h('li', { tabindex: 0, onclick: () => openIssue(c.id),
        onkeydown: e => { if (e.key === 'Enter') openIssue(c.id); } }, statusIcon(c.column), h('span', { class: 'muted' }, '#' + c.id), h('span', null, c.title))))
      : h('p', { class: 'muted' }, 'Nessuna sotto-issue.')];

  const comments = d.commentList.map(c => h('div', { class: 'comment' },
    h('div', { class: 'comment-h' }, h('b', null, c.author), c.date),
    h('div', { class: 'md', html: md(c.text) })));
  const imgUrl = n => `/api/issues/${d.id}/images/${encodeURIComponent(n)}`;
  const gallery = d.images?.length ? [h('div', { class: 'section-h' }, `Immagini (${d.images.length})`),
    h('div', { class: 'gallery' }, d.images.map(n => h('a', { class: 'shot', href: imgUrl(n), target: '_blank', rel: 'noopener' },
      h('img', { src: imgUrl(n), alt: n, loading: 'lazy' }), h('span', null, n))))] : [];
  const cIn = h('textarea', { rows: 3, placeholder: 'Scrivi un commento… (Ctrl+Invio per inviare)' });
  const cBtn = h('button', { class: 'btn primary', onclick: async () => {
    if (!cIn.value.trim()) return;
    cBtn.disabled = true;
    if (await patch({ comment: cIn.value })) toast('Commento aggiunto'); else cBtn.disabled = false;
  } }, 'Commenta');
  cIn.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) cBtn.click(); });

  const hist = d.history.commits.length
    ? h('ul', { class: 'hist' }, d.history.commits.map(c => h('li', null, h('code', null, c.hash), h('span', null, c.subject),
      h('span', { class: 'when', tip: new Date(c.date).toLocaleString('it-IT') }, relTime(c.date)))))
    : h('p', { class: 'muted' }, 'Nessun commit ancora.');

  // A proposal was not written by the owner (second brain: from untrusted material; system: ops-suggest):
  // it becomes work for Claude only once approved here. Reason/note feed the next generations (issue 026).
  let proposal = null;
  if (d.column === 'proposed') {
    const note = h('input', { type: 'text', maxlength: 1000, placeholder: 'Nota o motivo (facoltativo)', 'aria-label': 'Nota' });
    const [chips, reason] = reasonChips();
    const decide = async (body, btn) => { btn.disabled = true; if (!await patch(body)) btn.disabled = false; };
    if (d.labels.includes('question')) {
      // Domanda del second brain (issue 294): si risponde qui, la risposta va al brain; non diventa lavoro.
      const ans = h('textarea', { rows: 3, maxlength: 4000, placeholder: 'La tua risposta', 'aria-label': 'Risposta' });
      proposal = h('div', { class: 'proposal' },
        h('p', null, h('b', null, 'Domanda del second brain. '), 'Rispondi qui: il brain riprende la nota con la tua risposta. Non diventa lavoro per Claude.'),
        ans,
        h('div', { class: 'edit-actions' },
          h('button', { class: 'btn', onclick: e => decide({ reject: { reason: '', note: note.value } }, e.currentTarget) }, 'Scarta'),
          h('button', { class: 'btn primary', onclick: e => { if (!ans.value.trim()) return toast('Scrivi la risposta', true); decide({ answer: ans.value.trim() }, e.currentTarget); } }, 'Rispondi')));
    } else
    proposal = h('div', { class: 'proposal' },
      h('p', null, h('b', null, (ENTRIES[d.entry] || ENTRIES.mail).warn[0]), (ENTRIES[d.entry] || ENTRIES.mail).warn[1]),
      L.possibleDuplicate.length > 0 && h('div', { class: 'possible-dup' }, h('b', null, 'Possibile duplicato di '), linkChips(L.possibleDuplicate)),
      note,
      h('p', { class: 'muted reasons-h' }, 'Se scarti, perché?'), chips,
      h('div', { class: 'edit-actions' },
        L.possibleDuplicate.length > 0 && h('button', { class: 'btn', title: `Scartata come già coperta da #${L.possibleDuplicate[0].id}`,
          onclick: e => decide({ duplicateOf: L.possibleDuplicate[0].id, note: note.value }, e.currentTarget) }, 'Scarta come duplicato'),
        h('button', { class: 'btn', onclick: e => decide({ reject: { reason: reason(), note: note.value } }, e.currentTarget) }, 'Scarta'),
        h('button', { class: 'btn', title: 'Diventa una issue in Backlog: nessuno ci lavora finché non la sposti',
          onclick: e => decide({ approve: { status: 'backlog', note: note.value } }, e.currentTarget) }, 'Approva in backlog'),
        h('button', { class: 'btn primary', title: 'Diventa una issue Da fare: la manutenzione e sviluppo automatico la sviluppa',
          onclick: e => decide({ approve: { status: 'todo', note: note.value } }, e.currentTarget) }, 'Approva')));
  }

  // Stale backlog (issue 063): decide with one tap. Claude never takes an issue out of Backlog by itself.
  let stale = null;
  if (d.stale) {
    const note = h('input', { type: 'text', maxlength: 1000, placeholder: 'Nota o motivo (facoltativo)', 'aria-label': 'Nota' });
    const [chips, reason] = reasonChips();
    const decide = async (body, btn) => { btn.disabled = true; if (!await patch({ backlog: body })) btn.disabled = false; };
    stale = h('div', { class: 'proposal' },
      h('p', null, h('b', null, `Ferma in Backlog da ${d.stale} giorni. `), 'Nessuno ci lavora finché resta qui: decidi se farla, tenerla ancora o scartarla.'),
      note,
      h('p', { class: 'muted reasons-h' }, 'Se scarti, perché?'), chips,
      h('div', { class: 'edit-actions' },
        h('button', { class: 'btn', onclick: e => decide({ action: 'reject', reason: reason(), note: note.value }, e.currentTarget) }, 'Scarta'),
        h('button', { class: 'btn', title: 'Resta in Backlog: il conteggio dei giorni riparte da oggi',
          onclick: e => decide({ action: 'keep', note: note.value }, e.currentTarget) }, 'Tieni in backlog'),
        h('button', { class: 'btn primary', title: 'Diventa Da fare: la manutenzione e sviluppo automatico la sviluppa',
          onclick: e => decide({ action: 'todo', note: note.value }, e.currentTarget) }, 'Sposta in To do')));
  }

  // Rispondi e sblocca (issue 173): one box per unticked (HITL) step, one PATCH: comment + ticks + unblock.
  let reply = null;
  const waitsOnUser = /^user\b/i.test(d.blockedOn || '');
  if (d.state === 'open' && (d.hitl.length || waitsOnUser)) {
    const open = h('button', { class: 'btn primary', onclick: () => { reply.replaceChildren(form()); } }, 'Rispondi');
    reply = h('div', { class: 'proposal' }, h('p', null, h('b', null, d.hitl.length ? 'Aspetta una tua risposta. ' : 'Aspetta te. '),
      'Un solo invio: commento, passi spuntati e issue sbloccata.'), h('div', { class: 'edit-actions' }, open));
    const form = () => {
      const rows = (d.hitl.length ? d.hitl : [{ line: null, text: 'Risposta' }]).map(s => {
        const kind = h('select', { 'aria-label': 'Esito' },
          h('option', { value: 'skip' }, 'Non ancora'), h('option', { value: 'answer' }, 'Rispondi'),
          s.line !== null && h('option', { value: 'done' }, 'Fatto'));
        const ta = h('textarea', { rows: 2, placeholder: 'Risposta o nota (facoltativa se «Fatto»)' });
        if (s.line === null) kind.value = 'answer';
        return { s, kind, ta, el: h('div', { class: 'reply-step' }, h('div', { class: 'reply-h' }, s.text), kind, ta) };
      });
      const send = h('button', { class: 'btn primary', onclick: async () => {
        const answers = rows.filter(r => r.kind.value !== 'skip').map(r => ({ line: r.s.line, text: r.s.text, kind: r.kind.value, note: r.ta.value.trim() }));
        if (!answers.length) return toast('Scegli «Rispondi» o «Fatto» per almeno un passo', true);
        if (answers.some(a => a.kind === 'answer' && !a.note)) return toast('Scrivi la risposta', true);
        const answered = new Set(answers.map(a => a.line));
        const missing = d.hitl.findIndex(x => !answered.has(x.line));
        const unblock = !d.hitl.length || missing !== 0;
        send.disabled = true;
        if (await patch({ answers })) toast(unblock && waitsOnUser ? 'Inviato: issue sbloccata' : unblock ? 'Inviato' : `Inviato, resta bloccata: manca il passo ${missing + 1}`);
        else send.disabled = false;
      } }, 'Invia');
      return h('div', null, ...rows.map(r => r.el), h('div', { class: 'edit-actions' }, h('button', { class: 'btn', onclick: () => renderDetail() }, 'Annulla'), send));
    };
  }

  // Shape rules (issues/README.md, issue 034): ops-auto can't see work in an issue shaped like this.
  const problems = d.problems?.length && h('div', { class: 'proposal' },
    h('p', null, h('b', null, 'Forma da correggere. '), 'Così la manutenzione e sviluppo automatico non vede il lavoro di questa issue:'),
    h('ul', null, d.problems.map(t => h('li', null, t))));

  body.replaceChildren(title, proposal || '', stale || '', reply || '', problems || '', props,
    h('div', { class: 'section-h' }, 'Descrizione', editBtn), descBox,
    ...(subs || []), ...gallery,
    h('div', { class: 'section-h' }, `Commenti (${d.commentList.length})`), ...comments, cIn, h('div', { class: 'edit-actions' }, cBtn),
    h('div', { class: 'section-h' }, 'Cronologia (git)'), hist);
  if (S.wantReply) { S.wantReply = false; reply?.querySelector('button')?.click(); }
}

// ---------- new issue ----------

function newIssue(col = 'todo', parent = null, push = true) {
  S.open = null; S.detail = null;
  go('#nuova', push);
  const title = h('input', { type: 'text', class: 'title-input', placeholder: 'Titolo', maxlength: 200, required: true });
  const colSel = h('select', { 'aria-label': 'Stato' }, COLS.filter(([v]) => v !== 'done').map(([v, n]) => h('option', { value: v }, n)));
  colSel.value = col === 'done' ? 'todo' : col;
  const prioSel = h('select', { 'aria-label': 'Priorità' }, PRIOS.map(([v, n]) => h('option', { value: v }, n)));
  prioSel.value = 'none';
  const labIn = h('input', { type: 'text', placeholder: 'etichette, separate da virgola', list: 'label-list-new' });
  const desc = h('textarea', { rows: 12, placeholder: 'Descrizione (markdown). Es.:\n\n## To do\n- [ ] primo passo' });
  const create = h('button', { class: 'btn primary', type: 'submit' }, 'Crea issue');
  const form = h('form', { class: 'new-form' },
    parent && h('p', { class: 'muted small' }, `Sotto-issue di #${parent.id} ${parent.title}`), title,
    h('div', { class: 'row' }, colSel, prioSel, labIn,
      h('datalist', { id: 'label-list-new' }, allLabels().map(l => h('option', { value: l })))),
    desc, h('div', { class: 'edit-actions' }, create));
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (!title.value.trim()) return;
    const body = {
      title: title.value.trim(), desc: desc.value, column: colSel.value, priority: prioSel.value,
      labels: labIn.value.split(',').map(s => s.trim().toLowerCase()).filter(Boolean),
      ...(parent ? { parent: parent.id } : {}),
    };
    if (body.column === 'blocked') {
      const w = prompt('Bloccata da cosa? (user, hardware, …)', 'user');
      if (!w || !w.trim()) return;
      body.blockedOn = w.trim();
    }
    create.disabled = true;
    try {
      const i = await api('POST', '/api/issues', body);
      toast(`Creata #${i.id}`);
      await refresh();
      openIssue(i.id, false);
    } catch (err) { fail(err); create.disabled = false; }
  });
  $('#d-id').textContent = parent ? 'Nuova sotto-issue' : 'Nuova issue';
  $('#d-dirty').textContent = '';
  $('#d-body').replaceChildren(form);
  $('#drawer').hidden = false;
  title.focus();
}

// ---------- login / boot ----------

function showLogin() {
  if (!$('#setup').hidden) return;
  $('#app').hidden = true; $('#drawer').hidden = true; $('#login').hidden = false; $('#login-pw').focus();
}
function showApp() { $('#login').hidden = true; $('#setup').hidden = true; $('#app').hidden = false; }

// One-time setup link from `tracker-passwd --link`: #setup=<token> (a fragment, so it never reaches logs).
const setupToken = (/^#setup=([A-Za-z0-9_-]{20,200})$/.exec(location.hash) || [])[1];
if (setupToken) {
  history.replaceState(null, '', location.pathname);
  $('#setup').hidden = false;
  $('#setup-form').addEventListener('submit', async e => {
    e.preventDefault();
    const err = $('#setup-err');
    err.textContent = '';
    if ($('#setup-pw').value !== $('#setup-pw2').value) { err.textContent = 'Le due password non coincidono'; return; }
    try {
      await api('POST', '/api/setup', { token: setupToken, password: $('#setup-pw').value });
      $('#setup-pw').value = $('#setup-pw2').value = '';
      $('#setup').hidden = true;
      toast('Password impostata');
      await refresh();
    } catch (ex) { err.textContent = ex.message; }
  });
}

$('#login-form').addEventListener('submit', async e => {
  e.preventDefault();
  $('#login-err').textContent = '';
  try {
    await api('POST', '/api/login', { password: $('#login-pw').value });
    $('#login-pw').value = '';
    // Pages that send here for the login (fixed list, no open redirect).
    const next = new URLSearchParams(location.search).get('next');
    if (['phone-apps.html', 'settings.html', 'mail.html', 'auto.html', 'queue.html', 'projects.html', 'jobs.html', 'recent.html', 'domande.html'].includes(next)) { location.href = '/' + next; return; }
    await refresh();
    { const m = /^#(\d+)(\/rispondi)?$/.exec(location.hash); if (m) openIssue(m[1], false, !!m[2]); }
  } catch (err) { $('#login-err').textContent = err.message; }
});
// Header (issue 505): icons are inline SVG, always drawn; «Menu» and «Aiuto» open one panel at a time.
for (const [id, ic] of [['recent-link', 'history'], ['domande-link', 'help'], ['projects-link', 'folder'], ['filoni-link', 'route']]) document.getElementById(id).querySelector('.ico').replaceWith(icon(ic));
$('#menu-btn').prepend(icon('menu')); $('#new').prepend(icon('plus')); $('#help-btn').prepend(icon('help'));
function panel(btn, box, on) { const open = on ?? box.hidden; box.hidden = !open; btn.setAttribute('aria-expanded', String(open)); }
function closePanels() { panel($('#menu-btn'), $('#menu-panel'), false); panel($('#help-btn'), $('#help-panel'), false); }
$('#menu-btn').addEventListener('click', e => { e.stopPropagation(); const o = $('#menu-panel').hidden; closePanels(); panel($('#menu-btn'), $('#menu-panel'), o); });
$('#help-btn').addEventListener('click', e => { e.stopPropagation(); const o = $('#help-panel').hidden; closePanels(); panel($('#help-btn'), $('#help-panel'), o); });
document.addEventListener('click', e => { if (!e.target.closest('#menu-panel, #help-panel')) closePanels(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closePanels(); });
$('#logout').addEventListener('click', async () => { try { await api('POST', '/api/logout'); } catch { /* ignore */ } showLogin(); });
$('#new').addEventListener('click', () => newIssue(MOBILE.matches ? S.tab : 'todo'));
$('#q').addEventListener('input', e => { S.q = e.target.value.trim(); renderBoard(); });
$('#f-prio').addEventListener('change', e => { S.prio = e.target.value; syncClear(); renderBoard(); });
$('#f-label').addEventListener('change', e => { S.label = e.target.value; syncClear(); renderBoard(); });
for (const b of document.querySelectorAll('[data-clear]')) b.addEventListener('click', () => {
  const id = b.dataset.clear;
  S[CLEAR[id]] = ''; $(`#${id}`).value = ''; syncClear(); renderBoard();
});
$('#f-stale').addEventListener('click', () => {
  S.stale = !S.stale;
  if (S.stale) { S.tab = 'backlog'; localSet('tab', S.tab); }
  renderFilters(); renderBoard();
});
$('#f-children').addEventListener('click', () => {
  S.hideChildren = !S.hideChildren; localSet('hideChildren', S.hideChildren ? '1' : '');
  renderFilters(); renderBoard();
});
$('#f-project').addEventListener('change', e => { S.project = e.target.value; renderBoard(); });
$('#f-entry').addEventListener('change', e => { S.entry = e.target.value; renderBoard(); });
$('#f-toggle').addEventListener('click', () => { S.filtersOpen = !S.filtersOpen; localSet('filtersOpen', S.filtersOpen ? '1' : ''); syncFilterToggle(); });
$('#f-reset').addEventListener('click', () => {
  S.prio = S.label = S.entry = S.project = ''; S.stale = S.hideChildren = false; localSet('hideChildren', '');
  renderFilters(); renderBoard();
});
$('#drawer').addEventListener('click', e => { if (e.target.closest('[data-close]')) closeDrawer(); });
MOBILE.addEventListener('change', renderBoard);

document.addEventListener('keydown', e => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
  if (e.key === 'Escape' && !$('#drawer').hidden) { if (typing) document.activeElement.blur(); else closeDrawer(); return; }
  if (typing || e.ctrlKey || e.metaKey || e.altKey || $('#app').hidden) return;
  if (e.key === 'c' && $('#drawer').hidden) { e.preventDefault(); newIssue(MOBILE.matches ? S.tab : 'todo'); }
  if (e.key === '/') { e.preventDefault(); $('#q').focus(); }
});

// Claude edits the same files: pick up outside changes when the page is visible.
setInterval(() => { if (!document.hidden && !$('#app').hidden) refresh(); }, 30000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('#app').hidden) refresh(); });

refresh().then(() => { const m = /^#(\d+)(\/rispondi)?$/.exec(location.hash); if (!$('#app').hidden && m) openIssue(m[1], false, !!m[2]); if (!$("#app").hidden && location.hash === "#aiuto") panel($("#help-btn"), $("#help-panel"), true); });
