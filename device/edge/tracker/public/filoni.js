// Filoni (issue 692; contract docs/filoni.md «Tracker: page Filoni»): the owner's threads from filoni.json (brain-filoni).
// Layout: a list of dense rows grouped by direzione (sub-filoni indented under their parent, archived collapsed) and,
// beside it on a wide screen, one pane: «Cosa ti aspetta» (what needs a look, next steps of every filone, tasks without
// a filone) or the open filone (#<id>): header, Apri (new session) / Riprendi (the last one, named), next steps, and the
// timeline newest first, one line per node, detail on tap, the lineage of sessions drawn as a thread on the rail.
// On a phone the list and the filone are two screens. Every text comes from the vault: textContent only, never HTML.
'use strict';
const $ = s => document.querySelector(s);
const fresh = $('#fl-fresh'), listBox = $('#fl-list'), overBox = $('#fl-over'), detBox = $('#fl-detail'), msg = $('#fl-msg'), q = $('#fl-q');
const ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const AMBIENTI = { 'vscode-claude': 'VS Code con Claude', vscode: 'VS Code', 'terminale-claude': 'terminale con Claude' };
const DIREZIONI = ['lavoro', 'studio', 'personale', 'server'];
const MESI = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
const wide = matchMedia('(min-width: 1024px)');

function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
const str = x => typeof x === 'string' ? x : typeof x === 'number' ? String(x) : '';
const arr = x => Array.isArray(x) ? x : [];
const num = x => Number.isFinite(x) && x > 0 ? x : 0;
const obj = x => x && typeof x === 'object' && !Array.isArray(x) ? x : null;
// The filone:// handler lives on the PC (device/pc/filone): on a phone «Apri» and «Riprendi» are shown disabled.
const isPhone = () => /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || matchMedia('(hover: none) and (pointer: coarse)').matches;
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const dirClass = d => 'd-' + (DIREZIONI.includes(d) ? d : 'altro');
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : s;

// «2026-11-24T18:40» → «24 nov 18:40» (year only when not this year); anything else is shown as written.
function fmtDate(s, withTime = true) {
  const m = /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d))?/.exec(str(s));
  if (!m || +m[2] < 1 || +m[2] > 12) return str(s);
  const y = +m[1] === new Date().getFullYear() ? '' : ' ' + m[1];
  return `${+m[3]} ${MESI[+m[2] - 1]}${y}${withTime && m[4] ? ` ${m[4]}:${m[5]}` : ''}`;
}
// «fino al 29 nov», «fino all'8 dic»
const until = s => { const d = fmtDate(s, false); return (/^(8|11) /.test(d) ? 'fino all\'' : 'fino al ') + d; };
// Days from today to a YYYY-MM-DD date (null if none).
function daysTo(s) {
  const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(str(s)); if (!m) return null;
  const t = new Date(); t.setHours(0, 0, 0, 0);
  return Math.round((new Date(+m[1], +m[2] - 1, +m[3]) - t) / 86400000);
}
function ago(min) {
  if (min < 1) return 'adesso';
  if (min < 120) return `${min} min fa`;
  if (min < 2880) return `${Math.floor(min / 60)} ore fa`;
  return `${Math.floor(min / 1440)} giorni fa`;
}

async function api(url, opts) {
  const r = await fetch(url, { credentials: 'same-origin', ...opts });
  if (r.status === 401) { location.href = '/?next=filoni.html'; throw new Error('login'); }
  return { r, j: await r.json().catch(() => ({})) };
}

// Freshness of the export (never pretend it is fresh): missing file, unreadable file, older than 15 min, Radicale, note problems.
// Problems go full width above the panes; the quiet «Aggiornato …» line sits in the list's head (renderList).
function showFresh(d) {
  fresh.replaceChildren();
  const box = (tone, ic, title, text) => { const b = el('div', 'fl-alert ' + tone); b.append(icon(ic)); const t = el('div'); t.append(el('b', null, title)); if (text) t.append(el('span', null, ' ' + text)); b.append(t); fresh.append(b); };
  if (d.missing) {
    box('bad', 'alert', d.invalid ? 'Dati dei filoni illeggibili.' : 'Nessun dato dei filoni.',
      d.invalid ? 'Il file dell\'export (filoni.json) non è valido: brain-filoni lo riscrive al prossimo giro.' : 'L\'export (brain-filoni) non ha ancora scritto filoni.json: compare dopo il primo smistamento del second brain.');
    return;
  }
  if (d.stale) box('warn', 'clock', d.eta_min == null ? 'Data dei dati sconosciuta.' : `Dati di ${ago(d.eta_min).replace(/ fa$/, '')} fa.`,
    'L\'export dei filoni non si aggiorna: quello che vedi può essere vecchio.');
  if (d.radicale === false) box('warn', 'calendar', 'Task non aggiornati.', 'Il calendario (Radicale) non si leggeva: i task vengono dall\'export precedente.');
  const errs = arr(d.errori).map(str).filter(Boolean);
  if (errs.length) {
    const det = el('details', 'fl-errs');
    det.append(el('summary', null, plural(errs.length, 'problema nelle note dei filoni', 'problemi nelle note dei filoni')));
    const ul = el('ul'); for (const e of errs) ul.append(el('li', null, e)); det.append(ul);
    fresh.append(det);
  }
}

// ---------- list ----------
// A counter: icon + number, the words for screen readers and as tooltip.
function counter(n, cls, ic, words) {
  const s = el('span', 'fl-n ' + cls); s.title = words; s.append(icon(ic), el('span', 'fl-nv', String(n)), el('span', 'vh', ' ' + words));
  return s;
}
function counters(f) {
  const c = obj(f.conteggi) || {}, box = el('span', 'fl-counts');
  if (num(c.sessioni_in_errore)) box.append(counter(c.sessioni_in_errore, 'n-bad', 'alert', plural(c.sessioni_in_errore, 'sessione senza riassunto', 'sessioni senza riassunto')));
  if (num(c.mail_nuove)) box.append(counter(c.mail_nuove, 'n-mail', 'mail', plural(c.mail_nuove, 'mail nuova', 'mail nuove')));
  if (num(c.task_aperti)) box.append(counter(c.task_aperti, 'n-task', 'plan', plural(c.task_aperti, 'task aperto', 'task aperti')));
  return box;
}
const live = u => str(u?.stato_riassunto) === 'in corso';
// The one line under a filone's name: its last session (date + one-liner), else its last activity.
function lastLine(f) {
  const u = obj(f.ultima_sessione), p = el('span', 'fl-last');
  if (u) {
    if (live(u)) p.append(el('span', 'fl-live', 'sessione in corso'));
    else p.append(el('span', 'fl-when', fmtDate(u.fine, false)));
    const one = str(u.riassunto) || (str(u.stato_riassunto).startsWith('errore') ? 'riassunto non riuscito' : live(u) ? '' : 'senza riassunto');
    if (one) p.append(el('span', 'fl-one', one));
  } else {
    if (str(f.ultima_attivita)) p.append(el('span', 'fl-when', fmtDate(f.ultima_attivita, false)));
    p.append(el('span', 'fl-one muted', 'nessuna sessione ancora'));
  }
  return p;
}
function item(f, sub) {
  const a = el('a', 'fl-item' + (sub ? ' sub' : '') + (f.stato === 'in pausa' ? ' pausa' : '') + (f.stato === 'archiviato' ? ' arch' : ''));
  a.href = '#' + f.id; a.dataset.id = f.id;
  a.append(el('span', 'fl-mark ' + dirClass(f.direzione)));
  const t = el('span', 'fl-it'), name = el('span', 'fl-name');
  name.append(el('span', 'fl-nm', str(f.nome) || f.id));
  if (f.stato === 'in pausa') name.append(el('span', 'fl-tag warn', 'in pausa'));
  else if (str(f.fine) && f.stato !== 'archiviato') name.append(el('span', 'fl-tag', until(f.fine)));
  t.append(name, lastLine(f));
  a.append(t, counters(f));
  return a;
}
let lastList = null;
function matches(f, words) {
  if (!words.length) return true;
  const hay = [f.nome, f.id, f.direzione, ...arr(f.parole_chiave), ...arr(f.persone), obj(f.ultima_sessione)?.riassunto].map(str).join(' ').toLowerCase();
  return words.every(w => hay.includes(w));
}
function renderList(d) {
  lastList = d;
  const wasOpen = !!listBox.querySelector('.fl-arch')?.open; // the minute refresh keeps the archive as the owner left it
  const focusId = document.activeElement?.closest?.('.fl-item')?.dataset.id;
  listBox.replaceChildren();
  if (d.missing) return;
  const words = q.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const all = arr(d.filoni).filter(f => obj(f) && ID_RE.test(f.id));
  const byDate = (a, b) => str(b.ultima_attivita).localeCompare(str(a.ultima_attivita)) || str(a.nome).localeCompare(str(b.nome));
  const active = all.filter(f => f.stato !== 'archiviato').sort(byDate), gone = all.filter(f => f.stato === 'archiviato').sort(byDate);
  const activeIds = new Set(active.map(f => f.id));
  const isSub = f => f.parent && f.parent !== f.id && activeIds.has(f.parent);
  const head = el('div', 'fl-lhead');
  head.append(el('h2', 'fl-h', `Attivi · ${active.length}`));
  if (!d.stale && d.eta_min != null) head.append(el('span', 'fl-upd', `Aggiornato ${ago(d.eta_min)}`));
  listBox.append(head);
  // Groups by direzione (fixed order, then any other value); a sub-filone sits under its parent, one whose parent is archived or unknown stands on its own.
  const tops = active.filter(f => !isSub(f));
  const keys = [...DIREZIONI, ...[...new Set(tops.map(f => str(f.direzione)))].filter(k => !DIREZIONI.includes(k)).sort()];
  let shown = 0;
  for (const k of keys) {
    const rows = [];
    for (const f of tops.filter(f => str(f.direzione) === k)) {
      const kids = active.filter(x => isSub(x) && x.parent === f.id);
      const pOk = matches(f, words), ks = kids.filter(x => pOk || matches(x, words));
      if (!pOk && !ks.length) continue;
      rows.push(item(f, false));
      if (ks.length) { const g = el('div', 'fl-subs'); for (const x of ks) g.append(item(x, true)); rows.push(g); }
    }
    if (!rows.length) continue;
    const sec = el('section', 'fl-group ' + dirClass(k));
    sec.append(el('h3', 'fl-gh', cap(k) || 'Senza direzione'), ...rows);
    listBox.append(sec); shown++;
  }
  if (!active.length) listBox.append(el('p', 'muted fl-empty', 'Nessun filone attivo. Un filone nasce da una nota hub nel vault (docs/filoni.md).'));
  else if (!shown) listBox.append(el('p', 'muted fl-empty', `Nessun filone attivo per «${q.value.trim()}».`));
  const g2 = gone.filter(f => matches(f, words));
  if (g2.length) {
    const det = el('details', 'fl-arch'); det.open = wasOpen || (words.length > 0 && !shown);
    const sm = el('summary', 'fl-h'); sm.append(icon('chevron'), el('span', null, `Archiviati · ${g2.length}`)); det.append(sm);
    for (const f of g2) det.append(item(f, false));
    listBox.append(det);
  }
  markCurrent();
  if (focusId) listBox.querySelector(`.fl-item[data-id="${focusId}"]`)?.focus({ preventScroll: true });
}
function markCurrent() {
  for (const a of listBox.querySelectorAll('.fl-item')) {
    if (a.dataset.id === view) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
}

// ---------- «Cosa ti aspetta»: what needs a look, next steps of every filone, tasks without a filone ----------
function dueSpan(s) {
  if (!str(s)) return null;
  const n = daysTo(s), sp = el('span', 'fl-due', n == null ? 'entro ' + fmtDate(s) : n < 0 ? 'scaduto il ' + fmtDate(s, false) : n === 0 ? 'oggi' : n === 1 ? 'domani' : 'entro ' + fmtDate(s, false));
  if (n != null && n < 0) sp.classList.add('bad'); else if (n != null && n <= 2) sp.classList.add('warn');
  return sp;
}
function taskLine(t, filone) {
  const li = el('li', 'fl-task');
  const main = el('span', 'fl-tt', str(t.titolo) || '(senza titolo)');
  li.append(main);
  const meta = el('span', 'fl-tmeta');
  const due = dueSpan(t.scadenza); if (due) meta.append(due);
  if (filone) { const a = el('a', 'fl-tf'); a.href = '#' + filone.id; a.append(el('span', 'fl-mark ' + dirClass(filone.direzione)), el('span', null, str(filone.nome) || filone.id)); meta.append(a); }
  if (meta.childNodes.length) li.append(meta);
  return li;
}
const byDue = (a, b) => (str(a.t.scadenza) || '9999').localeCompare(str(b.t.scadenza) || '9999');
function renderOver(d) {
  overBox.replaceChildren();
  if (d.missing) return;
  const all = arr(d.filoni).filter(f => obj(f) && ID_RE.test(f.id) && f.stato !== 'archiviato');
  overBox.append(el('h2', 'fl-ph', 'Cosa ti aspetta'));
  // Needs a look: new mails, sessions whose summary failed, sessions running now.
  const look = [];
  for (const f of all) {
    const c = obj(f.conteggi) || {}, why = [];
    if (num(c.mail_nuove)) why.push([plural(c.mail_nuove, 'mail nuova', 'mail nuove'), 'n-mail', 'mail']);
    if (num(c.sessioni_in_errore)) why.push([plural(c.sessioni_in_errore, 'sessione senza riassunto', 'sessioni senza riassunto'), 'n-bad', 'alert']);
    if (live(obj(f.ultima_sessione))) why.push(['sessione in corso', 'n-live', 'run']);
    if (why.length) look.push([f, why]);
  }
  if (look.length) {
    const s = el('section', 'fl-block fl-look');
    s.append(el('h3', 'fl-h', 'Da guardare'));
    const ul = el('ul', 'fl-rows');
    for (const [f, why] of look) {
      const li = el('li'), a = el('a', 'fl-lk'); a.href = '#' + f.id;
      a.append(el('span', 'fl-mark ' + dirClass(f.direzione)), el('span', 'fl-lkn', str(f.nome) || f.id));
      const w = el('span', 'fl-lkw'); for (const [t, cls, ic] of why) { const b = el('span', 'fl-why ' + cls); b.append(icon(ic), el('span', null, t)); w.append(b); }
      a.append(w); li.append(a); ul.append(li);
    }
    s.append(ul); overBox.append(s);
  }
  const tasks = all.flatMap(f => arr(f.task).filter(obj).map(t => ({ t, f }))).sort(byDue);
  const s2 = el('section', 'fl-block');
  s2.append(el('h3', 'fl-h', `Prossimi passi · ${tasks.length}`));
  if (tasks.length) { const ul = el('ul', 'fl-tasks'); for (const { t, f } of tasks) ul.append(taskLine(t, f)); s2.append(ul); }
  else s2.append(el('p', 'muted small', 'Nessun task aperto nei filoni.'));
  overBox.append(s2);
  const sf = arr(d.senza_filone).filter(obj).map(t => ({ t })).sort(byDue);
  if (sf.length) {
    const s = el('section', 'fl-block fl-loose');
    s.append(el('h3', 'fl-h', `Senza filone · ${sf.length}`));
    const ul = el('ul', 'fl-tasks'); for (const { t } of sf) ul.append(taskLine(t)); s.append(ul);
    s.append(el('p', 'muted small', 'Task nati da mail che non appartengono a nessun filone. Chiedi al second brain di promuoverne uno a filone, se serve.'));
    overBox.append(s);
  }
}

// ---------- one filone ----------
const short = id => '#' + str(id).slice(0, 8);
const LINK_LABEL = { riprende: 'riprende', continua: 'continua', innescata_da: 'innescata da', altro_filone: 'anche in' };
const BACK_LABEL = { riprende: 'ripresa da', continua: 'continuata da', innescata_da: 'ha innescato' };
// A link target: a session id (also a short prefix), a mail (path, wiki-link or file name) or, for altro_filone, a filone id.
function findNode(nodes, verso) {
  const v = str(verso).trim();
  if (!v) return -1;
  let i = nodes.findIndex(n => str(n.id) === v);
  if (i >= 0) return i;
  if (/^[0-9a-f-]{6,}$/i.test(v)) { i = nodes.findIndex(n => n.tipo === 'sessione' && str(n.id).startsWith(v)); if (i >= 0) return i; }
  const base = v.replace(/^\[\[|\]\]$/g, '').split('|')[0].split('/').pop().replace(/\.md$/, '');
  return nodes.findIndex(n => n.tipo === 'mail' && (str(n.id) === base || str(n.percorso).split('/').pop() === base + '.md'));
}
function jumpTo(i) {
  const li = detBox.querySelector(`.fl-node[data-i="${i}"]`);
  if (!li) return;
  setOpen(li, true);
  li.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'center' });
  li.classList.remove('flash'); void li.offsetWidth; li.classList.add('flash');
  li.querySelector('.fl-row').focus({ preventScroll: true });
}
function setOpen(li, open) {
  const b = li.querySelector('.fl-row'), p = li.querySelector('.fl-det');
  b.setAttribute('aria-expanded', String(open)); p.hidden = !open;
}
function nodeIcon(n) {
  if (n.tipo === 'sessione') return str(n.dettaglio?.stato_riassunto).startsWith('errore') ? 'alert' : 'run';
  return n.tipo === 'mail' ? 'mail' : 'note';
}
function listBlock(box, title, items) {
  const xs = arr(items).map(str).filter(Boolean);
  if (!xs.length) return;
  box.append(el('h4', null, title));
  const ul = el('ul'); for (const x of xs) ul.append(el('li', null, x)); box.append(ul);
}
function textBlock(box, title, text) { if (!str(text)) return; box.append(el('h4', null, title), el('p', null, str(text))); }
function nodeDetail(n) {
  const box = el('div', 'fl-det'); box.hidden = true;
  const d = obj(n.dettaglio) || {};
  if (n.tipo === 'sessione') {
    const st = str(d.stato_riassunto);
    if (st.startsWith('errore')) box.append(el('p', 'fl-err', 'Riassunto non riuscito: ' + st.replace(/^errore:?\s*/, '')));
    else if (st === 'in corso') box.append(el('p', 'muted', 'Sessione in corso: il riassunto arriva alla fine.'));
    textBlock(box, 'Obiettivo', d.obiettivo);
    listBlock(box, 'Fatto', d.fatto); listBlock(box, 'Decisioni', d.decisioni); listBlock(box, 'Aperto', d.aperto);
    textBlock(box, 'Prossimo passo', d.prossimo_passo);
    listBlock(box, 'File toccati', d.file);
    const where = [str(d.macchina), str(d.cartella)].filter(Boolean).join(' · '), when = [fmtDate(d.inizio), fmtDate(d.fine)].filter(Boolean).join(' → ');
    if (where || when || n.id) box.append(el('p', 'muted small', [where, when, 'sessione ' + str(n.id)].filter(Boolean).join(' · ')));
  } else if (n.tipo === 'mail') {
    const dl = el('dl', 'fl-dl');
    for (const [k, v] of [['Da', d.mittente], ['Oggetto', d.oggetto], ['Smistata', d.smistata], ['Perché qui', d.motivo]]) if (str(v)) dl.append(el('dt', null, k), el('dd', null, str(v)));
    if (dl.childNodes.length) box.append(dl); else box.append(el('p', 'muted', 'Nota della mail non trovata nel vault.'));
  } else box.append(el('p', 'muted', 'Nota del registro del filone.'));
  if (n.url) { const a = el('a', 'fl-obs', 'Apri in Obsidian'); a.href = n.url; a.prepend(icon('external')); box.append(a); }
  return box;
}
function chip(text, onClick, tone) {
  if (!onClick) return el('span', 'fl-chip off' + (tone ? ' ' + tone : ''), text);
  const b = el('button', 'fl-chip' + (tone ? ' ' + tone : ''), text); b.type = 'button';
  b.addEventListener('click', e => { e.stopPropagation(); onClick(); });
  return b;
}
// The kind of a node in words, before its date: «mail da …», «sessione», «nota».
function kindText(n) {
  const d = obj(n.dettaglio) || {};
  if (n.tipo === 'mail') return str(d.mittente) ? 'mail da ' + str(d.mittente) : 'mail';
  if (n.tipo === 'sessione') { const st = str(d.stato_riassunto); return st === 'in corso' ? 'sessione in corso' : st.startsWith('errore') ? 'sessione senza riassunto' : 'sessione' + (str(d.macchina) === 'edge' ? ' sul server' : ''); }
  return 'nota';
}

// Apri / Riprendi: the difference is written on the buttons. Apri starts a NEW session where the filone lives;
// Riprendi continues the LAST one, named by date and one-liner. Both go to the PC's filone:// handler.
function actions(f, d) {
  const acts = el('div', 'fl-acts'), phone = isPhone();
  const ws = arr(f.workspace).filter(obj)[0];
  const amb = AMBIENTI[f.ambiente];
  const where = ws ? `${amb || 'ambiente predefinito'} · ${str(ws.macchina) === 'edge' ? 'server' : 'PC'} ${str(ws.percorso)}` : (amb || 'ambiente predefinito');
  const u = obj(f.ultima_sessione);
  const act = (label, ic, lines, href, primary) => {
    const x = phone || !href ? el('button', 'btn fl-act' + (primary ? ' primary' : '')) : el('a', 'btn fl-act' + (primary ? ' primary' : ''));
    if (x.tagName === 'A') x.href = href; else { x.type = 'button'; x.disabled = true; if (phone) x.title = 'solo dal PC'; }
    const ic2 = el('span', 'fl-aic'); ic2.append(icon(ic));
    const t = el('span', 'fl-atx'); t.append(el('b', null, label)); for (const [cls, s] of lines) if (s) t.append(el('span', cls, s));
    x.append(ic2, t);
    return x;
  };
  const env = f.ambiente in AMBIENTI ? `?env=${encodeURIComponent(f.ambiente)}` : '';
  acts.append(act('Apri', 'plus', [['fl-asub', 'Nuova sessione'], ['fl-aone', where]], `filone://${f.id}${env}`, !(phone && f.remote === true))); // on a phone with «Continua dal telefono» that one is primary
  const rLines = !u ? [['fl-asub', 'Nessuna sessione da riprendere']]
    : [['fl-asub', live(u) ? 'L\'ultima sessione, ancora in corso' : 'L\'ultima sessione, ' + fmtDate(u.fine)],
      ['fl-aone', str(u.riassunto) || (str(u.stato_riassunto).startsWith('errore') ? 'riassunto non riuscito' : '')]];
  acts.append(act('Riprendi', 'history', rLines, u ? `filone://${f.id}?resume=1` : null, false));
  const actMsg = el('p', 'muted small fl-actmsg'); actMsg.setAttribute('role', 'status');
  const setMsg = (text, tone) => { actMsg.textContent = text; actMsg.className = 'small fl-actmsg' + (tone ? ' st-' + tone : ' muted'); };
  if (phone) setMsg(f.remote === true ? 'Apri e Riprendi partono solo dal PC: da qui usa «Continua dal telefono».' : 'Apri e Riprendi partono solo dal PC: da qui leggi tutto il filone.');
  // «Continua dal telefono» (issue 694): only for a filone with an Edge folder (the API computes f.remote). The state of the
  // request (in attesa / avviata / chiusa / errore with the full reason) comes from the API and is shown under the buttons,
  // polled every 5 s while waiting. On a phone it is the primary action and comes first.
  if (f.remote === true) {
    const b = el('button', 'btn fl-act fl-remote' + (phone ? ' primary' : '')); b.type = 'button';
    const ic2 = el('span', 'fl-aic'); ic2.append(icon('phone'));
    const sub = el('span', 'fl-asub', 'Avvia la sessione sul server e la apri dall\'app Claude');
    const t = el('span', 'fl-atx'); t.append(el('b', null, 'Continua dal telefono'), sub);
    b.append(ic2, t);
    const me = f.id;
    let timer = 0;
    const show = st => {
      clearTimeout(timer);
      if (!obj(st)) return;
      const ses = str(st.sessione), why = str(st.motivo);
      const m = { 'in attesa': [`In attesa: la sessione «${ses}» parte entro un minuto…`, 'wait'],
        avviata: [`Avviata: nell'app Claude apri la sessione «${ses}».${why ? ' (' + why + ')' : ''}`, 'ok'],
        chiusa: [`Sessione «${ses}» chiusa${why ? ': ' + why : ''}. Tocca il pulsante per riavviarla.`, 'closed'],
        errore: [`Non riuscito: ${why || 'errore sconosciuto'}`, 'bad'] }[st.stato];
      if (!m) return;
      setMsg(...m);
      b.dataset.stato = st.stato;
      sub.textContent = { 'in attesa': 'Richiesta inviata, in attesa del server', avviata: `Sessione «${ses}» avviata: aprila dall'app Claude`,
        chiusa: 'Sessione chiusa: tocca per riavviarla', errore: 'Non riuscito: tocca per riprovare' }[st.stato];
      if (st.stato === 'in attesa') timer = setTimeout(async () => {
        if (location.hash.slice(1) !== me) return;
        try { const { r, j } = await api(`/api/filoni/${me}/remote`); if (r.ok) show(j); } catch {}
      }, 5000);
    };
    b.addEventListener('click', async () => {
      if (b.disabled) return; b.disabled = true; setMsg('Avvio…', 'wait');
      try {
        const { r, j } = await api(`/api/filoni/${me}/remote`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
        if (r.ok) show(j); else setMsg('Non riuscito: ' + (str(j.error) || r.status), 'bad');
      } catch (e) { if (e.message !== 'login') setMsg('Non riuscito: rete', 'bad'); }
      b.disabled = false;
    });
    if (phone) acts.prepend(b); else acts.append(b);
    if (obj(f.remote_stato) && f.remote_stato.stato !== 'nessuna') show(f.remote_stato);
  }
  return [acts, actMsg];
}

let threadObs = null;
// The signature of the page: the lineage of the sessions drawn on the rail. A «riprende» (same conversation, resumed)
// is a solid accent thread from the session down to the one it resumes; a «continua» (the summariser's choice) is dashed.
function drawThreads(ol, pairs) {
  for (const s of ol.querySelectorAll('.fl-thread')) s.remove();
  if (!pairs.length || !ol.isConnected || !ol.offsetParent) return;
  const o = ol.getBoundingClientRect();
  for (const [i, j, tipo] of pairs) {
    const a = ol.querySelector(`.fl-node[data-i="${i}"] .fl-dot`), b = ol.querySelector(`.fl-node[data-i="${j}"] .fl-dot`);
    if (!a || !b) continue;
    const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
    const s = el('span', 'fl-thread ' + (tipo === 'riprende' ? 't-rip' : 't-cont')); s.setAttribute('aria-hidden', 'true');
    s.style.left = (ra.left + ra.width / 2 - o.left - 1.5) + 'px';
    s.style.top = (ra.top + ra.height / 2 - o.top) + 'px';
    s.style.height = Math.max(0, rb.top - ra.top) + 'px';
    ol.prepend(s);
  }
}

function sideBlock(title, items) {
  if (!items.length) return null;
  const p = el('div', 'fl-chips'); p.append(el('span', 'fl-cl', title), ...items);
  return p;
}
function renderDetail(d) {
  detBox.replaceChildren();
  if (threadObs) { threadObs.disconnect(); threadObs = null; }
  if (d.missing) { detBox.append(backLink()); return; }
  const f = d.filone, nomi = obj(d.nomi) || {};
  const nome = id => str(nomi[id]?.nome) || id;
  const goFilone = id => () => { location.hash = '#' + id; };
  detBox.append(backLink());

  const head = el('header', 'fl-head');
  const top = el('div', 'fl-htop'), tl = el('div', 'fl-htl');
  if (f.parent && ID_RE.test(f.parent) && f.parent !== f.id) {
    const p = el('p', 'fl-crumb');
    if (nomi[f.parent]) { const a = el('a', null, nome(f.parent)); a.href = '#' + f.parent; p.append(a); } else p.append(el('span', null, nome(f.parent)));
    p.append(el('span', 'muted', ' › sotto-filone'));
    tl.append(p);
  }
  tl.append(el('h1', null, str(f.nome) || f.id));
  const meta = el('p', 'fl-meta');
  const dir = el('span', 'fl-dir'); dir.append(el('span', 'fl-mark ' + dirClass(f.direzione)), el('span', null, cap(str(f.direzione)) || 'senza direzione')); meta.append(dir);
  for (const x of [f.stato !== 'attivo' && str(f.stato), str(f.inizio) && 'dal ' + fmtDate(f.inizio, false), str(f.fine) && until(f.fine)]) if (x) meta.append(el('span', null, x));
  tl.append(meta);
  top.append(tl);
  if (f.hub_url) { const a = el('a', 'btn ghost fl-hub'); a.href = f.hub_url; a.append(icon('note'), el('span', null, 'Nota del filone')); top.append(a); }
  head.append(top);
  const c = obj(f.conteggi) || {}, sum = [];
  if (num(c.mail_nuove)) sum.push([plural(c.mail_nuove, 'mail nuova', 'mail nuove') + ' dall\'ultima sessione', 'n-mail', 'mail']);
  if (num(c.sessioni_in_errore)) sum.push([plural(c.sessioni_in_errore, 'sessione senza riassunto', 'sessioni senza riassunto'), 'n-bad', 'alert']);
  if (sum.length) { const p = el('p', 'fl-sum'); for (const [t, cls, ic] of sum) { const b = el('span', 'fl-why ' + cls); b.append(icon(ic), el('span', null, t)); p.append(b); } head.append(p); }
  detBox.append(head);
  detBox.append(...actions(f, d));

  // Body: the timeline and, beside it on a wide pane (below on a phone, before it), next steps and the filone's relations.
  const body = el('div', 'fl-dbody'), side = el('aside', 'fl-side'), main = el('div', 'fl-dmain');
  const tasks = arr(f.task).filter(obj);
  const ts = el('section', 'fl-block fl-passi');
  ts.append(el('h2', 'fl-h', tasks.length ? `Prossimi passi · ${tasks.length}` : 'Prossimi passi'));
  if (tasks.length) { const ul = el('ul', 'fl-tasks'); for (const t of tasks) ul.append(taskLine(t)); ts.append(ul); }
  else ts.append(el('p', 'muted small', 'Nessun task aperto.'));
  side.append(ts);
  const rel = el('section', 'fl-block fl-rel');
  const kids = Object.entries(nomi).filter(([id, x]) => x?.parent === f.id && id !== f.id && x.stato !== 'archiviato');
  for (const b of [
    sideBlock('Sotto-filoni', kids.map(([id]) => chip(nome(id), goFilone(id)))),
    sideBlock('Correlati', [...arr(f.correlati).filter(id => ID_RE.test(str(id))).map(id => chip(nome(id), nomi[id] ? goFilone(id) : null)),
      ...arr(f.correlati_non_risolti).map(str).filter(Boolean).map(x => chip(x, null, 'muted'))]),
    sideBlock('Persone', arr(f.persone).map(str).filter(Boolean).map(x => chip(x.replace(/^\[\[|\]\]$/g, ''), null))),
    sideBlock('Cartelle', arr(f.workspace).filter(obj).map(w => chip(`${str(w.macchina) === 'edge' ? 'server' : 'PC'} ${str(w.percorso)}`, null, 'mono'))),
  ]) if (b) rel.append(b);
  if (rel.childNodes.length) side.append(rel);

  // Timeline: newest first (what to pick up next is on top); the export is oldest first.
  const nodes = arr(f.timeline).filter(obj);
  const tl2 = el('section', 'fl-block fl-cron');
  const th = el('div', 'fl-cronh');
  th.append(el('h2', 'fl-h', `Cronologia · ${nodes.length}`));
  tl2.append(th);
  if (!nodes.length) tl2.append(el('p', 'muted small', 'Ancora niente: sessioni, mail e note compaiono qui.'));
  const back = nodes.map(() => []), pairs = [];
  nodes.forEach((n, i) => {
    for (const l of arr(n.link)) {
      if (!obj(l) || l.tipo === 'altro_filone' || !BACK_LABEL[l.tipo]) continue;
      const j = findNode(nodes, l.verso);
      if (j >= 0 && j !== i) { back[j].push({ tipo: l.tipo, from: i }); if (n.tipo === 'sessione' && nodes[j].tipo === 'sessione' && j < i) pairs.push([i, j, l.tipo]); }
    }
  });
  if (pairs.length) {
    const lg = el('p', 'fl-legend');
    const k = (cls, t) => { const s = el('span', 'fl-lg'); s.append(el('i', cls), el('span', null, t)); return s; };
    lg.append(k('t-rip', 'stessa conversazione ripresa'), k('t-cont', 'continua il lavoro di'));
    th.append(lg);
  }
  const label = i => nodes[i].tipo === 'sessione' ? short(nodes[i].id) : (str(nodes[i].titolo) || str(nodes[i].id));
  const ol = el('ol', 'fl-tl');
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i], li = el('li', 'fl-node t-' + (['sessione', 'mail', 'nota'].includes(n.tipo) ? n.tipo : 'nota'));
    li.dataset.i = String(i); li.dataset.nid = str(n.id);
    const st =str(n.dettaglio?.stato_riassunto);
    if (n.tipo === 'sessione' && st.startsWith('errore')) li.classList.add('bad');
    if (n.tipo === 'sessione' && st === 'in corso') li.classList.add('live');
    const row = el('button', 'fl-row'); row.type = 'button'; row.setAttribute('aria-expanded', 'false');
    const dot = el('span', 'fl-dot'); dot.append(icon(nodeIcon(n)));
    const tx = el('span', 'fl-tx'), top2 = el('span', 'fl-ntop');
    top2.append(el('span', 'fl-date', fmtDate(n.data)), el('span', 'fl-kind', kindText(n)));
    tx.append(top2, el('span', 'fl-title', str(n.titolo) || (n.tipo === 'sessione' ? 'senza riassunto' : str(n.id))));
    row.append(dot, tx, icon('chevron', 'fl-chev'));
    row.addEventListener('click', () => setOpen(li, row.getAttribute('aria-expanded') !== 'true'));
    li.append(row);
    const links = [];
    for (const l of arr(n.link)) {
      if (!obj(l) || !LINK_LABEL[l.tipo]) continue;
      if (l.tipo === 'altro_filone') { const id = str(l.verso); links.push(chip(`${LINK_LABEL[l.tipo]} ${nome(id)}`, ID_RE.test(id) && nomi[id] ? goFilone(id) : null)); continue; }
      const j = findNode(nodes, l.verso);
      links.push(j >= 0 ? chip(`${LINK_LABEL[l.tipo]} → ${label(j)}`, () => jumpTo(j)) : chip(`${LINK_LABEL[l.tipo]} → ${/^[0-9a-f-]{8,}$/i.test(str(l.verso)) ? short(l.verso) : str(l.verso)} (non trovato)`, null, 'muted'));
    }
    for (const b of back[i]) links.push(chip(`${BACK_LABEL[b.tipo]} ← ${label(b.from)}`, () => jumpTo(b.from)));
    if (links.length) { const p = el('div', 'fl-links'); p.append(...links); li.append(p); }
    li.append(nodeDetail(n));
    ol.append(li);
  }
  if (nodes.length) tl2.append(ol);
  main.append(tl2);
  body.append(main, side);
  detBox.append(body);
  if (pairs.length) {
    let raf = 0;
    const redraw = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => drawThreads(ol, pairs)); };
    threadObs = new ResizeObserver(redraw); threadObs.observe(ol);
    redraw();
  }
}
function backLink() { const a = el('a', 'fl-back'); a.href = '#'; a.append(icon('back'), el('span', null, 'Tutti i filoni')); return a; }

// ---------- routing and refresh ----------
let view = '', lastDet = '';
// Which panes show: wide = list always + the pane (overview or filone); narrow = list (+ overview below) or the filone alone.
function layout() {
  const open = !!view;
  document.body.classList.toggle('fl-open', open);
  listBox.hidden = !wide.matches && open;
  overBox.hidden = open;
  detBox.hidden = !open;
}
async function route() {
  const id = decodeURIComponent(location.hash.slice(1));
  msg.textContent = '';
  try {
    if (ID_RE.test(id)) {
      if (wide.matches && !lastList) { const { r, j } = await api('/api/filoni'); if (r.ok) { renderList(j); renderOver(j); } }
      const { r, j } = await api(`/api/filoni/${id}`);
      if (r.status === 404) { msg.textContent = 'Filone non trovato: forse è stato rinominato o tolto.'; detBox.replaceChildren(backLink()); view = id; lastDet = '404'; layout(); markCurrent(); return; }
      if (!r.ok) throw new Error('http');
      showFresh(j);
      const changed = view !== id;
      view = id; layout(); lastDet = JSON.stringify(j); renderDetail(j); markCurrent();
      document.title = (j.filone ? str(j.filone.nome) || id : id) + ' · Filoni';
      if (changed) { document.querySelector('.fl-pane')?.scrollTo(0, 0); document.querySelector('.fl-main')?.scrollTo(0, 0); scrollTo(0, 0); }
    } else {
      const { r, j } = await api('/api/filoni');
      if (!r.ok) throw new Error('http');
      view = ''; showFresh(j); renderList(j); renderOver(j);
      detBox.replaceChildren(); layout(); document.title = 'Filoni';
    }
  } catch (e) { if (e.message !== 'login') msg.textContent = 'Errore nel caricamento'; }
}
// Every minute: the freshness and the list are redrawn (an open node stays open; the list keeps search, archive and focus).
async function tick() {
  if (document.hidden) return;
  try {
    const { r, j } = await api('/api/filoni');
    if (!r.ok) return;
    showFresh(j); renderList(j);
    if (!view) renderOver(j);
  } catch { return; }
  if (view) await refreshDetail(view);
}
// The open filone is fetched again; it is redrawn only if the data changed, keeping the open nodes, the scroll and the focus.
async function refreshDetail(id) {
  try {
    const { r, j } = await api(`/api/filoni/${id}`);
    if (view !== id) return;
    if (r.status === 404) {
      if (lastDet === '404') return;
      lastDet = '404'; msg.textContent = 'Filone non trovato: forse è stato rinominato o tolto.'; detBox.replaceChildren(backLink()); return;
    }
    if (!r.ok) return;
    const s = JSON.stringify(j);
    if (s === lastDet) return;
    lastDet = s; msg.textContent = '';
    const open = [...detBox.querySelectorAll('.fl-node')].filter(li => li.querySelector('.fl-row')?.getAttribute('aria-expanded') === 'true').map(li => li.dataset.nid);
    const act = document.activeElement, inDet = act && detBox.contains(act);
    const fNode = inDet ? act.closest('.fl-node')?.dataset.nid : null;
    const fIdx = inDet && !fNode ? [...detBox.querySelectorAll('button, a')].indexOf(act) : -1;
    const sc = [document.querySelector('.fl-pane'), document.querySelector('.fl-main'), document.scrollingElement].map(x => x ? x.scrollTop : 0);
    renderDetail(j);
    for (const li of detBox.querySelectorAll('.fl-node')) if (open.includes(li.dataset.nid)) setOpen(li, true);
    if (fNode) { for (const li of detBox.querySelectorAll('.fl-node')) if (li.dataset.nid === fNode) li.querySelector('.fl-row')?.focus({ preventScroll: true }); }
    else if (fIdx >= 0) [...detBox.querySelectorAll('button, a')][fIdx]?.focus({ preventScroll: true });
    [document.querySelector('.fl-pane'), document.querySelector('.fl-main'), document.scrollingElement].forEach((x, i) => { if (x) x.scrollTop = sc[i]; });
  } catch {}
}
// Search: «/» focuses it, ↓ goes to the first row, ↑/↓ move between rows, Esc clears.
q.addEventListener('input', () => { if (lastList) renderList(lastList); });
q.addEventListener('keydown', e => {
  if (e.key === 'Escape') { q.value = ''; if (lastList) renderList(lastList); }
  else if (e.key === 'ArrowDown') { e.preventDefault(); listBox.querySelector('.fl-item')?.focus(); }
  else if (e.key === 'Enter') { const a = listBox.querySelector('.fl-item'); if (a) location.hash = a.getAttribute('href'); }
});
listBox.addEventListener('keydown', e => {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  const items = [...listBox.querySelectorAll('.fl-item')].filter(a => a.checkVisibility()), i = items.indexOf(document.activeElement);
  if (i < 0) return;
  e.preventDefault();
  if (e.key === 'ArrowUp' && i === 0) q.focus(); else items[Math.max(0, Math.min(items.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))].focus();
});
addEventListener('keydown', e => {
  if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName)) return;
  e.preventDefault(); if (view && !wide.matches) location.hash = ''; q.focus();
});
for (const a of document.querySelectorAll('.fl-nav [data-ic]')) a.prepend(icon(a.dataset.ic));
wide.addEventListener('change', () => { if (view && !lastList && wide.matches) route(); else layout(); });
addEventListener('hashchange', route);
route();
setInterval(tick, 60000);
