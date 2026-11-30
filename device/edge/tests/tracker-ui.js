#!/usr/bin/env node
// Layout test of the tracker board (issue 151): starts server.js on a fixture repo, opens the board
// in headless Chromium (Debian package, driven over the DevTools protocol with Node's own WebSocket:
// no npm dependencies) at phone and desktop widths, fails if the filter bar or the top bar overlap
// or overflow (and, on phones, if the column tabs do not fit or the folded filters miscount: issue 155),
// and saves a screenshot of each case; then taps a card chip (popover, card closed: issue 154)
// and checks the drawer's "Non prima del" row (issue 153).
// Helpers for new tests (openDrawer, clickText, fill, issueFile) are defined in main(); see docs/services.md.
// Usage: node device/edge/tests/tracker-ui.js [SHOTS_DIR]   (default /tmp/tracker-ui)
// Exit 0 ok, 1 layout failures, 2 setup error, 77 Chromium not installed (the test is skipped).
'use strict';
const { spawn, execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SHOTS = path.resolve(process.argv[2] || '/tmp/tracker-ui');
const CHROME = ['chromium', 'chromium-browser', 'google-chrome'].find(b => {
  try { execFileSync('sh', ['-c', `command -v ${b}`], { stdio: 'ignore' }); return true; } catch { return false; }
});
if (!CHROME) { console.log('skip: chromium non installato (apt-get install chromium)'); process.exit(77); }

const CASES = [
  { name: 'phone', width: 390, height: 844, mobile: true },
  { name: 'phone-filtri-attivi', width: 390, height: 844, mobile: true, active: true },
  { name: 'phone-360', width: 360, height: 740, mobile: true },
  { name: 'phone-stretto', width: 340, height: 720, mobile: true, active: true },
  { name: 'phone-filtri-aperti', width: 340, height: 720, mobile: true, active: true, open: true },
  { name: 'desktop', width: 1280, height: 800, mobile: false },
  { name: 'desktop-filtri-attivi', width: 1280, height: 800, mobile: false, active: true },
];

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tracker-ui-'));
const kids = [];
function cleanup() { for (const k of kids) try { k.kill('SIGKILL'); } catch {} fs.rmSync(tmp, { recursive: true, force: true }); }
process.on('exit', cleanup);
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Fixture repo: enough issues to show every filter (children, a stale backlog, proposals, long labels).
function fixture() {
  const repo = path.join(tmp, 'repo');
  for (const d of ['open', 'done', 'proposed']) fs.mkdirSync(path.join(repo, 'issues', d), { recursive: true });
  const issue = (dir, id, title, head) => fs.writeFileSync(path.join(repo, 'issues', dir, `${id}-${title.toLowerCase().replace(/\W+/g, '-')}.md`),
    `# ${title}\n\nOpened: 2026-01-01\n${head}\n\n## Problema\nTesto di prova.\n`);
  issue('open', '001', 'Epic con figli', 'Blocked on: -\nStatus: todo\nLabels: dashboard, manutenzione-automatica-lunga');
  for (let n = 2; n < 12; n++) issue('open', String(n).padStart(3, '0'), `Figlia numero ${n}`, `Blocked on: -\nStatus: todo\nParent: 001\nLabels: etichetta-${n}`);
  issue('open', '012', 'Backlog fermo da tanto', 'Blocked on: -\nStatus: backlog\nPriority: high');
  issue('open', '013', 'In corso', 'Blocked on: user (prova)\nStatus: in-progress');
  issue('done', '014', 'Chiusa', 'Blocked on: -\nStatus: done\nClosed: 2026-01-02');
  const today = new Date().toISOString().slice(0, 10);
  issue('done', '020', 'Chiusa di oggi', `Blocked on: -\nStatus: done\nClosed: ${today}`);
  issue('done', '021', 'Scartata di oggi', `Blocked on: -\nStatus: done\nLabels: scartata\nClosed: ${today}`);
  issue('done', '022', 'Inoltrata aperta', `Blocked on: -\nStatus: todo\nProject: sumisura\nPublish: done\nGitHub: sumisura#7 https://github.com/o/sumisura/issues/7\nClosed: ${today}`);
  issue('done', '023', 'Inoltrata chiusa', `Blocked on: -\nStatus: todo\nProject: sumisura\nPublish: done\nGitHub: sumisura#6 https://github.com/o/sumisura/issues/6\nClosed: ${today}`);
  issue('proposed', '015', 'Proposta del brain', 'Blocked on: -\nStatus: backlog\nLabels: proposed\nSource: brain');
  issue('proposed', '016', 'Proposta del sistema', 'Blocked on: -\nStatus: backlog\nLabels: proposed\nSource: system');
  issue('open', '017', 'Aspetta una data', 'Blocked on: -\nStatus: todo\nNot before: 2099-12-31');
  issue('open', '018', 'Data passata', 'Blocked on: -\nStatus: todo\nNot before: 2020-01-01');
  issue('open', '090', 'Bloccata da due', 'Blocked on: issue 012, 014\nStatus: todo');
  fs.writeFileSync(path.join(repo, 'issues', 'open', '019-tre-passi-hitl.md'),
    '# Tre passi hitl\n\nOpened: 2026-01-01\nBlocked on: user (passi)\nStatus: in-progress\n\n## Esecuzione\n- [x] Passo fatto da Claude\n' +
    '- [ ] (HITL) Primo? (perché)\n- [ ] (HITL) Secondo? (perché)\n- [ ] (HITL) Terzo? (perché)\n- [ ] Passo autonomo dopo\n');
  // Immagini di una issue (issue 550): due png finti su #003, più un file non ammesso.
  const as = path.join(repo, 'issues', 'assets', '003'); fs.mkdirSync(as, { recursive: true });
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  fs.writeFileSync(path.join(as, 'uno-chiaro.png'), png); fs.writeFileSync(path.join(as, 'due-scuro.png'), png); fs.writeFileSync(path.join(as, 'note.txt'), 'x');
  const old = { ...process.env, GIT_AUTHOR_DATE: '2025-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2025-01-01T00:00:00Z' };
  const git = (...a) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { env: old, stdio: 'ignore' });
  git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'fixture');
  return repo;
}

// Password file in tracker-passwd's format (cheap scrypt cost: test only).
function stateDir(pw) {
  const st = path.join(tmp, 'state'), s = crypto.randomBytes(16), N = 1024, r = 8, p = 1;
  const k = crypto.scryptSync(pw, s, 32, { N, r, p });
  fs.mkdirSync(st);
  fs.writeFileSync(path.join(st, 'password'), ['scrypt', N, r, p, s.toString('base64'), k.toString('base64')].join('$') + '\n');
  return st;
}

async function waitFor(fn, ms = 10000) { for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) if (await fn()) return true; return false; }

async function waitHttp(url, ms) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) {
    try { const r = await fetch(url); if (r.status < 500) return r; } catch {}
  }
  throw new Error(`nessuna risposta da ${url}`);
}

// Minimal DevTools protocol client over one page target.
function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map(), waiters = [];
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { ok, ko } = pending.get(m.id); pending.delete(m.id);
      m.error ? ko(new Error(`${m.error.message}`)) : ok(m.result);
    } else if (m.method) for (const w of waiters.filter(w => w.method === m.method)) { waiters.splice(waiters.indexOf(w), 1); w.ok(m.params); }
  };
  const ready = new Promise((ok, ko) => { ws.onopen = ok; ws.onerror = () => ko(new Error('websocket DevTools')); });
  return {
    ready, close: () => ws.close(),
    send: (method, params = {}) => new Promise((ok, ko) => { pending.set(++id, { ok, ko }); ws.send(JSON.stringify({ id, method, params })); }),
    once: method => new Promise(ok => waiters.push({ method, ok })),
  };
}

// Runs in the page: every visible box of the top bar and of the filter bar must not overlap another
// one nor stick out of the viewport; selects must stay wide enough to read.
function layoutCheck() {
  const vis = el => !el.hidden && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
  const box = el => el.getBoundingClientRect();
  const label = el => el.id ? `#${el.id}` : el.className ? `.${String(el.className).split(' ')[0]}` : el.tagName.toLowerCase();
  const errs = [], W = document.documentElement.clientWidth;
  const groups = [[...document.querySelectorAll('.top > *')], [...document.querySelectorAll('.filters > *')], [...document.querySelectorAll('.tabs > *')], [...document.querySelectorAll('.actions > *')]];
  const pl = document.querySelector(W <= 760 ? '.bnav a[href="projects.html"]' : 'a#projects-link[href="projects.html"]');
  if (!pl || !vis(pl)) errs.push('manca il link a projects.html nella barra');
  for (const g of groups) {
    const els = g.filter(vis);
    for (const el of els) {
      const b = box(el);
      // Phone tabs scroll sideways inside their own row (issue 505): only the selected one must be fully inside it.
      const sc = el.parentElement.classList.contains('tabs') && el.parentElement.scrollWidth > el.parentElement.clientWidth + 0.5;
      if (sc ? el.getAttribute('aria-selected') === 'true' && (b.left < -0.5 || b.right > W + 0.5) : (b.left < -0.5 || b.right > W + 0.5)) errs.push(`${label(el)} esce dallo schermo (${Math.round(b.left)}..${Math.round(b.right)} su ${W})`);
    }
    for (let i = 0; i < els.length; i++) for (let j = i + 1; j < els.length; j++) {
      const a = box(els[i]), b = box(els[j]);
      const w = Math.min(a.right, b.right) - Math.max(a.left, b.left), h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (w > 0.5 && h > 0.5) errs.push(`${label(els[i])} si sovrappone a ${label(els[j])} (${Math.round(w)}x${Math.round(h)} px)`);
    }
  }
  for (const s of document.querySelectorAll('.filters select')) if (vis(s) && box(s).width < 90) errs.push(`${label(s)} troppo stretto (${Math.round(box(s).width)} px)`);
  for (const c of document.querySelectorAll('.filters .fsel')) {
    const x = c.querySelector('.fclear'), s = c.querySelector('select');
    if (x && vis(x) && (box(x).right > box(s).right + 0.5 || box(x).left < box(s).left)) errs.push(`la × di ${label(s)} esce dal selettore`);
  }
  const tn = document.querySelector('.tabs [aria-selected=true] .tab-name');
  if (tn && vis(tn) && tn.scrollWidth > tn.clientWidth + 0.5) errs.push(`nome della scheda «${tn.textContent}» tagliato`);
  if (document.documentElement.scrollWidth > W + 0.5) errs.push(`la pagina scorre in orizzontale (${document.documentElement.scrollWidth} > ${W})`);
  return errs;
}

async function main() {
  const pw = crypto.randomBytes(12).toString('hex');
  const port = 20000 + crypto.randomInt(20000), dport = port + 1;
  const pjFile = path.join(tmp, 'projects-issues.json');
  fs.mkdirSync(path.join(tmp, 'writes'));
  fs.writeFileSync(pjFile, JSON.stringify({ updated: '24/10 10:00', projects: { sumisura: { repo: 'o/sumisura', issues: [
    { number: 7, title: 'Bug aperto', state: 'open', url: 'https://github.com/o/sumisura/issues/7', author: 'o', labels: ['bug'], updated: '2026-10-20T10:00:00Z', trust: 'author' },
    { number: 8, title: 'Issue di un estraneo', state: 'open', url: 'https://github.com/o/sumisura/issues/8', author: 'x', labels: [], updated: '2026-10-21T10:00:00Z', trust: '' },
    { number: 9, title: 'Serve il tuo ok', state: 'open', url: 'https://github.com/o/sumisura/issues/9', author: 'o', labels: ['needs-owner'], updated: '2026-10-22T10:00:00Z', trust: 'author' },
    { number: 6, title: 'Vecchia chiusa', state: 'closed', url: 'https://github.com/o/sumisura/issues/6', author: 'o', labels: [], updated: '2026-10-01T10:00:00Z', trust: 'author' }] } } }));
  const relFile = path.join(tmp, "release-gate.json"); fs.mkdirSync(path.join(tmp, "rreq"));
  fs.writeFileSync(relFile, JSON.stringify({ updated: 1, paused: false, projects: { sumisura: { status: "announced", version: "0.5.0", pr: 9, url: "https://github.com/o/sumisura/pull/9",
    changelog: "## [0.5.0](https://github.com/o/s/compare/v0.4.0...v0.5.0) (2026-10-25)\n\n### Features\n\n* **cv:** nuovo modello ([abc1234](https://github.com/o/s/commit/abc1234))\n\n### Bug Fixes\n\n* corregge <b>il tetto</b> ([def5678](https://github.com/o/s/commit/def5678))\n",
    last_tag: "v0.4.0", last_at: "2026-10-01T10:00:00Z", rules: [{ rule: "ci", ok: true, why: "CI verde" }], announced_at: 1, release_at: Math.floor(Date.now() / 1000) + 20 * 3600 } } }));
  const jobsFile = path.join(tmp, "jobs.json"); const nowS = Math.floor(Date.now() / 1000);
  fs.writeFileSync(jobsFile, JSON.stringify({ generated: nowS, categories: {
    backup: { name: "Backup", ok: 2, error: 1, late: 0, nodata: 0, problem: true, label: "⚠ 1 con errore", jobs: [
      { title: "Backup password", when: "Ogni notte alle 3:37", status: "error", t: nowS - 600, rc: 3, dur: 2 }, { title: "Backup calendari", when: "Ogni notte alle 3:47", status: "ok", t: nowS - 900, rc: 0, dur: 1 }, { title: "Backup libreria", when: "Ogni notte alle 3:52", status: "ok", t: nowS - 900, rc: 0, dur: 1 }] },
    sistema: { name: "Sistema", ok: 1, error: 0, late: 0, nodata: 1, problem: false, label: "✓ 1 ok", jobs: [
      { title: "Batteria e allarmi", when: "Ogni minuto", status: "ok", t: nowS - 30, rc: 0, dur: 0 }, { title: "Pulizia app Motorola", when: "Ogni 15 minuti", status: "nodata" }] } } }));
  const pjList = path.join(tmp, 'projects'); fs.writeFileSync(pjList, 'home-server | - | - | active\nsumisura | https://github.com/o/sumisura.git | - | active\n');
  const deployLog = path.join(tmp, 'deploy.log'), td = new Date().toISOString().slice(0, 10);
  fs.writeFileSync(deployLog, `2020-01-01 10:00:00 ok\n${td} 09:00:00 ok\n${td} 10:30:12 failed check: test:x.sh\n${td} 11:00:00 rm -rf /\n`);
  const phoneFile = path.join(tmp, "phone-apps.json"), phoneMarks = path.join(tmp, "phone-marks.json");
  fs.writeFileSync(phoneFile, JSON.stringify({ apps: {
    davx5: { label: 'DAVx⁵', repo: 'bitfireAT/davx5-ose', latest: '4.5.21', date: '2026-11-01', installed: '4.5.20' },
    'apk-studio': { label: 'studio', repo: 'acme/studio', latest: '0.2', date: '2026-11-21', installed: '', apk: 'https://github.com/acme/studio/releases/download/android-v0.2/studio.apk' } } }));
  const env = { ...process.env, TRACKER_PHONE_STATUS: phoneFile, TRACKER_PHONE_MARKS: phoneMarks, TRACKER_PROJECTS_ISSUES: pjFile, TRACKER_JOBS_STATUS: jobsFile, TRACKER_PROJECTS_WRITES: path.join(tmp, 'writes'), TRACKER_DEPLOY_LOG: deployLog, TRACKER_RELEASE_STATE: relFile, TRACKER_RELEASE_REQ: path.join(tmp, "rreq"), TRACKER_ORIGINS: `http://127.0.0.1:${port}`, TRACKER_REPO: fixture(), TRACKER_STATE: stateDir(pw), TRACKER_PORT: String(port),
    TRACKER_SETTINGS: path.join(tmp, 'settings.env'), TRACKER_SUGGESTIONS: path.join(tmp, 'sugg'), TRACKER_QUEUE_CONFIG: path.join(tmp, 'queue.json'), TRACKER_AUTO_STATUS: path.join(tmp, 'none'),
    TRACKER_AUTO_REQUEST: path.join(tmp, 'auto-req.json'), HS_QUEUE_PROJECTS_JSON: pjFile, HS_PROJECTS_FILE: pjList, TRACKER_AUTO_LOG: path.join(tmp, 'none'), TRACKER_AUTO_USAGE: path.join(tmp, 'usage-recent.json'),
    TRACKER_PRS_TO_MERGE: path.join(tmp, 'none'), TRACKER_MAIL_SETUP: path.join(tmp, 'mail-setup'), TRACKER_MAIL_STATUS: path.join(tmp, 'mail-status'), TRACKER_FILONI: path.join(tmp, 'filoni.json'), TRACKER_FILONI_REMOTE: path.join(tmp, 'filoni-remote') };
  fs.mkdirSync(env.TRACKER_FILONI_REMOTE);
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'tracker', 'server.js')], { env, stdio: ['ignore', 'ignore', 'inherit'] });
  kids.push(srv);
  const base = `http://127.0.0.1:${port}`;
  await waitHttp(`${base}/`, 15000);
  const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ password: pw }) });
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
  if (!login.ok || !cookie.includes('=')) throw new Error(`login al tracker di prova fallito (${login.status})`);
  const [cname, cvalue] = [cookie.slice(0, cookie.indexOf('=')), cookie.slice(cookie.indexOf('=') + 1)];

  const chrome = spawn(CHROME, ['--headless', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--no-first-run',
    '--hide-scrollbars', `--remote-debugging-port=${dport}`, '--remote-debugging-address=127.0.0.1',
    `--user-data-dir=${path.join(tmp, 'chrome')}`, 'about:blank'], { stdio: 'ignore' });
  kids.push(chrome);
  await waitHttp(`http://127.0.0.1:${dport}/json/version`, 60000);
  const page = (await (await fetch(`http://127.0.0.1:${dport}/json/list`)).json()).find(t => t.type === 'page');
  const c = cdp(page.webSocketDebuggerUrl);
  await c.ready;
  await c.send('Page.enable');
  await c.send('Network.enable');
  await c.send('Network.setCookie', { name: cname, value: cvalue, url: base, httpOnly: true });

  fs.mkdirSync(SHOTS, { recursive: true });
  const evaluate = async expr => (await c.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result.value;
  // Idempotent read that must return an object: retried when the page did not answer (undefined under load, issues 514, 532).
  const evaluateRead = async expr => { let v; for (let i = 0; i < 5 && v === undefined; i++) { if (i) await sleep(500); v = await evaluate(expr); }
    if (v === undefined) throw new Error('la pagina non ha risposto a una lettura'); return v; };
  // Helpers for new UI tests (issue 178): a test is a few lines of these.
  // openDrawer(id, probe?): opens the issue's drawer and waits until it is loaded (and until the optional page expression is true).
  const openDrawer = async (id, probe = 'true') => { await evaluate(`openIssue('${id}')`);
    return waitFor(() => evaluate(`!!S.detail && S.detail.id === '${id}' && !!document.querySelector('#drawer .props') && !!(${probe})`)); };
  // clickText(selector, text): clicks the first element matching selector whose text is exactly text.
  const clickText = (sel, text) => evaluate(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel)})].find(e => e.textContent === ${JSON.stringify(text)}); if (e) e.click(); return !!e; })()`);
  // fill(selector, value): sets an input/select/textarea value and fires input+change.
  const fill = (sel, value) => evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; e.value = ${JSON.stringify(value)};
    e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  // issueFile(dir, prefix): reads the fixture's issue file after an action (e.g. issueFile('open', '019')).
  const issueFile = (dir, prefix) => { const d = path.join(env.TRACKER_REPO, 'issues', dir), n = fs.readdirSync(d).find(x => x.startsWith(prefix + '-'));
    return n ? fs.readFileSync(path.join(d, n), 'utf8') : null; };
  // swipe(x, y0, y1): a real finger drag (touchStart, 10 touchMove, touchEnd; needs Emulation.setTouchEmulationEnabled). scrollIntoView
  // also scrolls an overflow:hidden box, so a scroll test must use this (issue 623).
  const swipe = async (x, y0, y1) => { const tp = (type, y) => c.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    await tp('touchStart', y0); for (let i = 1; i <= 10; i++) { await tp('touchMove', y0 + (y1 - y0) * i / 10); await sleep(16); } await tp('touchEnd', y1); await sleep(300); };
  let failed = 0;
  for (const k of CASES) {
    await c.send('Emulation.setDeviceMetricsOverride', { width: k.width, height: k.height, deviceScaleFactor: 1, mobile: k.mobile });
    const loaded = c.once('Page.loadEventFired');
    await c.send('Page.navigate', { url: `${base}/` });
    await loaded;
    let ok = false;
    for (const end = Date.now() + 15000; !ok && Date.now() < end; await sleep(200)) {
      ok = await evaluate(`!document.querySelector('#app').hidden && document.querySelectorAll('#board .card').length > 0 && !document.querySelector('#f-children').hidden`);
    }
    if (!ok) throw new Error(`la board non si è caricata (${k.name})`);
    if (k.active) {
      await evaluate(`(() => { for (const id of ['f-prio', 'f-label', 'f-entry']) { const s = document.getElementById(id);
        s.value = s.options[s.options.length - 1].value; s.dispatchEvent(new Event('change', { bubbles: true })); } })()`);
      await sleep(300);
    }
    const rectOf = `(() => { const r = document.querySelector('#f-toggle').getBoundingClientRect(); return [r.x, r.y, r.width].map(Math.round).join(); })()`;
    const before = await evaluate(rectOf);
    if (k.open) { await evaluate(`document.querySelector('#f-toggle').click()`); await sleep(200); }
    const errs = await evaluate(`(${layoutCheck})()`);
    // Issue 226: opening the filters must not move «Filtri».
    if (k.mobile && k.open && await evaluate(rectOf) !== before) errs.push(`«Filtri» si sposta aprendo i filtri (${before} -> ${await evaluate(rectOf)})`);
    // Phones (issue 155): filters folded unless opened, «Filtri · N» counts the active ones, first card on screen.
    if (k.mobile) errs.push(...await evaluate(`(() => { const e = [], t = document.querySelector('#f-toggle'), want = ${k.active ? "'Filtri · 3'" : "'Filtri'"};
      const shown = !!document.querySelector('#f-prio').getClientRects().length;
      if (shown !== ${!!k.open}) e.push(shown ? 'menu dei filtri aperti senza toccare «Filtri»' : 'menu dei filtri chiusi dopo il tocco su «Filtri»');
      if (t.textContent !== want) e.push(\`bottone «\${t.textContent}», atteso «\${want}»\`);
      if (${!!k.active} === document.querySelector('#f-reset').hidden) e.push('× per azzerare i filtri non coerente');
      const c = document.querySelector('#board .col.active .card');
      if (c && c.getBoundingClientRect().top > innerHeight - 40) e.push(\`prima card fuori schermo (top \${Math.round(c.getBoundingClientRect().top)})\`);
      return e; })()`));
    const shot = await c.send('Page.captureScreenshot', { format: 'png' });
    const file = path.join(SHOTS, `${k.name}.png`);
    fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
    if (errs.length) { failed++; console.log(`FAIL ${k.name} (${k.width}px): ${file}`); for (const e of errs) console.log(`    ${e}`); }
    else console.log(`ok ${k.name} (${k.width}px): ${file}`);
  }
  // Board rifatta (issue 505): 360/390/1280 px, chiaro e scuro; niente scroll orizzontale, bersagli ≥ 44 px sul telefono, icone sempre
  // disegnate, «Ti aspetta» pieno e vuoto, cinque colonne, tocchi ripetuti, testo ostile nei titoli.
  {
    const repo = env.TRACKER_REPO, hostile = '<img src=x onerror="window.__pwn=1"> & "citazione" {{x}}';
    fs.writeFileSync(path.join(repo, 'issues', 'proposed', '096-ostile.md'), `# ${hostile}\n\nOpened: 2026-01-01\nBlocked on: -\nStatus: backlog\nLabels: proposed\nSource: brain\n\n## Problema\nx\n`);
    fs.writeFileSync(path.join(repo, 'issues', 'open', '095-ostile.md'), `# ${hostile}\n\nOpened: 2026-01-01\nBlocked on: user (prova)\nStatus: in-progress\n\n## Problema\nx\n`);
    const errs = [];
    for (const [w, hgt, mobile] of [[360, 740, true], [390, 844, true], [1280, 800, false]]) for (const dark of [false, true]) {
      const tag = `board ${w}px ${dark ? 'scuro' : 'chiaro'}`;
      await c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
      await c.send('Emulation.setDeviceMetricsOverride', { width: w, height: hgt, deviceScaleFactor: 1, mobile });
      const loaded = c.once('Page.loadEventFired'); await c.send('Page.navigate', { url: `${base}/` }); await loaded;
      if (!await waitFor(() => evaluate(`!document.querySelector('#app').hidden && document.querySelectorAll('#board .card').length > 0 && !!document.querySelector('#wait-p') && !!document.querySelector('#wait-q')`))) { errs.push(tag + ': board o «Ti aspetta» non caricati'); continue; }
      const r = await evaluateRead(`(() => { const e = [], W = innerWidth, vis = x => x.getClientRects().length && getComputedStyle(x).visibility !== 'hidden';
        if (document.documentElement.scrollWidth > W + 0.5) e.push('scroll orizzontale');
        if (getComputedStyle(document.body).backgroundColor !== '${dark ? 'rgb(14, 20, 36)' : 'rgb(244, 246, 250)'}') e.push('tema non applicato: ' + getComputedStyle(document.body).backgroundColor);
        for (const x of document.querySelectorAll('svg.ic')) { const b = x.getBoundingClientRect(); if (vis(x) && (!x.innerHTML.trim() || b.width < 8 || b.height < 8)) e.push('icona vuota o minuscola'); }
        const txt = document.body.innerText; for (const g of ['⛔', '⏳', '💬', '⑂', '☰', '⧉']) if (txt.includes(g)) e.push('glifo senza icona SVG: ' + g);
        if (window.__pwn) e.push('HTML eseguito dal titolo');
        if (!document.querySelector('#board .card[data-id="095"] .card-title').textContent.includes('<img src=x') || !document.querySelector('#board .card[data-id="095"] .card-title').textContent.includes('{{x}}')) e.push('titolo ostile non mostrato come testo');
        if (${mobile}) for (const x of document.querySelectorAll('.top .btn, .top input, .actions a, .actions button, .tabs button, .wait-row, #f-toggle')) { if (!vis(x)) continue; const b = x.getBoundingClientRect();
          if (b.height < 43.5 || (x.matches('button, a') && b.width < 43.5)) e.push('bersaglio piccolo: ' + (x.id || x.className || x.tagName) + ' ' + Math.round(b.width) + 'x' + Math.round(b.height)); }
        for (const id of ['menu-btn', 'new', 'f-toggle', 'projects-link', 'auto-pill', 'help-btn']) { if (${mobile} && ['projects-link', 'auto-pill', 'help-btn'].includes(id)) continue; const x = document.getElementById(id); if (!x || !vis(x)) e.push('manca #' + id); else if (!x.querySelector('svg.ic')) e.push('#' + id + ' senza icona'); if (x && !x.textContent.trim() && !x.getAttribute('aria-label')) e.push('#' + id + ' senza etichetta'); }
        if (document.querySelectorAll('#board .col').length !== 5 || document.querySelector('#board .col[data-col="proposed"]')) e.push('le colonne non sono cinque senza Proposte');
        const tabs = [...document.querySelectorAll('#tabs button')]; if (${mobile} && (tabs.length !== 5 || tabs.some(t => !t.querySelector('.tab-name').getBoundingClientRect().width))) e.push('schede senza nome');
        if (${mobile} && document.querySelector('#tabs [aria-selected=true] .tab-n').textContent === '0') e.push('scheda aperta vuota');
        return e; })()`);
      for (const e of r) errs.push(tag + ': ' + e);
      fs.writeFileSync(path.join(SHOTS, `board-${w}-${dark ? 'dark' : 'light'}.png`), Buffer.from((await c.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
      if (w === 390 || w === 1280) {
        // tocchi ripetuti: tre tocchi = un solo cambio di stato, niente duplicati
        const t = await evaluate(`(() => { const f0 = document.querySelector('.filters').classList.contains('open'); for (const id of ['wait-p', 'wait-p', 'wait-p', 'f-toggle', 'f-toggle', 'f-toggle', 'menu-btn', 'menu-btn', 'menu-btn']) document.getElementById(id).click();
          const menu = !document.getElementById('menu-panel').hidden; const bt = [...document.querySelectorAll('#tabs button')]; if (bt.length) { bt[0].click(); bt[0].click(); bt[0].click(); }
          return { menu, props: document.querySelectorAll('.wait-prop').length, rows: document.querySelectorAll('#wait-p').length, filt: document.querySelector('.filters').classList.contains('open') !== f0, cols: document.querySelectorAll('#board .col').length }; })()`);
        if (t.props !== 3 || t.rows !== 1 || !t.filt || !t.menu || t.cols !== 5) errs.push(tag + ': tocchi ripetuti: ' + JSON.stringify(t));
        await evaluate(`document.getElementById('help-btn').click()`);
        if (!await evaluate(`document.getElementById('menu-panel').hidden && !document.getElementById('help-panel').hidden`)) errs.push(tag + ': Menu e Aiuto non si escludono');
        await evaluate(`closePanels(); if (S.filtersOpen) document.getElementById('f-toggle').click()`);
      }
    }
    await c.send('Emulation.setEmulatedMedia', { features: [] });
    // «Ti aspetta» vuoto: nessun riquadro; con le sole proposte, la riga delle domande manca.
    const e2 = await evaluate(`(() => { const e = []; S.questions = 0; S.issues = S.issues.filter(i => i.column !== 'proposed'); renderBoard();
      if (!document.getElementById('wait').hidden) e.push('«Ti aspetta» visibile senza nulla da decidere'); return e; })()`);
    errs.push(...e2);
    fs.rmSync(path.join(repo, 'issues', 'proposed', '096-ostile.md')); fs.rmSync(path.join(repo, 'issues', 'open', '095-ostile.md'));
    if (errs.length) { failed++; console.log('FAIL board rifatta:'); for (const e of errs) console.log('    ' + e); }
    else console.log('ok board rifatta: 360/390/1280 px, chiaro e scuro, icone, bersagli, «Ti aspetta», tocchi ripetuti, testo ostile');
    await c.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    const l2 = c.once('Page.loadEventFired'); await c.send('Page.navigate', { url: `${base}/` }); await l2;
    await waitFor(() => evaluate(`document.querySelectorAll('#board .card').length > 0`));
  }
  // Molte proposte (issue 612): la lista aperta scorre, l'ultima proposta si raggiunge e si tocca.
  {
    const repo = env.TRACKER_REPO, errs = [], ids = [];
    for (let n = 0; n < 12; n++) { const id = String(700 + n); ids.push(id);
      fs.writeFileSync(path.join(repo, 'issues', 'proposed', `${id}-molte.md`), `# Proposta numero ${n}\n\nOpened: 2026-01-01\nBlocked on: -\nStatus: backlog\nLabels: proposed\nSource: brain\n\n## Problema\nx\n`); }
    for (const [w, hgt, mobile] of [[340, 700, true], [360, 740, true], [390, 844, true], [1280, 800, false]]) {
      await c.send('Emulation.setDeviceMetricsOverride', { width: w, height: hgt, deviceScaleFactor: 1, mobile });
      const ld = c.once('Page.loadEventFired'); await c.send('Page.navigate', { url: `${base}/` }); await ld;
      if (!await waitFor(() => evaluate(`!!document.querySelector('#wait-p')`))) { errs.push(`${w}px: «Ti aspetta» non caricato`); continue; }
      await evaluate(`document.getElementById('wait-p').click()`);
      if (!await waitFor(() => evaluate(`document.querySelectorAll('.wait-prop').length >= 12`))) { errs.push(`${w}px: lista non aperta`); continue; }
      if (mobile) { // real finger: the open list must scroll (issue 623)
        await c.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
        const box = await evaluateRead(`(() => { const l = document.querySelector('.wait-list'), r = l.getBoundingClientRect(); l.scrollTop = 0; return { x: r.left + r.width / 2, y: r.top + Math.min(r.height, innerHeight - r.top) / 2, can: l.scrollHeight > l.clientHeight }; })()`);
        if (!box.can) errs.push(`${w}px: la lista non ha niente da scorrere`);
        else { await swipe(Math.round(box.x), Math.round(box.y + 60), Math.round(box.y - 60));
          if (!(await evaluate(`document.querySelector('.wait-list').scrollTop`) > 0)) errs.push(`${w}px: il dito non scorre la lista`); }
        await c.send('Emulation.setTouchEmulationEnabled', { enabled: false });
      }
      fs.writeFileSync(path.join(SHOTS, `proposte-${w}.png`), Buffer.from((await c.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
      const r = await evaluateRead(`(() => { const ps = [...document.querySelectorAll('.wait-prop')], last = ps[ps.length - 1]; last.scrollIntoView({ block: 'nearest' });
        const b = last.getBoundingClientRect(), el = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
        return { hit: !!el && last.contains(el), inView: b.top >= 0 && b.bottom <= innerHeight + 0.5 }; })()`);
      if (!r.hit || !r.inView) errs.push(`${w}px: ultima proposta non raggiungibile ${JSON.stringify(r)}`);
      await evaluate(`(() => { const ps = document.querySelectorAll('.wait-prop'); ps[ps.length - 1].click(); })()`);
      if (!await waitFor(() => evaluate(`!document.querySelector('#drawer').hidden`))) errs.push(`${w}px: il tocco non apre il drawer`);
    }
    for (const id of ids) fs.rmSync(path.join(repo, 'issues', 'proposed', `${id}-molte.md`));
    if (errs.length) { failed++; console.log('FAIL molte proposte:'); for (const e of errs) console.log('    ' + e); }
    else console.log('ok molte proposte: lista scorrevole, ultima raggiungibile a 340/360/390/1280 px');
    await c.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    const l3 = c.once('Page.loadEventFired'); await c.send('Page.navigate', { url: `${base}/` }); await l3;
    await waitFor(() => evaluate(`document.querySelectorAll('#board .card').length > 0`));
  }
  // Tap on a card's ⏳ chip at phone width (issue 154): the popover explains it, the card stays closed.
  await c.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await c.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  await evaluate(`S.prio = S.label = S.entry = ''; S.tab = 'todo'; renderBoard()`);
  await sleep(300);
  const at = await evaluate(`(() => { const t = document.querySelector('#board .card[data-id="017"] .not-before');
    if (!t) return null; t.scrollIntoView({ block: 'center' }); const r = t.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  if (!at) { failed++; console.log('FAIL tocco: chip ⏳ della #017 non trovato sulla board'); }
  else {
    await sleep(200);
    await c.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
    await c.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(400);
    const got = await evaluate(`(() => { const p = document.querySelector('.tip-pop'); return { tip: p && !p.hidden ? p.textContent : '', open: S.open, drawer: !document.querySelector('#drawer').hidden }; })()`);
    if (got.tip === 'La manutenzione automatica la prende dal 31/12' && !got.open && !got.drawer) console.log(`ok tocco ⏳: «${got.tip}», card chiusa`);
    else { failed++; console.log(`FAIL tocco ⏳: popover «${got.tip}», issue aperta ${got.open || '-'}, drawer ${got.drawer ? 'visibile' : 'nascosto'}`); }
  }
  // Tap on #NNN inside «Bloccata da» (issue 228): opens that issue; the text around it still shows the tip.
  for (const w of [390, 1280]) {
    await c.send('Emulation.setDeviceMetricsOverride', { width: w, height: 844, deviceScaleFactor: 1, mobile: w < 600 });
    await c.send('Emulation.setTouchEmulationEnabled', { enabled: w < 600, maxTouchPoints: 1 });
    await evaluate(`hideDrawer(); S.prio = S.label = S.entry = ''; S.tab = S.issues.find(i => i.id === '090').column; renderBoard()`);
    await sleep(300);
    const pos = sel => evaluate(`(() => { const t = document.querySelector(${JSON.stringify(sel)}); if (!t) return null; t.scrollIntoView({ block: 'center' }); const r = t.getBoundingClientRect(); return { x: r.x + 3, y: r.y + r.height / 2 }; })()`);
    const tapAt = async p => { await c.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] }); await c.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await sleep(400); };
    const state = () => evaluate(`(() => { const p = document.querySelector('.tip-pop'); return { tip: p && !p.hidden ? p.textContent : '', open: S.open, drawer: !document.querySelector('#drawer').hidden }; })()`);
    const b = await pos('#board .card[data-id="090"] .blocked-on button');
    if (!b) { failed++; console.log(`FAIL #NNN bloccata (${w}px): bottone non trovato`); continue; }
    await tapAt(b);
    let g = await state();
    if (g.open === '012' && g.drawer && !g.tip) console.log(`ok tocco #012 in «Bloccata da» (${w}px): apre la issue`);
    else { failed++; console.log(`FAIL tocco #012 (${w}px): issue aperta ${g.open || '-'}, popover «${g.tip}»`); }
  }
  // Padre cliccabile nel drawer (issue 258): the chip next to the «Padre» select opens the parent; no overflow.
  for (const w of [390, 1280]) {
    await c.send('Emulation.setDeviceMetricsOverride', { width: w, height: 844, deviceScaleFactor: 1, mobile: w < 600 });
    await evaluate(`openIssue('002')`);
    await sleep(500);
    const pc = await evaluate(`(() => { const b = document.querySelector('#drawer .parent-chip'); if (!b) return null; const d = document.querySelector('#drawer'); return { text: b.textContent, over: d.scrollWidth > d.clientWidth + 1 }; })()`);
    if (!pc || !/^↑ 001 Epic con figli/.test(pc.text) || pc.over) { failed++; console.log(`FAIL padre nel drawer (${w}px): ${JSON.stringify(pc)}`); continue; }
    await evaluate(`document.querySelector('#drawer .parent-chip').click()`);
    await sleep(500);
    const op = await evaluate(`S.open`);
    if (op === '001') console.log(`ok padre cliccabile nel drawer (${w}px)`);
    else { failed++; console.log(`FAIL padre nel drawer (${w}px): aperta ${op}`); }
  }
  // Immagini nel drawer (issue 550): miniature entro la larghezza, endpoint con regole strette.
  for (const w of [390, 1280]) {
    await c.send('Emulation.setDeviceMetricsOverride', { width: w, height: 844, deviceScaleFactor: 1, mobile: w < 600 });
    await evaluate(`openIssue('003')`);
    await sleep(700);
    const g = await evaluate(`(() => { const d = document.querySelector('#drawer'); const s = [...document.querySelectorAll('#drawer .shot')];
      return { n: s.length, names: s.map(x => x.textContent), ok: s.every(x => { const r = x.getBoundingClientRect(); return r.right <= d.getBoundingClientRect().right + 1 && r.width > 50; }), over: d.scrollWidth > d.clientWidth + 1,
      loaded: [...document.querySelectorAll('#drawer .shot img')].every(i => i.complete && i.naturalWidth === 1) }; })()`);
    if (g.n === 2 && g.names.join() === 'due-scuro.png,uno-chiaro.png' && g.ok && !g.over && g.loaded) console.log(`ok immagini nel drawer (${w}px)`);
    else { failed++; console.log(`FAIL immagini nel drawer (${w}px): ${JSON.stringify(g)}`); }
  }
  {
    const st = async (p, auth = true) => (await fetch(base + p, { headers: auth ? { cookie } : {} })).status;
    const r = await fetch(base + '/api/issues/003/images/uno-chiaro.png', { headers: { cookie } });
    const got = [r.status, r.headers.get('content-type'), r.headers.get('x-content-type-options'), await st('/api/issues/003/images/uno-chiaro.png', false),
      await st('/api/issues/003/images/note.txt'), await st('/api/issues/003/images/..%2F..%2Fopen%2F001-epic-con-figli.md'), await st('/api/issues/003/images/..%2Fx.png'),
      await st('/api/issues/002/images/uno-chiaro.png'), await st('/api/issues/003/images/manca.png')];
    if (JSON.stringify(got) === JSON.stringify([200, 'image/png', 'nosniff', 401, 404, 404, 404, 404, 404])) console.log('ok immagini: servite solo png valide, 401 senza sessione, 404 per ../ e estensioni non ammesse');
    else { failed++; console.log('FAIL immagini endpoint: ' + JSON.stringify(got)); }
  }
  await c.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  // Copie inoltrate a un Project (issue 613): non sono lavoro fatto; il drawer mostra lo stato vivo dal mirror.
  {
    const fw = await evaluate(`(() => [...document.querySelectorAll('#board .col[data-col="done"] .card')].map(e => e.dataset.id))()`);
    const got = {};
    for (const id of ['022', '023']) {
      await evaluate(`openIssue('${id}')`).catch(() => {});
      await waitFor(() => evaluate(`!!document.querySelector('#drawer .forward')`));
      got[id] = await evaluate(`(() => { const f = document.querySelector('#drawer .forward'); return f ? f.textContent + '|' + (f.querySelector('a')?.href || '') : ''; })()`);
    }
    if (!fw.includes('022') && !fw.includes('023') && fw.includes('020') && /Inoltrata.*sumisura#7.*aperta/.test(got['022']) && got['022'].endsWith('/issues/7') && /Inoltrata.*sumisura#6.*chiusa/.test(got['023']))
      console.log('ok copie inoltrate: fuori da Fatte, drawer con stato aperta/chiusa e link');
    else { failed++; console.log('FAIL copie inoltrate: ' + JSON.stringify({ fw, got })); }
  }
  // Issue dei Progetti nella board (issue 184): the filter swaps the columns to the GitHub copy, read-only.
  await c.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await fill('#f-project', 'sumisura');
  await sleep(300);
  const pj = await evaluate(`(() => { const col = n => [...document.querySelectorAll('#board .col[data-col="' + n + '"] .card')].map(e => e.dataset.id);
    return { todo: col('todo'), done: col('done'), add: document.querySelectorAll('#board .col .add').length, bad: document.querySelector('.pj-untrusted')?.textContent || '' }; })()`);
  if ([...pj.todo].sort().join() === 'sumisura#7,sumisura#8,sumisura#9' && pj.done.join() === 'sumisura#6' && !pj.add && /^non fidata/.test(pj.bad)) console.log('ok board: issue di sumisura in Da fare/Fatte, sola lettura, non fidata marcata');
  else { failed++; console.log('FAIL board progetti: ' + JSON.stringify(pj)); }
  await fill('#f-project', '');
  await sleep(200);
  if (!await evaluate(`!!document.querySelector('#board .card[data-id="017"], #board .card[data-id="013"]')`)) { failed++; console.log('FAIL board: tornando a home-server le issue locali non ci sono'); }
  // Drawer (issue 153): a "Non prima del" row only while `Not before:` is still ahead.
  for (const [id, want] of [['017', '⏳ 31/12/2099'], ['018', ''], ['013', '']]) {
    await evaluate(`openIssue('${id}')`);
    let row = null;
    for (const end = Date.now() + 10000; row === null && Date.now() < end; await sleep(200)) {
      row = await evaluate(`(() => { if (!S.detail || S.detail.id !== '${id}' || !document.querySelector('#drawer .props')) return null;
        const k = [...document.querySelectorAll('#drawer .props > .k')].find(e => e.textContent === 'Non prima del');
        return k ? k.nextElementSibling.textContent : ''; })()`);
    }
    if (row === want) console.log(`ok drawer #${id}: «${want || 'nessuna riga Non prima del'}»`);
    else { failed++; console.log(`FAIL drawer #${id}: atteso «${want}», trovato «${row}»`); }
  }
  // Rispondi e sblocca (issue 173): answer steps 1 and 3 of #019 from the drawer in one send.
  const formOk = await openDrawer('019', `document.querySelector('#drawer .proposal .btn.primary')`);
  const sel = async n => evaluate(`document.querySelectorAll('#drawer .reply-step').length`);
  if (!formOk) { failed++; console.log('FAIL rispondi: pulsante non trovato nel drawer #019'); }
  else {
    await clickText('#drawer .proposal .btn', 'Rispondi');
    const n = await sel();
    await evaluate(`(() => { const r = document.querySelectorAll('#drawer .reply-step'); const set = (i, k, t) => { r[i].querySelector('select').value = k; r[i].querySelector('textarea').value = t; };
      set(0, 'answer', 'Sì, raccomandato'); set(2, 'done', 'creato'); [...document.querySelectorAll('#drawer .btn.primary')].find(b => b.textContent === 'Invia').click(); })()`);
    await sleep(1500);
    const file = issueFile('open', '019');
    const errs = [];
    if (n !== 3) errs.push(`riquadri ${n}, attesi 3`);
    if (!/^Blocked on: -$/m.test(file)) errs.push('Blocked on non azzerato');
    if (!/^- \[x\] \(HITL\) Primo\?/m.test(file)) errs.push('passo 1 non spuntato');
    if (!/^- \[ \] \(HITL\) Secondo\?/m.test(file)) errs.push('passo 2 spuntato o perso');
    if (!/^- \[x\] \(HITL\) Terzo\?/m.test(file)) errs.push('passo 3 non spuntato');
    if (!/\*\*\(HITL\) Primo\? \(perché\)\*\*[\s\S]*Sì, raccomandato/.test(file)) errs.push('commento del passo 1 mancante');
    if (!/^### .* \(.+\)$/m.test(file)) errs.push('commento mancante');
    const queue = execFileSync(process.execPath, [path.join(__dirname, '..', 'tracker', 'issues.js'), '--queue', env.TRACKER_REPO], { encoding: 'utf8' });
    if (!queue.split('\n').includes('019-tre-passi-hitl.md')) errs.push('la coda di ops-auto non propone la issue');
    const sh = path.join(__dirname, 'ops-auto-hitl.sh'), copy = path.join(tmp, 'answered.md');
    fs.writeFileSync(copy, file);
    try { execFileSync('sh', [sh, copy], { stdio: 'pipe', cwd: path.join(__dirname, '..', '..', '..') }); }
    catch (e) { errs.push('giro ops-auto: ' + String(e.stdout || e.message).trim().split('\n').filter(l => /FAIL/.test(l)).join('; ')); }
    if (errs.length) { failed++; console.log('FAIL rispondi:'); for (const e of errs) console.log('    ' + e); }
    else console.log('ok rispondi: commento, spunte 1 e 3, sbloccata, in coda, giro ops-auto con il 2° passo aperto');
  }
  // Link dalla notifica (issue 309): #ID/rispondi apre il drawer già sul modulo; #ID no; aperto due volte non duplica.
  {
    await evaluate(`hideDrawer(); history.replaceState(null, '', location.pathname)`);
    const probe = async h => { await evaluate(`location.hash = '${h}'`); await waitFor(() => evaluate(`!document.getElementById('drawer').hidden`)); await sleep(500);
      return evaluate(`({ steps: document.querySelectorAll('#drawer .reply-step').length, hash: location.hash, open: S.open })`); };
    const errs = [];
    const plain = await probe('#019');
    if (plain.steps !== 0 || plain.open !== '019') errs.push(`#019: ${JSON.stringify(plain)}`);
    await evaluate(`hideDrawer(); history.replaceState(null, '', location.pathname)`);
    const a = await probe('#019/rispondi');
    if (a.steps !== 1 || a.open !== '019' || a.hash !== '#019/rispondi') errs.push(`#019/rispondi: ${JSON.stringify(a)}`);
    await evaluate(`hideDrawer(); history.replaceState(null, '', location.pathname)`);
    const b = await probe('#019/rispondi');
    if (b.steps !== 1) errs.push(`seconda apertura: ${JSON.stringify(b)}`);
    if (errs.length) { failed++; console.log('FAIL link rispondi:'); for (const e of errs) console.log('    ' + e); }
    else console.log('ok link #ID/rispondi: modulo aperto, #ID solo il drawer, due aperture uguali');
  }
  // Cosa è successo (issue 326): last 7 days, plus the message for an empty period.
  {
    // cost next to the closed issues (issue 365): only #020 has data; read from usage.json at each request
    fs.writeFileSync(path.join(tmp, 'usage-recent.json'), JSON.stringify({ byIssue: { '020': { costUsd: 1.5, runs: 3, attempts: 2 } } }));
    await c.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 740, deviceScaleFactor: 1, mobile: true });
    const loaded = c.once('Page.loadEventFired');
    await c.send('Page.navigate', { url: `${base}/recent.html` });
    await loaded;
    const ready = await waitFor(() => evaluate(`document.querySelectorAll('.rc-day').length > 0`));
    const txt = ready ? await evaluate(`document.getElementById('rc-list').innerText`) : '';
    await evaluate(`window.fetch = async () => ({ ok: true, status: 200, json: async () => ({ days: [] }) }); load()`);
    const empty = await waitFor(() => evaluate(`document.getElementById('rc-list').textContent === 'Niente di nuovo'`));
    const good = /#020 Chiusa di oggi/.test(txt) && /#021 Scartata di oggi/.test(txt) && !/#014/.test(txt) && /09:00 riuscito/.test(txt)
      && /10:30 fallito \(check: test:x\.sh\)/.test(txt) && !/rm -rf/.test(txt) && !/2020/.test(txt);
    const cost = /#020 Chiusa di oggi · \$1\.50, 3 giri, 2 tentativi/.test(txt) && !/#021 Scartata di oggi ·/.test(txt);
    const wide = await evaluate(`document.documentElement.scrollWidth > document.documentElement.clientWidth`);
    fs.rmSync(path.join(tmp, 'usage-recent.json'), { force: true });
    if (good && empty && cost && !wide) console.log('ok recent.html: issue chiuse, scartate, deploy, costo (360 px, senza dato niente); periodo vuoto');
    else { failed++; console.log('FAIL recent.html: ' + JSON.stringify({ txt, empty, cost, wide })); }
  }
  // Scrittura su GitHub (issue 184): a card on /projects.html opens the drawer; a comment is queued for projects-issue-apply.
  {
    const loaded = c.once('Page.loadEventFired');
    await c.send('Page.navigate', { url: `${base}/projects.html` });
    await loaded;
    const ready = await waitFor(() => evaluate(`document.querySelectorAll('.pj-cards .card').length > 0`));
    let ok = false, seen = '';
    if (ready) {
      await evaluate(`document.querySelector('.pj-cards .card').click()`);
      const btns = await evaluate(`[...document.querySelectorAll('.pj-panel button')].map(b => b.textContent).join()`);
      await evaluate(`(() => { document.querySelector('.pj-panel textarea').value = 'ciao dal test'; document.querySelector('#pj-comment').click(); })()`);
      await sleep(800);
      const files = fs.readdirSync(env.TRACKER_PROJECTS_WRITES).filter(f => f.endsWith('.req.json'));
      const rq = files.length === 1 ? JSON.parse(fs.readFileSync(path.join(env.TRACKER_PROJECTS_WRITES, files[0]), 'utf8')) : {};
      ok = /^Commenta,/.test(btns) && /Chiudi/.test(btns) && rq.action === 'comment' && rq.text === 'ciao dal test' && rq.project === 'sumisura' && Number.isInteger(rq.number);
      seen = btns + ' ' + JSON.stringify(rq);
    }
    if (ok) console.log('ok projects.html: card apre il drawer, commento messo in coda');
    else { failed++; console.log('FAIL projects.html azioni: ' + (ready ? seen : 'pagina non caricata')); }
  }
  // Rispondi per le issue dei Projects con needs-owner (issue 307): letta dal server, un riquadro per passo, un solo invio.
  {
    const errs = [];
    const wdir = env.TRACKER_PROJECTS_WRITES;
    for (const f of fs.readdirSync(wdir)) fs.rmSync(path.join(wdir, f));
    const go = async hash => { const b = c.once('Page.loadEventFired'); await c.send('Page.navigate', { url: 'about:blank' }); await b; const l = c.once('Page.loadEventFired'); await c.send('Page.navigate', { url: `${base}/projects.html${hash}` }); await l; };
    await go('#sumisura-9');
    await waitFor(() => evaluate(`!!document.querySelector('#pj-reply')`));
    // risponde al server finto: aspetta la richiesta read e scrive la risposta
    const answerRead = async () => {
      let rq; await waitFor(async () => { const f = fs.readdirSync(wdir).filter(x => x.endsWith('.req.json')); if (f.length) rq = JSON.parse(fs.readFileSync(path.join(wdir, f[0]), 'utf8')); return !!rq; }, 5000);
      return rq;
    };
    await evaluate(`document.querySelector('#pj-reply').click(); document.querySelector('#pj-reply').click()`);
    if (!await evaluate(`!!document.querySelector('.pj-wait')`)) errs.push('nessun indicatore di attesa dopo Rispondi');
    const rq = await answerRead();
    if (!rq || rq.action !== 'read' || rq.number !== 9) errs.push('richiesta read non messa in coda: ' + JSON.stringify(rq));
    else {
      fs.writeFileSync(path.join(wdir, rq.id + '.res.json'), JSON.stringify({ id: rq.id, ok: true, msg: 'letto', steps: ['(HITL) scegli A o B', '(HITL) conferma'], last: { by: 'bot', text: 'Serve il tuo ok <b>x</b>' }, needs_owner: true }));
      const shown = await waitFor(() => evaluate(`document.querySelectorAll('.reply-step').length === 2`), 8000);
      if (!shown) errs.push('i due riquadri non compaiono');
      else {
        if (fs.readdirSync(wdir).filter(x => x.endsWith('.req.json')).length !== 1) errs.push('tocchi ripetuti: più di una richiesta read');
        if (await evaluate(`document.querySelector('.pj-last').textContent`) !== 'Serve il tuo ok <b>x</b>') errs.push('ultimo commento non mostrato come testo');
        await evaluate(`(() => { document.querySelector('#pj-answer-send').click(); })()`);
        if (!/Scegli/.test(await evaluate(`document.querySelector('#drawer [role=status]').textContent`))) errs.push('invio vuoto non rifiutato');
        await evaluate(`(() => { const r = document.querySelectorAll('.reply-step'); r[0].querySelector('select').value = 'answer'; r[0].querySelector('textarea').value = 'A'; r[1].querySelector('select').value = 'done'; })()`);
        await evaluate(`document.querySelector('#pj-answer-send').click(); document.querySelector('#pj-answer-send').click()`);
        await sleep(800);
        const files = fs.readdirSync(wdir).filter(x => x.endsWith('.req.json') && x !== rq.id + '.req.json');
        const aq = files.length === 1 ? JSON.parse(fs.readFileSync(path.join(wdir, files[0]), 'utf8')) : {};
        if (aq.action !== 'answer' || JSON.stringify(aq.answers) !== JSON.stringify([{ text: '(HITL) scegli A o B', kind: 'answer', note: 'A' }, { text: '(HITL) conferma', kind: 'done', note: '' }])) errs.push('richiesta answer: ' + files.length + ' ' + JSON.stringify(aq));
      }
    }
    // niente Rispondi su una issue senza needs-owner o non fidata
    await go('#sumisura-8');
    await waitFor(() => evaluate(`!document.getElementById('drawer').hidden`));
    if (await evaluate(`!!document.querySelector('#pj-reply')`)) errs.push('Rispondi su una issue non fidata');
    if (errs.length) { failed++; console.log('FAIL rispondi Projects: ' + errs.join('; ')); } else console.log('ok rispondi Projects: lettura, due riquadri, invio unico con tocchi ripetuti');
  }
  // «Lavora su questa issue» per le issue dei Projects (issue 205): bottone solo se aperta e fidata; il server rifiuta il resto.
  {
    const errs = [];
    const post = body => evaluate(`fetch('/api/auto/run', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(${JSON.stringify(body)}) }).then(async r => [r.status, (await r.json().catch(() => ({}))).error || ''])`);
    for (const [id, want] of [['sumisura#8', 409], ['sumisura#6', 409], ['sumisura#99', 404], ['sumisura#x', 400], ['Sumisura#7', 400], ['altro#7', 404]]) {
      const [st] = await post({ issue: id });
      if (st !== want) errs.push(`${id}: ${st}, atteso ${want}`);
    }
    if (fs.existsSync(env.TRACKER_AUTO_REQUEST)) errs.push('una richiesta rifiutata è stata scritta');
    const loaded = c.once('Page.loadEventFired');
    await c.send('Page.navigate', { url: `${base}/projects.html` });
    await loaded;
    await waitFor(() => evaluate(`document.querySelectorAll('.pj-cards .card').length > 0`));
    const open = n => evaluate(`(() => { const c = [...document.querySelectorAll('.pj-cards .card')].find(x => x.textContent.includes(${JSON.stringify(n)})); if (!c) return false; c.click(); return !!document.querySelector('#pj-work'); })()`);
    if (await open('Issue di un estraneo')) errs.push('bottone su issue non fidata');
    if (!await open('Bug aperto')) errs.push('manca il bottone su issue fidata');
    else {
      await evaluate(`document.querySelector('#pj-work').click()`);
      await sleep(800);
      const rq = fs.existsSync(env.TRACKER_AUTO_REQUEST) ? JSON.parse(fs.readFileSync(env.TRACKER_AUTO_REQUEST, 'utf8')) : {};
      if (rq.issue !== 'sumisura#7') errs.push('richiesta: ' + JSON.stringify(rq));
      if (await evaluate(`!document.querySelector('#pj-work').disabled`)) errs.push('bottone ancora attivo dopo l\'invio');
      fs.rmSync(env.TRACKER_AUTO_REQUEST, { force: true });
    }
    if (errs.length) { failed++; console.log('FAIL lavora su issue dei Projects:'); for (const e of errs) console.log('    ' + e); }
    else console.log('ok lavora su issue dei Projects: fidata accettata, non fidata/chiusa/ignota/malformata rifiutate, richiesta scritta');
  }
  // Pagina Progetti come la board (issue 204, 203): sezioni per Progetto, card, drawer; tocchi ripetuti non duplicano; 390 e 1280 px, tema scuro; screenshot.
  for (const [w, hgt, mobile] of [[390, 800, true], [1280, 800, false]]) {
    await c.send('Emulation.setDeviceMetricsOverride', { width: w, height: hgt, deviceScaleFactor: 1, mobile });
    await c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
    const loaded = c.once('Page.loadEventFired');
    await c.send('Page.navigate', { url: `${base}/projects.html` });
    await loaded;
    const ready = await waitFor(() => evaluate(`document.querySelectorAll('.pj-cards .card').length > 0`));
    const errs = [];
    if (!ready) errs.push('pagina non caricata');
    else {
      const info = () => evaluate(`({ panels: document.querySelectorAll('.pj-panel').length, open: !document.getElementById('drawer').hidden, secs: document.querySelectorAll('.pj-sec').length })`);
      const sc = await info();
      if (sc.secs !== 1) errs.push(`sezioni ${sc.secs}, attesa 1`);
      errs.push(...await evaluate(`(() => { const e = [], W = innerWidth;
        if (document.documentElement.scrollWidth > W + 0.5) e.push('la pagina scorre in orizzontale');
        const cs = [...document.querySelectorAll('.pj-cards .card')];
        if (cs.length !== 3) e.push('card ' + cs.length + ', attese 3 (la chiusa è nascosta)');
        cs.forEach((x, k) => { const r = x.getBoundingClientRect(); if (r.right > W + 0.5 || r.left < -0.5) e.push('card fuori schermo'); if (k && r.top < cs[k-1].getBoundingClientRect().bottom - 0.5 && r.left <= cs[k-1].getBoundingClientRect().left) e.push('card sovrapposte'); });
        if (!document.querySelector('.pj-cards .lbl')) e.push('manca il chip etichetta');
        const bg = getComputedStyle(document.body).backgroundColor; if (bg !== 'rgb(14, 20, 36)') e.push('tema scuro non applicato: ' + bg);
        return e; })()`));
      for (const want of [1, 1, 1]) {
        await evaluate(`document.querySelector('.pj-cards .card').click()`);
        const got = await info();
        if (got.panels !== want || !got.open) errs.push(`dopo il tocco: ${got.panels} pannelli, drawer ${got.open}, attesi ${want}`);
      }
      const out = await evaluate(`[...document.querySelectorAll('#drawer .pj-panel button, #drawer .pj-panel input, #drawer .pj-panel textarea')].filter(b => b.getBoundingClientRect().right > window.innerWidth + 0.5).map(b => b.id || b.tagName).join()`);
      if (out) errs.push('fuori dallo schermo: ' + out);
      const shot = await c.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(SHOTS, `projects-${w}.png`), Buffer.from(shot.data, 'base64'));
      await evaluate(`document.querySelector('#drawer [data-close].btn').click()`);
      if ((await info()).open) errs.push('il drawer non si chiude');
      await evaluate(`document.querySelector('.pj-cards .card').click()`);
      await evaluate(`(() => { const s = document.getElementById('pj-closed'); s.checked = true; s.dispatchEvent(new Event('change')); })()`);
      const after = await info();
      if (after.open || after.panels) errs.push('il cambio filtro lascia il drawer aperto');
      if (await evaluate(`document.querySelectorAll('.pj-cards .card').length`) !== 4) errs.push('con «anche chiuse» attese 4 card');
    }
    if (errs.length) { failed++; console.log(`FAIL projects.html (${w}px): ` + errs.join('; ')); }
    else console.log(`ok projects.html (${w}px): sezioni, card, drawer, tocchi ripetuti, tema scuro`);
  }
  // Link diretto a una issue di un Project (issue 284): #sumisura-7 apre il drawer; id sconosciuto no; chiusura pulisce l'URL; riapertura dallo stesso link.
  for (const [w, hgt, mobile] of [[390, 800, true], [1280, 800, false]]) {
    await c.send('Emulation.setDeviceMetricsOverride', { width: w, height: hgt, deviceScaleFactor: 1, mobile });
    const errs = [];
    const go = async hash => { const b = c.once('Page.loadEventFired'); await c.send('Page.navigate', { url: 'about:blank' }); await b; const l = c.once('Page.loadEventFired'); await c.send('Page.navigate', { url: `${base}/projects.html${hash}` }); await l; await waitFor(() => evaluate(`document.querySelectorAll('.pj-cards .card').length > 0`)); };
    const info = () => evaluate(`({ panels: document.querySelectorAll('.pj-panel').length, open: !document.getElementById('drawer').hidden, id: document.getElementById('d-id').textContent, hash: location.hash })`);
    await go('#sumisura-8');
    let g = await info();
    if (!g.open || g.panels !== 1 || !/8/.test(g.id)) errs.push(`da URL: ${JSON.stringify(g)}`);
    await evaluate(`document.querySelector('#drawer [data-close].btn').click()`);
    g = await info();
    if (g.open || g.hash) errs.push(`dopo la chiusura: ${JSON.stringify(g)}`);
    await evaluate(`location.hash = '#sumisura-8'`);
    await waitFor(() => evaluate(`!document.getElementById('drawer').hidden`));
    g = await info();
    if (!g.open || g.panels !== 1) errs.push(`riapertura: ${JSON.stringify(g)}`);
    await go('#sumisura-6');
    g = await info();
    if (!g.open || g.panels !== 1) errs.push(`issue chiusa da URL: ${JSON.stringify(g)}`);
    await go('#sumisura-999');
    g = await info();
    if (g.open || g.panels) errs.push(`id sconosciuto apre il drawer: ${JSON.stringify(g)}`);
    if (errs.length) { failed++; console.log(`FAIL projects.html link diretto (${w}px): ` + errs.join('; ')); }
    else console.log(`ok projects.html link diretto (${w}px): apre, chiude e riapre, id sconosciuto ignorato`);
  }
  // Strategia della coda (issue 225): pagina, anteprima = lo stesso selettore di ops-auto, salva con tocchi ripetuti, config invalida rifiutata; 390 e 1280 px.
  for (const [w, hgt, mobile] of [[390, 800, true], [1280, 800, false]]) {
    await c.send('Emulation.setDeviceMetricsOverride', { width: w, height: hgt, deviceScaleFactor: 1, mobile });
    await c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
    fs.rmSync(path.join(tmp, 'queue.json'), { force: true });
    const loaded = c.once('Page.loadEventFired');
    await c.send('Page.navigate', { url: `${base}/queue.html` });
    await loaded;
    const errs = [];
    if (!await waitFor(() => evaluate(`document.querySelectorAll('#qs-sources .qs-src-row').length > 0 && document.querySelectorAll('#qs-preview li').length > 0`))) errs.push('pagina non caricata');
    else {
      const prev = () => evaluate(`[...document.querySelectorAll('#qs-preview li b')].map(b => b.textContent).join(' ')`);
      const cli = cfgFile => execFileSync(process.execPath, [path.join(__dirname, '..', 'tracker', 'issues.js'), '--order', env.TRACKER_REPO, '--config', cfgFile],
        { encoding: 'utf8', input: execFileSync(process.execPath, [path.join(__dirname, '..', 'tracker', 'issues.js'), '--queue', env.TRACKER_REPO], { encoding: 'utf8', env: { ...process.env, HS_QUEUE_PROJECTS_JSON: pjFile, HS_PROJECTS_FILE: pjList } }).split('\n').filter(Boolean).map(x => 'r ' + x).join('\n'),
        env: { ...process.env, HS_QUEUE_PROJECTS_JSON: pjFile, HS_QUEUE_RR: path.join(tmp, 'none') } }).split('\n').filter(Boolean).slice(0, 10)
        .map(x => /\.md$/.test(x) ? x.split('-')[0] : x.replace(/-(\d+)$/, '#$1')).join(' ');
      errs.push(...await evaluate(`(() => { const e = [], W = innerWidth;
        if (document.documentElement.scrollWidth > W + 0.5) e.push('la pagina scorre in orizzontale');
        for (const x of document.querySelectorAll('#qs-form input, #qs-form button')) { const r = x.getBoundingClientRect(); if (r.right > W + 0.5 || r.left < -0.5) e.push('fuori schermo: ' + (x.id || x.name)); if (r.height < 20) e.push('troppo basso: ' + (x.id || x.name)); }
        if (getComputedStyle(document.body).backgroundColor !== 'rgb(14, 20, 36)') e.push('tema scuro non applicato');
        return e; })()`));
      const rot = await prev();
      fs.writeFileSync(path.join(tmp, 'rot.json'), JSON.stringify({ strategy: 'rotation', urgent_first: false, focus: '', sources: {} }));
      if (rot !== cli(path.join(tmp, 'rot.json'))) errs.push('anteprima rotazione diversa da ops-auto: ' + rot + ' | ' + cli(path.join(tmp, 'rot.json')));
      // Focus sul Project: l'anteprima cambia senza salvare, e coincide col selettore di ops-auto.
      await evaluate(`(() => { const r = document.querySelector('input[name=strategy][value=focus]'); r.click(); const f = [...document.querySelectorAll('input[name=focus]')].find(x => x.value !== 'home-server'); f.click(); })()`);
      const chosen = await evaluate(`document.querySelector('input[name=focus]:checked').value`);
      await waitFor(async () => (await prev()) !== rot);
      const foc = await prev();
      fs.writeFileSync(path.join(tmp, 'foc.json'), JSON.stringify({ strategy: 'focus', urgent_first: false, focus: chosen, sources: {} }));
      if (foc === rot) errs.push('l’anteprima non cambia con la strategia');
      if (foc !== cli(path.join(tmp, 'foc.json'))) errs.push('anteprima focus diversa da ops-auto: ' + foc + ' | ' + cli(path.join(tmp, 'foc.json')));
      if (fs.existsSync(path.join(tmp, 'queue.json'))) errs.push('l’anteprima ha salvato la configurazione');
      for (let k = 0; k < 3; k++) await evaluate(`document.querySelector('#qs-form button[type=submit]').click()`);
      if (!await waitFor(() => fs.existsSync(path.join(tmp, 'queue.json')))) errs.push('configurazione non salvata');
      else if (JSON.parse(fs.readFileSync(path.join(tmp, 'queue.json'), 'utf8')).strategy !== 'focus') errs.push('strategia salvata sbagliata');
      await waitFor(() => evaluate(`document.getElementById('qs-ok').textContent === 'Salvato'`));
      // Peso fuori limite: errore a schermo, file invariato.
      const before = fs.readFileSync(path.join(tmp, 'queue.json'), 'utf8');
      await evaluate(`(() => { document.querySelector('input[name=strategy][value=weighted]').click(); const w = document.querySelector('#qs-sources input[type=number]'); w.value = 9; w.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#qs-form button[type=submit]').click(); })()`);
      if (!await waitFor(() => evaluate(`document.getElementById('qs-msg').textContent.length > 0`))) errs.push('nessun errore per il peso 9');
      if (fs.readFileSync(path.join(tmp, 'queue.json'), 'utf8') !== before) errs.push('config invalida salvata');
      const shot = await c.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(SHOTS, `queue-${w}.png`), Buffer.from(shot.data, 'base64'));
    }
    if (errs.length) { failed++; console.log(`FAIL queue.html (${w}px): ` + errs.join('; ')); }
    else console.log(`ok queue.html (${w}px): anteprima = selettore di ops-auto, salva, tocchi ripetuti, config invalida rifiutata`);
  }
  // Card Rilasci (issue 209): annuncio con novità in italiano, «Rimanda» con tocchi ripetuti = una sola richiesta; 390 e 1280 px, tema scuro.
  for (const [w, hgt, mobile] of [[390, 800, true], [1280, 800, false]]) {
    await c.send("Emulation.setDeviceMetricsOverride", { width: w, height: hgt, deviceScaleFactor: 1, mobile });
    await c.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
    fs.rmSync(path.join(tmp, "rreq", "sumisura.req.json"), { force: true });
    const loaded = c.once("Page.loadEventFired");
    await c.send("Page.navigate", { url: `${base}/projects.html` });
    await loaded;
    const ready = await waitFor(() => evaluate(`document.querySelectorAll(".rel-card").length > 0`));
    const errs = [];
    if (!ready) errs.push("card non caricata");
    else {
      errs.push(...await evaluate(`(() => { const e = [], W = innerWidth, c = document.querySelector(".rel-card"), t = c.textContent;
        if (document.documentElement.scrollWidth > W + 0.5) e.push("la pagina scorre in orizzontale");
        const r = c.getBoundingClientRect(); if (r.right > W + 0.5 || r.left < -0.5) e.push("card fuori schermo");
        if (!/v0[.]5[.]0/.test(t) || !/Esce tra 2[0-9] h/.test(t)) e.push("versione o ore mancanti: " + t.slice(0, 80));
        if (!/Novità/.test(t) || !/Correzioni/.test(t) || !/cv: nuovo modello/.test(t) || /abc1234/.test(t)) e.push("novità non leggibili");
        if (!/Ultima release: v0[.]4[.]0 del 1 ottobre 2026/.test(t)) e.push("ultima release: " + t);
        if (c.querySelector("b")) e.push("HTML del changelog interpretato");
        const b = c.querySelector("#rel-postpone-sumisura"); if (!b) e.push("manca Rimanda"); else { const q = b.getBoundingClientRect(); if (q.right > W + 0.5) e.push("Rimanda fuori schermo"); }
        if (getComputedStyle(document.body).backgroundColor !== "rgb(14, 20, 36)") e.push("tema scuro non applicato");
        return e; })()`));
      await evaluate(`(() => { const b = document.querySelector("#rel-postpone-sumisura"); b.click(); b.click(); b.click(); })()`);
      await sleep(2500);
      const files = fs.readdirSync(path.join(tmp, "rreq"));
      if (files.join() !== "sumisura.req.json") errs.push("richieste: " + files.join());
      const after = await evaluate(`({ cards: document.querySelectorAll(".rel-card").length, dis: document.querySelector("#rel-postpone-sumisura").disabled, txt: document.querySelector(".rel-card").textContent })`);
      if (after.cards !== 1) errs.push("card duplicate: " + after.cards);
      if (!after.dis || !/Richiesta di rinvio inviata/.test(after.txt)) errs.push("dopo Rimanda il bottone resta attivo o manca il testo");
      const shot = await c.send("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(path.join(SHOTS, `rilasci-${w}.png`), Buffer.from(shot.data, "base64"));
    }
    if (errs.length) { failed++; console.log(`FAIL rilasci (${w}px): ` + errs.join("; ")); }
    else console.log(`ok rilasci (${w}px): annuncio, novità, Rimanda con tocchi ripetuti, tema scuro`);
  }
  await c.send('Emulation.setEmulatedMedia', { features: [] });
  // Impostazioni (issue 223): essenziali in vista, «Avanzate» chiusa, «?» un pannello alla volta, salvataggio di un valore avanzato.
  for (const k of CASES.filter(k => !k.active && !k.open)) {
    await c.send('Emulation.setDeviceMetricsOverride', { width: k.width, height: k.height, deviceScaleFactor: 1, mobile: k.mobile });
    const loaded = c.once('Page.loadEventFired');
    await c.send('Page.navigate', { url: `${base}/settings.html` });
    await loaded;
    const ready = await waitFor(() => evaluate(`!!document.querySelector('#st-adv')`));
    if (!ready) { failed++; console.log(`FAIL impostazioni (${k.name}): pagina non caricata`); continue; }
    const errs = [];
    const st = () => evaluate(`({ adv: document.querySelector('#st-adv').open, vis: [...document.querySelectorAll('.st-row')].filter(r => r.checkVisibility({ contentVisibilityAuto: true, visibilityProperty: true })).length,
      open: [...document.querySelectorAll('.st-panel')].filter(p => !p.hidden).length, over: document.documentElement.scrollWidth > innerWidth })`);
    let g = await st();
    if (g.adv) errs.push('Avanzate aperta di default');
    if (g.vis < 1 || g.vis > 6) errs.push(`essenziali in vista: ${g.vis}`);
    const tap = i => evaluate(`document.querySelectorAll('.st-help')[${i}].click(), 0`);
    await tap(0); g = await st(); if (g.open !== 1) errs.push('«?» non apre il pannello');
    await tap(0); g = await st(); if (g.open !== 0) errs.push('secondo tocco non chiude');
    await tap(0); await tap(1); g = await st(); if (g.open !== 1) errs.push('due pannelli aperti insieme');
    await evaluate(`document.body.click(), 0`); g = await st(); if (g.open !== 0) errs.push('tocco fuori non chiude');
    await evaluate(`document.querySelector('#st-adv > summary').click(), 0`); g = await st();
    if (!g.adv || g.vis <= 6) errs.push('Avanzate non si apre');
    if (g.over) errs.push('scroll orizzontale');
    await evaluate(`document.querySelector('#st-adv > summary').click(), 0`); g = await st();
    if (g.adv) errs.push('Avanzate non si richiude');
    await evaluate(`document.querySelector('#st-adv > summary').click(), 0`);
    await fill('#st-HS_BACKLOG_STALE_DAYS', '45');
    await evaluate(`document.querySelector('#st-form .st-actions button').click(), 0`);
    const saved = await waitFor(() => evaluate(`!!document.querySelector('#row-HS_BACKLOG_STALE_DAYS .st-dot')`));
    if (!saved) errs.push('valore avanzato non salvato (manca il pallino): ' + await evaluate(`document.querySelector('#st-msg').textContent + '|' + document.querySelector('#st-ok').textContent + '|' + document.querySelector('#st-HS_BACKLOG_STALE_DAYS').value`));
    g = await st(); if (!g.adv) errs.push('Avanzate si chiude dopo il salvataggio');
    const shot = await c.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SHOTS, `impostazioni-${k.name}.png`), Buffer.from(shot.data, 'base64'));
    await evaluate(`fetch('/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ values: { HS_BACKLOG_STALE_DAYS: null } }) }).then(() => 0)`);
    if (errs.length) { failed++; console.log(`FAIL impostazioni (${k.name}):`); for (const e of errs) console.log('    ' + e); }
    else console.log(`ok impostazioni (${k.name}): essenziali, «?» uno alla volta, Avanzate, salvataggio`);
  }
  // Barre dei limiti (issue 179): due segni sulla barra settimanale (programmati 50%, manuale 80%), età del dato; un solo segno se uguali.
  for (const k of CASES.filter(k => !k.active && !k.open)) {
    await c.send('Emulation.setDeviceMetricsOverride', { width: k.width, height: k.height, deviceScaleFactor: 1, mobile: k.mobile });
    const loaded = c.once('Page.loadEventFired');
    await c.send('Page.navigate', { url: `${base}/auto.html` });
    await loaded;
    const ready = await waitFor(() => evaluate(`typeof renderGates === 'function' && !!document.querySelector('#au-limits')`));
    if (!ready) { failed++; console.log(`FAIL limiti (${k.name}): pagina /auto.html non caricata`); continue; }
    const got = await evaluateRead(`(() => { const now = Math.floor(Date.now() / 1000), out = {};
      const run = (quotaManualMax, at) => { renderGates({ repo: { dirty: false, freeAt: 0 }, counts: {}, gates: { quotaMax: 50, quotaManualMax, perRun: 1,
        week: { util: 30, reset: now + 86400, at }, five: null } });
        const t = document.querySelector('#au-limits .lim'), m = [...t.querySelectorAll('.lim-max')];
        const tr = t.querySelector('.lim-track').getBoundingClientRect();
        return { n: m.length, pos: m.map(e => Math.round((e.getBoundingClientRect().left - tr.left) / tr.width * 100)),
          sub: t.querySelector('.lim-sub').textContent, stale: !!t.querySelector('.lim-stale'), inside: t.getBoundingClientRect().right <= innerWidth }; };
      out.two = run(80, now - 60); out.same = run(50, now - 60); out.old = run(80, now - 3 * 3600); return out; })()`);
    const errs = [];
    if (got.two.n !== 2 || Math.abs(got.two.pos[0] - 50) > 2 || Math.abs(got.two.pos[1] - 80) > 2) errs.push(`segni 50/80: ${JSON.stringify(got.two.pos)}`);
    if (!/programmati 50%.*manuale 80%/.test(got.two.sub) || !/dato delle \d\d:\d\d/.test(got.two.sub)) errs.push(`testo: «${got.two.sub}»`);
    if (got.same.n !== 1) errs.push(`limiti uguali: ${got.same.n} segni, atteso 1`);
    if (!got.old.stale || !/dato .* fa/.test(got.old.sub)) errs.push(`dato vecchio non segnalato: «${got.old.sub}»`);
    if (!got.two.inside) errs.push('barra fuori dallo schermo');
    if (errs.length) { failed++; console.log(`FAIL limiti (${k.name}):`); for (const e of errs) console.log('    ' + e); }
    else console.log(`ok limiti (${k.name}): due segni 50/80, un solo segno se uguali, età del dato`);
  }
  // Stato «quota» (issue 727): testo diverso se è superato solo il limite dei programmati o anche quello manuale.
  for (const k of CASES.filter(k => !k.active && !k.open)) {
    await c.send('Emulation.setDeviceMetricsOverride', { width: k.width, height: k.height, deviceScaleFactor: 1, mobile: k.mobile });
    const loaded = c.once('Page.loadEventFired');
    await c.send('Page.navigate', { url: `${base}/auto.html` });
    await loaded;
    const ready = await waitFor(() => evaluate(`typeof renderHero === 'function' && !!document.querySelector('#au-hero')`));
    if (!ready) { failed++; console.log(`FAIL testo quota (${k.name}): pagina /auto.html non caricata`); continue; }
    const got = await evaluateRead(`(() => { const now = Math.floor(Date.now() / 1000), out = {};
      const run = (manualUntil, util) => { renderHero({ code: 'quota', repo: { dirty: false, freeAt: 0 }, counts: {}, queueTotal: 1, nextSlot: now + 600,
        gates: { quotaMax: 75, quotaManualMax: 80, week: { util, reset: now + 86400 }, quotaUntil: now + 86400, manualQuotaUntil: manualUntil } });
        const l = document.querySelector('#au-hero .hero-line'), b = document.querySelector('#au-hero .au-start');
        return { text: l.textContent, off: b.disabled, inside: l.getBoundingClientRect().right <= innerWidth , reset: (() => { const r = document.querySelector('#au-hero .au-reset'); return r ? r.getBoundingClientRect().right <= innerWidth : null; })() }; };
      out.sched = run(null, 77); out.manual = run(now + 86400, 84); return out; })()`);
    const errs = [];
    if (!/fino al limite per l'avvio manuale \(80%/.test(got.sched.text) || got.sched.off) errs.push(`solo programmati: «${got.sched.text}»`);
    if (!/al 84%, oltre anche il limite per l'avvio manuale \(80%\)\. Riparte da solo .*alza il limite manuale/.test(got.manual.text) || !got.manual.off) errs.push(`oltre il manuale: «${got.manual.text}»`);
    if (got.sched.reset !== null) errs.push('«Ho azzerato la quota» presente con il solo limite dei programmati');
    if (got.manual.reset !== true) errs.push('«Ho azzerato la quota» assente o fuori dallo schermo oltre il limite manuale');
    if (/avvia un giro a mano/.test(got.sched.text + got.manual.text)) errs.push('consiglio vecchio ancora presente');
    if (!got.sched.inside || !got.manual.inside) errs.push('testo fuori dallo schermo');
    if (errs.length) { failed++; console.log(`FAIL testo quota (${k.name}):`); for (const e of errs) console.log('    ' + e); }
    else console.log(`ok testo quota (${k.name}): due testi distinti, pulsante coerente`);
  }
  // Consumo per backend (issue 253): una riga per backend con run, token e costo; nascosta senza dati; nessun overflow.
  for (const k of CASES.filter(k => !k.active && !k.open)) {
    await c.send('Emulation.setDeviceMetricsOverride', { width: k.width, height: k.height, deviceScaleFactor: 1, mobile: k.mobile });
    const loaded = c.once('Page.loadEventFired');
    await c.send('Page.navigate', { url: `${base}/auto.html` });
    await loaded;
    const ready = await waitFor(() => evaluate(`typeof renderBackends === 'function' && !!document.querySelector('#au-backends')`));
    if (!ready) { failed++; console.log(`FAIL consumo per backend (${k.name}): pagina /auto.html non caricata`); continue; }
    const got = await evaluateRead(`(() => { const el = document.querySelector('#au-backends');
      renderBackends({ backends: { days: 7, by: { headless: { runs: 3, turns: 40, cost: 1.5, in: 1200, out: 90000, cacheRead: 2500000, cacheWrite: 30000 } } } });
      const shown = { hidden: el.hidden, rows: el.querySelectorAll('.irow').length, text: el.textContent, inside: el.getBoundingClientRect().right <= innerWidth };
      renderBackends({ backends: { days: 7, by: {} } }); shown.emptyHidden = el.hidden; return shown; })()`);
    const errs = [];
    if (got.hidden || got.rows !== 1) errs.push(`righe: ${got.rows}, nascosta: ${got.hidden}`);
    if (!/Claude Code/.test(got.text) || !/3 run/.test(got.text) || !/2\.5M/.test(got.text) || !/\$1\.50/.test(got.text)) errs.push(`testo: «${got.text}»`);
    if (!got.emptyHidden) errs.push('senza dati la sezione resta visibile');
    if (!got.inside) errs.push('sezione fuori dallo schermo');
    if (errs.length) { failed++; console.log(`FAIL consumo per backend (${k.name}):`); for (const e of errs) console.log('    ' + e); }
    else console.log(`ok consumo per backend (${k.name}): una riga per backend, token e costo, nascosta senza dati`);
  }
  // Coda con voci in attesa (issue 259): la prima voce è «la prossima», quelle con PR/pausa/senza CI stanno sotto, grigie, con il motivo; nessun overflow.
  for (const k of CASES.filter(k => !k.active && !k.open)) {
    await c.send('Emulation.setDeviceMetricsOverride', { width: k.width, height: k.height, deviceScaleFactor: 1, mobile: k.mobile });
    const loaded = c.once('Page.loadEventFired');
    await c.send('Page.navigate', { url: `${base}/auto.html` });
    await loaded;
    const ready = await waitFor(() => evaluate(`typeof renderQueue === 'function' && !!document.querySelector('#au-queue')`));
    if (!ready) { failed++; console.log(`FAIL coda in attesa (${k.name}): pagina /auto.html non caricata`); continue; }
    const got = await evaluateRead(`(() => { const el = document.querySelector('#au-queue');
      renderQueue({ code: 'idle', repo: { dirty: false, freeAt: 0 }, counts: {}, gates: {}, queueTotal: 1, queue: [{ id: '200', title: 'Una issue', priority: 'none', monitor: false }],
        waiting: [{ id: 'library#8', title: 'In attesa di merge', why: 'pr', pr: '12' }, { id: 'beta#3', title: 'Senza CI', why: 'ci' }, { id: 'beta#4', title: 'Pausa', why: 'hold' }] });
      return { next: el.querySelectorAll('.queue:not(.q-wait) .next').length, nextText: el.querySelector('.next').textContent,
        wait: [...el.querySelectorAll('.q-wait li')].map(l => l.textContent), link: el.querySelector('.q-wait a.ilink').getAttribute('href'), go: el.querySelectorAll('.q-wait .q-go').length, inside: el.getBoundingClientRect().right <= innerWidth && document.documentElement.scrollWidth <= innerWidth }; })()`);
    const errs = [];
    if (got.next !== 1 || /library/.test(got.nextText)) errs.push(`prossima: ${got.next} «${got.nextText}»`);
    if (got.wait.length !== 3 || !/merge #12/.test(got.wait[0]) || !/aspetta la CI/.test(got.wait[1]) || !/in pausa/.test(got.wait[2])) errs.push(`in attesa: ${JSON.stringify(got.wait)}`);
    if (got.link !== '/projects.html#library-8') errs.push(`link issue di Project: ${got.link}`);
    if (got.go) errs.push('le voci in attesa hanno «Avvia»');
    if (!got.inside) errs.push('fuori dallo schermo');
    if (errs.length) { failed++; console.log(`FAIL coda in attesa (${k.name}):`); for (const e of errs) console.log('    ' + e); }
    else console.log(`ok coda in attesa (${k.name}): la prossima non è in attesa, motivo mostrato, nessun overflow`);
  }
  // Ultima issue lavorata (issue 558): titolo, esito e fine nella scheda; titolo lungo a capo; senza lastRun la scheda non c'è.
  for (const k of CASES.filter(k => !k.active && !k.open)) {
    await c.send('Emulation.setDeviceMetricsOverride', { width: k.width, height: k.height, deviceScaleFactor: 1, mobile: k.mobile });
    const loaded = c.once('Page.loadEventFired');
    await c.send('Page.navigate', { url: `${base}/auto.html` });
    await loaded;
    const ready = await waitFor(() => evaluate(`typeof renderCurrent === 'function' && !!document.querySelector('#au-current')`));
    if (!ready) { failed++; console.log(`FAIL ultima issue (${k.name}): pagina /auto.html non caricata`); continue; }
    const got = await evaluateRead(`(() => { const el = document.querySelector('#au-current');
      const lr = { total: 3, counts: { read: 2 }, tools: [], todo: [], cost: 0.1, id: '558', title: 'Un titolo molto lungo '.repeat(8), outcome: 'closed', end: Math.floor(Date.now() / 1000) - 600 };
      renderCurrent({ current: null, lastRun: lr });
      const a = el.querySelector('.last-who a.ilink');
      const r = { hidden: el.hidden, href: a && a.getAttribute('href'), text: el.textContent, inside: el.getBoundingClientRect().right <= innerWidth && document.documentElement.scrollWidth <= innerWidth, wrap: a ? a.getBoundingClientRect().height > 30 : false };
      renderCurrent({ current: null, lastRun: null }); r.noneHidden = el.hidden; return r; })()`);
    const errs = [];
    if (got.hidden || got.href !== '/#558') errs.push(`link: ${got.href}`);
    if (!/Un titolo molto lungo/.test(got.text) || !/finita 10m|finita 10 m|finita/.test(got.text)) errs.push(`testo: «${got.text.slice(0, 160)}»`);
    if (!got.wrap) errs.push('titolo lungo non va a capo');
    if (!got.inside) errs.push('fuori dallo schermo');
    if (!got.noneHidden) errs.push('senza lastRun la scheda resta');
    if (errs.length) { failed++; console.log(`FAIL ultima issue (${k.name}):`); for (const e of errs) console.log('    ' + e); }
    else console.log(`ok ultima issue (${k.name}): titolo, esito e fine, a capo, nascosta senza dati`);
  }
  // Coda vuota (issue 269): senza voci e senza `waiting` la sezione non mostra «null»/«undefined».
  for (const k of CASES.filter(k => !k.active && !k.open)) {
    await c.send('Emulation.setDeviceMetricsOverride', { width: k.width, height: k.height, deviceScaleFactor: 1, mobile: k.mobile });
    const loaded = c.once('Page.loadEventFired');
    await c.send('Page.navigate', { url: `${base}/auto.html` });
    await loaded;
    const ready = await waitFor(() => evaluate(`typeof renderQueue === 'function' && !!document.querySelector('#au-queue')`));
    if (!ready) { failed++; console.log(`FAIL coda vuota (${k.name}): pagina /auto.html non caricata`); continue; }
    let got;
    for (let i = 0; i < 5 && !got; i++) { if (i) await sleep(500); got = await evaluate(`(() => { const el = document.querySelector('#au-queue');
      const st = { code: 'idle', repo: { dirty: false, freeAt: 0 }, counts: {}, gates: {}, queueTotal: 0, queue: [] };
      renderQueue(st); const a = el.textContent; renderQueue({ ...st, waiting: [] }); const b = el.textContent;
      return { a, b, inside: document.documentElement.scrollWidth <= innerWidth }; })()`); }
    if (!got) { failed++; console.log(`FAIL coda vuota (${k.name}): la pagina non ha risposto`); continue; }
    const bad = t => /null|undefined/.test(t) || !/Niente in coda/.test(t);
    if (bad(got.a) || bad(got.b) || !got.inside) { failed++; console.log(`FAIL coda vuota (${k.name}): «${got.a}» «${got.b}» overflow ${!got.inside}`); }
    else console.log(`ok coda vuota (${k.name}): «Niente in coda» senza null/undefined`);
  }
  // Segnali (issue 298): tutti i segnali, quelli sopra soglia in cima; «Nessun dato» senza file; dettagli al tocco; nessun overflow.
  for (const k of CASES.filter(k => !k.active && !k.open)) {
    await c.send('Emulation.setDeviceMetricsOverride', { width: k.width, height: k.height, deviceScaleFactor: 1, mobile: k.mobile });
    const loaded = c.once('Page.loadEventFired');
    await c.send('Page.navigate', { url: `${base}/auto.html` });
    await loaded;
    const ready = await waitFor(() => evaluate(`typeof renderSignals === 'function' && !!document.querySelector('#au-signals')`));
    if (!ready) { failed++; console.log(`FAIL segnali (${k.name}): pagina /auto.html non caricata`); continue; }
    const got = await evaluateRead(`(() => { const el = document.querySelector('#au-signals');
      renderSignals({ v: 1, missing: true }); const none = el.textContent;
      renderSignals({ v: 1, generated: new Date().toISOString(), signals: [
        { id: 'sig-errors', over: false, count: 0, threshold: 2 },
        { id: 'sig-retries', over: true, issues: ['12', '34'], count: 2, threshold: 2 },
        { id: 'sig-unknown', over: true },
        { id: 'sig-denied', over: true, count: 5, byTool: { Bash: 5 }, threshold: 3 }] });
      const rows = [...el.querySelectorAll('.sig')];
      const r = { none, ids: rows.map(d => d.dataset.sig), over: rows.map(d => d.classList.contains('over')),
        closed: rows[0].open, links: [...rows[0].querySelectorAll('a.ilink')].map(a => a.getAttribute('href')) };
      rows[0].querySelector('summary').click(); r.openAfter = rows[0].open; rows[0].querySelector('summary').click(); r.closedAgain = !rows[0].open;
      r.inside = document.documentElement.scrollWidth <= innerWidth; return r; })()`);
    const errs = [];
    if (!/Nessun dato/.test(got.none)) errs.push(`senza file: «${got.none}»`);
    if (got.ids.join() !== 'sig-retries,sig-denied,sig-errors' || got.over.join() !== 'true,true,false') errs.push(`ordine: ${got.ids} ${got.over}`);
    if (got.closed || !got.openAfter || !got.closedAgain) errs.push('il tocco non apre/chiude i dettagli');
    if (got.links.join() !== '/#12,/#34') errs.push(`link: ${got.links}`);
    if (!got.inside) errs.push('overflow');
    if (errs.length) { failed++; console.log(`FAIL segnali (${k.name}):`); for (const e of errs) console.log('    ' + e); }
    else console.log(`ok segnali (${k.name}): sopra soglia in cima, «Nessun dato», dettagli al tocco, nessun overflow`);
  }
  // Attività programmate (issue 224): aperta da sola solo la categoria con un errore, le altre si aprono al tocco, nessun overflow.
  for (const k of CASES.filter(k => !k.active && !k.open)) {
    await c.send('Emulation.setDeviceMetricsOverride', { width: k.width, height: k.height, deviceScaleFactor: 1, mobile: k.mobile });
    const loaded = c.once('Page.loadEventFired');
    await c.send('Page.navigate', { url: `${base}/jobs.html` });
    await loaded;
    const ready = await waitFor(() => evaluate(`document.querySelectorAll('.jb-cat').length === 2`));
    if (!ready) { failed++; console.log(`FAIL attività programmate (${k.name}): pagina non caricata`); continue; }
    const errs = [];
    const st = () => evaluate(`({ open: [...document.querySelectorAll('.jb-cat')].map(d => d.id + ':' + d.open).join(), vis: [...document.querySelectorAll('.jb-job')].filter(r => r.checkVisibility()).length, over: document.documentElement.scrollWidth > innerWidth, txt: document.querySelector('.jb-cat summary').textContent })`);
    let g = await st();
    if (g.open !== 'backup:true,sistema:false') errs.push(`aperte: ${g.open}`);
    if (g.vis !== 3) errs.push(`attività in vista: ${g.vis}`);
    if (!/1 con errore/.test(g.txt)) errs.push(`titolo: ${g.txt}`);
    await evaluate(`document.querySelectorAll('.jb-cat summary')[1].click(), 0`); g = await st();
    if (g.vis !== 5 || g.over) errs.push(`dopo il tocco: in vista ${g.vis}, overflow ${g.over}`);
    await evaluate(`document.querySelectorAll('.jb-cat summary')[1].click(), 0`); g = await st();
    if (g.vis !== 3) errs.push(`dopo il secondo tocco: in vista ${g.vis}`);
    const shot = await c.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SHOTS, `attivita-${k.name}.png`), Buffer.from(shot.data, 'base64'));
    if (errs.length) { failed++; console.log(`FAIL attività programmate (${k.name}):`); for (const e of errs) console.log('    ' + e); }
    else console.log(`ok attività programmate (${k.name}): solo la categoria con errori aperta, tocchi ripetuti, nessun overflow`);
  }
  // Domande a flashcard (issue 352): layout at phone widths, then the flow: Salta/Indietro, Rispondi (double tap = one send),
  // Fatto, 409 on a changed issue, «Non ancora», a Project card through the write queue, end of the queue.
  {
    const wdir = env.TRACKER_PROJECTS_WRITES;
    for (const f of fs.readdirSync(wdir)) fs.rmSync(path.join(wdir, f));
    const nav = async () => { const l = c.once('Page.loadEventFired'); await c.send('Page.navigate', { url: `${base}/domande.html` }); await l; await waitFor(() => evaluate(`!!document.querySelector('.dq-card')`)); };
    const errs = [];
    // own questions only: the other issues of the fixture lose theirs
    const odir = path.join(env.TRACKER_REPO, 'issues/open');
    for (const f of fs.readdirSync(odir)) { const t = fs.readFileSync(path.join(odir, f), 'utf8'); if (/\(HITL\)|^Blocked on: user/m.test(t)) fs.rmSync(path.join(odir, f)); }
    fs.writeFileSync(path.join(odir, '030-domande-prova.md'), '# Domande prova\n\nOpened: 2026-01-01\nBlocked on: user (passi)\nStatus: in-progress\n\nContesto <b>lungo</b>.\n\n## Esecuzione\n- [ ] (HITL) Primo? (perché)\n- [ ] (HITL) Secondo? (perché)\n- [ ] (HITL) Terzo? (perché)\n');
    fs.writeFileSync(path.join(odir, '031-solo-prosa.md'), '# Solo prosa\n\nOpened: 2026-01-01\nBlocked on: user (domanda)\nStatus: todo\n\nUna domanda in prosa.\n');
    for (const w of [390, 360, 340]) {
      await c.send('Emulation.setDeviceMetricsOverride', { width: w, height: 800, deviceScaleFactor: 1, mobile: true });
      await nav();
      const g = await evaluate(`({ over: document.documentElement.scrollWidth > innerWidth, n: document.getElementById('dq-count').textContent, btns: [...document.querySelectorAll('.dq-actions .btn')].filter(b => !b.hidden).map(b => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.width > 40; }).every(Boolean) })`);
      if (g.over || !g.btns || g.n !== '1 di 5') errs.push(`${w}px: ${JSON.stringify(g)}`);
      fs.writeFileSync(path.join(SHOTS, `domande-${w}.png`), Buffer.from((await c.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    }
    await c.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await nav();
    const st = () => evaluate(`({ n: document.getElementById('dq-count').textContent, t: (document.querySelector('.dq-title') || {}).textContent, q: (document.getElementById('dq-q') || {}).textContent, out: (document.getElementById('dq-out') || {}).textContent })`);
    const click = id => evaluate(`document.getElementById('${id}').click()`);
    const waitCard = n => waitFor(async () => (await st()).n === n, 6000);
    let s = await st();
    if (s.t !== 'Domande prova' || !/^\(HITL\) Primo/.test(s.q)) errs.push('prima carta: ' + JSON.stringify(s));
    if (await evaluate(`document.querySelector('.dq-ctx').textContent`) !== 'Contesto <b>lungo</b>.') errs.push('contesto non mostrato come testo');
    await click('dq-skip'); await waitCard('2 di 5');
    s = await st();
    if (!/^\(HITL\) Secondo/.test(s.q)) errs.push('seconda carta: ' + JSON.stringify(s));
    await click('dq-back'); if (!await waitCard('1 di 5')) errs.push('Indietro non torna');
    await click('dq-skip'); await waitCard('2 di 5');
    // risposta vuota rifiutata; doppio tocco = un solo invio
    await click('dq-answer');
    if (!/Scrivi/.test((await st()).out)) errs.push('risposta vuota non rifiutata');
    await evaluate(`document.getElementById('dq-text').value = 'la seconda'; document.getElementById('dq-answer').click(); document.getElementById('dq-answer').click()`);
    if (!await waitCard('3 di 5')) errs.push('dopo Rispondi non passa alla successiva');
    const issue030 = () => evaluate(`fetch('/api/issues/030', { credentials: 'same-origin' }).then(r => r.json())`);
    let d = await issue030();
    if (d.commentList.length !== 1 || !/Secondo/.test(d.commentList[0].text) || !/la seconda/.test(d.commentList[0].text)) errs.push('doppio tocco: ' + d.commentList.length + ' commenti');
    // Fatto sul terzo passo (la versione è stata aggiornata dalla risposta precedente: niente 409)
    await click('dq-done');
    if (!await waitCard('4 di 5')) errs.push('Fatto non passa alla successiva: ' + JSON.stringify(await st()));
    d = await issue030();
    if (!/\[x\] \(HITL\) Terzo/.test(d.desc) || d.commentList.length !== 2) errs.push('Fatto non registrato');
    // carta senza passo: niente Fatto; 409 se la issue cambia sotto la carta
    if (await evaluate(`document.getElementById('dq-done').hidden`) !== true) errs.push('Fatto su una carta senza passo');
    const f031 = path.join(odir, '031-solo-prosa.md');
    fs.writeFileSync(f031, fs.readFileSync(f031, 'utf8') + '\nAggiunta.\n');
    await evaluate(`document.getElementById('dq-text').value = 'x'; document.getElementById('dq-answer').click()`);
    await waitFor(async () => /cambiata/.test((await st()).out), 5000);
    if (!/cambiata/.test((await st()).out)) errs.push('409 senza messaggio: ' + JSON.stringify(await st()));
    if (!await waitCard('1 di 3')) errs.push('ricarico dopo 409: ' + JSON.stringify(await st()));
    // «Non ancora» nasconde la carta e la tiene fuori dopo il ricarico
    await click('dq-later'); await waitCard('2 di 3');
    const snz = (() => { try { return JSON.parse(fs.readFileSync(path.join(env.TRACKER_STATE, 'questions-snooze.json'), 'utf8')); } catch { return {}; } })();
    if (Object.keys(snz).length !== 1) errs.push('snooze non salvato');
    await click('dq-skip'); await waitCard('3 di 3');
    // carta del Project: legge la issue, risponde
    s = await st();
    if (!/sumisura#9|Serve il tuo ok/.test(s.t)) { await click('dq-skip'); await waitCard('3 di 3'); }
    let rq; await waitFor(async () => { const f = fs.readdirSync(wdir).filter(x => x.endsWith('.req.json')); if (f.length) rq = JSON.parse(fs.readFileSync(path.join(wdir, f[0]), 'utf8')); return !!rq; }, 5000);
    if (!rq || rq.action !== 'read' || rq.number !== 9) errs.push('read non in coda: ' + JSON.stringify(rq));
    else {
      fs.writeFileSync(path.join(wdir, rq.id + '.res.json'), JSON.stringify({ id: rq.id, ok: true, msg: 'letto', steps: ['(HITL) scegli A o B'], last: { by: 'bot', text: 'ciao <b>x</b>' }, needs_owner: true }));
      await waitFor(async () => /scegli A/.test((await st()).q || ''), 8000);
      await evaluate(`document.getElementById('dq-text').value = 'A'; document.getElementById('dq-answer').click(); document.getElementById('dq-answer').click()`);
      let aq; await waitFor(() => { const f = fs.readdirSync(wdir).filter(x => x.endsWith('.req.json') && x !== rq.id + '.req.json'); if (f.length) aq = JSON.parse(fs.readFileSync(path.join(wdir, f[0]), 'utf8')); return !!aq; }, 5000);
      await sleep(500);
      const nreq = fs.readdirSync(wdir).filter(x => x.endsWith('.req.json') && x !== rq.id + '.req.json').length;
      if (!aq || aq.action !== 'answer' || JSON.stringify(aq.answers) !== JSON.stringify([{ text: '(HITL) scegli A o B', kind: 'answer', note: 'A' }]) || nreq !== 1) errs.push('answer Project: ' + nreq + ' ' + JSON.stringify(aq));
      else {
        fs.writeFileSync(path.join(wdir, aq.id + '.res.json'), JSON.stringify({ id: aq.id, ok: true, msg: 'fatto' }));
        await waitFor(() => evaluate(`!!document.getElementById('dq-reload')`), 8000);
        const end = await evaluate(`document.querySelector('.dq-end').textContent`);
        if (!/Hai finito/.test(end) || !/Risposte date: 3/.test(end)) errs.push('fine coda: ' + end);
      }
    }
    fs.writeFileSync(path.join(SHOTS, 'domande-fine.png'), Buffer.from((await c.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    if (errs.length) { failed++; console.log('FAIL domande:'); for (const e of errs) console.log('    ' + e); }
    else console.log('ok domande.html: flashcard, Salta/Indietro, doppio tocco, Fatto, 409, Non ancora, carta Project, fine coda');
  }

  // Issue 353: suggested answer on the card: Accetta sends it as is, Modifica fills the box, Lascia in sospeso hides the card.
  {
    const errs = [];
    const odir = path.join(env.TRACKER_REPO, 'issues/open'), sd = env.TRACKER_SUGGESTIONS;
    fs.mkdirSync(sd, { recursive: true });
    for (const f of fs.readdirSync(odir)) { const t = fs.readFileSync(path.join(odir, f), 'utf8'); if (/\(HITL\)|^Blocked on: user/m.test(t)) fs.rmSync(path.join(odir, f)); }
    for (const [n, t] of [['040', 'Suggerita uno'], ['041', 'Suggerita due'], ['042', 'Suggerita tre']])
      fs.writeFileSync(path.join(odir, n + '-' + t.toLowerCase().replace(/ /g, '-') + '.md'), '# ' + t + '\n\nOpened: 2026-01-01\nBlocked on: user (passo)\nStatus: in-progress\n\n## Esecuzione\n- [ ] (HITL) ' + t + '? (perché)\n');
    await c.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 800, deviceScaleFactor: 1, mobile: true });
    const nav = async () => { const l = c.once('Page.loadEventFired'); await c.send('Page.navigate', { url: base + '/domande.html' }); await l; await waitFor(() => evaluate("!!document.querySelector('.dq-card')")); };
    await nav();
    const cards = await evaluate("fetch('/api/questions', { credentials: 'same-origin' }).then(r => r.json()).then(j => j.cards.filter(x => x.kind === 'local').map(x => ({ t: x.title, h: x.hash })))");
    for (const x of cards) fs.writeFileSync(path.join(sd, x.h + '.json'), JSON.stringify({ answer: 'Procedi con ' + x.t + ' <b>', why: 'Perché sì.', model: 'sonnet', at: 1 }));
    await nav();
    const title = () => evaluate("(document.querySelector('.dq-title') || {}).textContent");
    for (let i = 0; i < 6 && !/^Suggerita/.test(await title()); i++) { await evaluate("document.getElementById('dq-skip').click()"); await sleep(300); }
    const view = () => evaluate("({ sg: (document.getElementById('dq-sugg') || {}).textContent, later: document.getElementById('dq-later').textContent, over: document.documentElement.scrollWidth > innerWidth, t: document.getElementById('dq-text').value })");
    const v = await view();
    if (!/Risposta consigliata \(suggerita da Sonnet\)/.test(v.sg || '') || !/Procedi con Suggerita .* <b>/.test(v.sg) || !/Perché sì\./.test(v.sg)) errs.push('suggerimento non mostrato come testo: ' + JSON.stringify(v));
    if (v.later !== 'Lascia in sospeso' || v.over || v.t) errs.push('carta con suggerimento: ' + JSON.stringify(v));
    fs.writeFileSync(path.join(SHOTS, 'domande-suggerita.png'), Buffer.from((await c.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    const first = await title();
    await evaluate("document.getElementById('dq-edit').click()");
    if (await evaluate("document.getElementById('dq-text').value") !== 'Procedi con ' + first + ' <b>') errs.push('Modifica non precompila il box');
    await evaluate("document.getElementById('dq-later').click()"); // Lascia in sospeso
    await waitFor(async () => (await title()) !== first, 6000);
    const second = await title();
    await evaluate("document.getElementById('dq-accept').click(); document.getElementById('dq-accept').click()");
    await waitFor(async () => (await title()) !== second, 6000);
    await sleep(400);
    const f2 = fs.readdirSync(odir).find(x => x.includes(second.toLowerCase().replace(/ /g, '-')));
    const body = f2 ? fs.readFileSync(path.join(odir, f2), 'utf8') : '';
    const n = (body.match(/Procedi con /g) || []).length;
    if (n !== 1 || !/^### \d{4}-\d{2}-\d{2} \d{2}:\d{2} /m.test(body) || !/- \[x\] \(HITL\) Suggerita due/.test(body)) errs.push('Accetta: commento ' + n + ' volte: ' + body.slice(-300));
    if (errs.length) { failed++; console.log('FAIL domande suggerite:'); for (const e of errs) console.log('    ' + e); }
    else console.log('ok domande.html: risposta suggerita (testo, Accetta una volta, Modifica, Lascia in sospeso)');
  }
  // App del telefono (issue 677): riga di un APK di Project (non installata, link al file .apk, Ho aggiornato), chiaro/scuro, larghezza telefono.
  for (const k of CASES.filter(k => !k.active && !k.open)) for (const dark of [false, true]) {
    const errs = [];
    fs.rmSync(phoneMarks, { force: true });
    await c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
    await c.send('Emulation.setDeviceMetricsOverride', { width: k.width, height: k.height, deviceScaleFactor: 1, mobile: k.mobile });
    const loaded = c.once('Page.loadEventFired');
    await c.send('Page.navigate', { url: `${base}/phone-apps.html` });
    await loaded;
    const rows = () => evaluate(`[...document.querySelectorAll('.pa-row')].map(r => ({ name: r.querySelector('.pa-name').textContent, st: (r.querySelector('.pa-new, .pa-ok') || {}).textContent, apk: (r.querySelector('a[href$=".apk"]') || {}).href || '', btn: !!r.querySelector('button'), over: r.scrollWidth > r.clientWidth + 1 }))`);
    if (!await waitFor(async () => (await rows()).length === 2)) errs.push('righe: ' + JSON.stringify(await rows()));
    const s = (await rows()).find(r => r.name === 'studio');
    if (!s || !/non installata/.test(s.st) || !/0\.2/.test(s.st) || !/android-v0\.2\/studio\.apk$/.test(s.apk) || !s.btn || s.over) errs.push('riga studio: ' + JSON.stringify(s));
    if (await evaluate(`document.documentElement.scrollWidth > innerWidth`)) errs.push('scroll orizzontale');
    await evaluate(`[...document.querySelectorAll('.pa-row')].find(r => r.querySelector('.pa-name').textContent === 'studio').querySelector('button').click(), 0`);
    if (!await waitFor(async () => /Segnata come installata: 0\.2/.test((await rows()).find(r => r.name === 'studio').st || ''))) errs.push('Ho aggiornato: ' + JSON.stringify(await rows()));
    if (!fs.existsSync(phoneMarks) || JSON.parse(fs.readFileSync(phoneMarks, 'utf8'))['apk-studio'] !== '0.2') errs.push('segno non scritto');
    if (errs.length) { failed++; console.log(`FAIL phone-apps (${k.name}, ${dark ? 'scuro' : 'chiaro'}):`); for (const e of errs) console.log('    ' + e); }
    else console.log(`ok phone-apps (${k.name}, ${dark ? 'scuro' : 'chiaro'}): riga APK, non installata, link .apk, Ho aggiornato`);
  }
  await c.send('Emulation.setEmulatedMedia', { features: [] });
  // Mail (issue 015): da collegare (script, passi, URL), Salva con tocchi ripetuti, poi collegato (indirizzo +edge, prova una volta sola); nessun overflow.
  for (const k of CASES.filter(k => !k.active && !k.open)) {
    const ms = env.TRACKER_MAIL_SETUP, mst = env.TRACKER_MAIL_STATUS;
    fs.rmSync(ms, { recursive: true, force: true }); fs.rmSync(mst, { recursive: true, force: true });
    fs.mkdirSync(ms); fs.mkdirSync(mst);
    fs.writeFileSync(path.join(mst, 'edge-mail.gs'), "var SECRET = 'abc';\nfunction doPost(e) {}\n");
    await c.send('Emulation.setDeviceMetricsOverride', { width: k.width, height: k.height, deviceScaleFactor: 1, mobile: k.mobile });
    let loaded = c.once('Page.loadEventFired');
    await c.send('Page.navigate', { url: `${base}/mail.html` });
    await loaded;
    const errs = [];
    const view = () => evaluate(`({ st: document.querySelector('#ml-state').textContent, setup: !document.querySelector('#ml-setup').hidden, use: !document.querySelector('#ml-use').hidden,
      steps: document.querySelectorAll('#ml-new:not([hidden]) li').length, up: document.querySelectorAll('#ml-up:not([hidden]) li').length, h1: document.querySelector('#ml-copy-h').textContent, over: document.documentElement.scrollWidth > innerWidth, alias: document.querySelector('#ml-alias').textContent,
      test: document.querySelector('#ml-test').disabled, tst: document.querySelector('#ml-test-st').textContent, err: document.querySelector('#ml-msg').textContent })`);
    if (!await waitFor(async () => /Da collegare/.test((await view()).st))) errs.push('stato iniziale: ' + JSON.stringify(await view()));
    let v = await view();
    if (!v.setup || v.steps !== 8 || v.up || v.use || v.over) errs.push('da collegare: ' + JSON.stringify(v));
    await evaluate(`document.querySelector('#ml-setup details').open = true, 0`);
    if ((await view()).over) errs.push('script aperto: scroll orizzontale');
    fs.writeFileSync(path.join(SHOTS, `mail-setup-${k.name}.png`), Buffer.from((await c.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    await fill('#ml-url', 'https://script.google.com/macros/s/AKfycbx_abcdefghijklmnopqrstuvwxyz/exec');
    await evaluate(`(() => { const b = document.querySelector('#ml-form button[type=submit]'); b.click(); b.click(); return 0; })()`);
    if (!await waitFor(async () => /Salvato/.test((await view()).st))) errs.push('dopo Salva: ' + JSON.stringify(await view()));
    if (!fs.existsSync(path.join(ms, 'url.json'))) errs.push('url.json non scritto');
    if ((await view()).setup) errs.push('passi ancora in vista dopo Salva');
    const now = Math.floor(Date.now() / 1000) + 5;
    fs.writeFileSync(path.join(mst, 'status.json'), JSON.stringify({ at: now, ok: true, lastOk: now, alias: 'nome.lungo.cognome+edge@gmail.com', accepted: 3, rejectedCount: 1,
      rejected: [{ at: now, from: 'x@evil.example', reason: 'mittente non in lista' }] }));
    // Issue 415: linked and answering but the copy is back (newer template) = «Aggiorna lo script», the +edge part stays.
    loaded = c.once('Page.loadEventFired');
    await c.send('Page.reload', {});
    await loaded;
    if (!await waitFor(async () => /script più nuovo/.test((await view()).st))) errs.push('aggiorna: ' + JSON.stringify(await view()));
    v = await view();
    if (!v.setup || v.steps || v.up !== 6 || !/nuovo/.test(v.h1) || !v.use || v.over) errs.push('aggiorna: ' + JSON.stringify(v));
    fs.writeFileSync(path.join(SHOTS, `mail-aggiorna-${k.name}.png`), Buffer.from((await c.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    fs.rmSync(path.join(mst, 'edge-mail.gs'));
    loaded = c.once('Page.loadEventFired');
    await c.send('Page.reload', {});
    await loaded;
    if (!await waitFor(async () => /Collegato ·/.test((await view()).st))) errs.push('collegato: ' + JSON.stringify(await view()));
    v = await view();
    if (!v.use || v.setup || v.alias !== 'nome.lungo.cognome+edge@gmail.com' || v.over) errs.push('collegato: ' + JSON.stringify(v));
    // Issue 708: script v4 whose last mail was a real send = «anche negli Inviati» notice; delivered to the inbox = none.
    const warn = `(() => { const w = document.getElementById('ml-send-warn'); return JSON.stringify({ hidden: w.hidden, over: document.documentElement.scrollWidth > innerWidth + 1 }); })()`;
    const st4 = JSON.parse(fs.readFileSync(path.join(mst, 'status.json'), 'utf8')); st4.scriptVersion = 4;
    fs.writeFileSync(path.join(mst, 'status.json'), JSON.stringify(st4));
    for (const [via, hidden] of [['send', false], ['inbox', true]]) {
      fs.writeFileSync(path.join(mst, 'send.json'), JSON.stringify({ at: now, via, v: 4 }));
      loaded = c.once('Page.loadEventFired');
      await c.send('Page.reload', {});
      await loaded;
      if (!await waitFor(async () => /Collegato ·/.test((await view()).st))) errs.push('avviso Inviati: ' + JSON.stringify(await view()));
      const w = JSON.parse(await evaluate(warn));
      if (w.hidden !== hidden || w.over) errs.push(`avviso Inviati (${via}): ` + JSON.stringify(w));
      if (!hidden) fs.writeFileSync(path.join(SHOTS, `mail-inviati-${k.name}.png`), Buffer.from((await c.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    }
    await evaluate(`(() => { const b = document.querySelector('#ml-test'); b.click(); b.click(); b.click(); return 0; })()`);
    if (!await waitFor(async () => /Richiesta inviata/.test((await view()).tst))) errs.push('prova: ' + JSON.stringify(await view()));
    v = await view();
    if (!v.test || v.err) errs.push('prova: bottone attivo o errore dopo tocchi ripetuti: ' + JSON.stringify(v));
    fs.writeFileSync(path.join(SHOTS, `mail-collegato-${k.name}.png`), Buffer.from((await c.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    if (errs.length) { failed++; console.log(`FAIL mail (${k.name}):`); for (const e of errs) console.log('    ' + e); }
    else console.log(`ok mail (${k.name}): passi, Salva con tocchi ripetuti, collegato con +edge, prova una volta sola, nessun overflow`);
  }

  // Filoni (issue 692): lista a righe per direzione (sotto-filoni sotto il padre, archiviati chiusi), ricerca, «Cosa ti aspetta» (da guardare,
  // prossimi passi di tutti, senza filone), sul computer lista e filone affiancati, cronologia dal più recente col filo delle sessioni, dettaglio
  // al tocco, collegamenti come chip che portano al nodo, Apri (nuova sessione) / Riprendi (l'ultima, con data e riassunto; disattivati sul
  // telefono), «Continua dal telefono» solo con remote, dati vecchi, file assente o illeggibile, niente HTML dai dati; screenshot per l'owner
  // (filoni-*.png) a 1280, 1920 e 390 px, chiaro e scuro.
  {
    const errs = [], ff = env.TRACKER_FILONI, hostile = '<img src=x onerror="window.__pwn=1"> & {{x}}';
    const S = (id, data, titolo, extra = {}) => ({ tipo: 'sessione', data, id, titolo, percorso: `Projects/AI-GENIE/Sessioni/${data.slice(0, 10)} ${id.slice(0, 8)}.md`,
      dettaglio: { obiettivo: 'Obiettivo ' + titolo, fatto: ['fatto uno', hostile], decisioni: ['deciso'], aperto: [], prossimo_passo: 'passo dopo', file: ['sez3.tex'],
        stato_riassunto: 'ok', macchina: 'pc', cartella: '~/Projects/AI-GENIE', inizio: data, fine: data }, link: [], ...extra });
    const tl = [
      { tipo: 'mail', data: '2026-11-21', id: '2026-11-21 Richiesta revisione', titolo: 'Richiesta revisione', percorso: 'Projects/AI-GENIE/Mail/2026-11-21 Richiesta revisione.md',
        dettaglio: { mittente: 'Di Nitto', oggetto: 'Richiesta revisione', smistata: 'auto', motivo: 'parla del questionario' }, link: [] },
      S('aaaaaaaa-1111-2222-3333-444444444444', '2026-11-22T10:00', 'Prima lettura', { link: [{ tipo: 'innescata_da', verso: '[[Mail/2026-11-21 Richiesta revisione]]' }] }),
      { tipo: 'nota', data: '2026-11-22T18:00', id: 'registro-202611221800-9', titolo: 'Nota: ' + hostile, percorso: null, dettaglio: {}, link: [] },
      S('bbbbbbbb-1111-2222-3333-444444444444', '2026-11-23T10:02', 'Revisione sez. 3-4', { link: [{ tipo: 'continua', verso: 'aaaaaaaa-1111-2222-3333-444444444444' }, { tipo: 'altro_filone', verso: 'paper-riegel' }] }),
      S('cccccccc-1111-2222-3333-444444444444', '2026-11-24T18:40', 'Ultima, finita male', { link: [{ tipo: 'riprende', verso: 'bbbbbbbb-1111-2222-3333-444444444444' }, { tipo: 'continua', verso: 'deadbeef' }] }),
    ];
    tl[4].dettaglio.stato_riassunto = 'errore: trascritto assente';
    const F = (id, nome, o = {}) => ({ id, nome, stato: 'attivo', parent: null, direzione: 'lavoro', inizio: '2026-11-01', fine: null, ambiente: 'vscode-claude', correlati: [], correlati_non_risolti: [],
      cartella: `Projects/${nome}`, hub: `Projects/${nome}/${nome}.md`, workspace: [{ macchina: 'pc', percorso: '~/Projects/' + nome }], persone: [], parole_chiave: [],
      conteggi: { mail_nuove: 0, task_aperti: 0, sessioni: 0, sessioni_in_errore: 0 }, ultima_sessione: null, task: [], timeline: [], ...o });
    const data = (min, extra = {}) => ({ aggiornato: new Date(Date.now() - min * 60000).toISOString(), errori: ['Projects/X/X.md: id mancante'], radicale: true,
      senza_filone: [{ titolo: 'Rispondere al recruiter', scadenza: '2099-12-01', origine: 'Archive/Inbox/2026-11/x.md', uid: 'u1' }],
      filoni: [
        F('ai-genie', 'AI-GENIE', { correlati: ['paper-riegel'], correlati_non_risolti: ['Vecchio appunto'], persone: ['[[Di Nitto]]'],
          conteggi: { mail_nuove: 2, task_aperti: 1, sessioni: 3, sessioni_in_errore: 1 },
          ultima_sessione: { id: 'cccccccc-1111-2222-3333-444444444444', fine: '2026-11-24T18:40', riassunto: 'Revisione sez. 3-4; deciso di chiedere al prof i dati', stato_riassunto: 'ok' },
          task: [{ titolo: 'Mandare i commenti', scadenza: '2099-03-15', origine: null, uid: 't1' }], timeline: tl, ...extra }),
        F('home-server', 'Home server', { direzione: 'server', ambiente: 'terminale-claude', timeline: [{ tipo: 'nota', data: '2026-11-20', id: 'r1', titolo: 'avvio', percorso: null, dettaglio: {}, link: [] }] }),
        F('appetito', 'Appetito', { parent: 'home-server', direzione: 'server', conteggi: { mail_nuove: 0, task_aperti: 3, sessioni: 1, sessioni_in_errore: 0 } }),
        F('pausa', hostile, { stato: 'in pausa', hub: '../../etc/passwd.md' }),
        F('paper-riegel', 'Paper Riegel', { stato: 'archiviato', cartella: 'Archive/Projects/Paper Riegel', hub: 'Archive/Projects/Paper Riegel/Paper Riegel.md' }),
      ] });
    const write = j => fs.writeFileSync(ff, typeof j === 'string' ? j : JSON.stringify(j));
    const goto = async u => { for (const url of ['about:blank', `${base}/${u}`]) { const l = c.once('Page.loadEventFired'); await c.send('Page.navigate', { url }); await l; } }; // via about:blank: a hash-only change fires no load
    const snap = async name => fs.writeFileSync(path.join(SHOTS, `filoni-${name}.png`), Buffer.from((await c.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })).data, 'base64'));
    // API: list without timelines, detail with obsidian URLs only from valid vault paths, 404 for an unknown id.
    write(data(3));
    const api = async u => { const r = await fetch(base + u, { headers: { cookie } }); return { s: r.status, j: await r.json() }; };
    let a = await api('/api/filoni');
    if (a.s !== 200 || a.j.stale || a.j.eta_min !== 3 || a.j.filoni.length !== 5 || a.j.filoni.some(f => 'timeline' in f)) errs.push('api lista: ' + JSON.stringify(a).slice(0, 300));
    if (a.j.filoni.find(f => f.id === 'pausa')?.hub_url !== null) errs.push('hub_url da un percorso non valido');
    if (a.j.filoni.find(f => f.id === 'ai-genie')?.hub_url !== 'obsidian://open?vault=Vault&file=Projects%2FAI-GENIE%2FAI-GENIE.md') errs.push('hub_url: ' + a.j.filoni.find(f => f.id === 'ai-genie')?.hub_url);
    a = await api('/api/filoni/ai-genie');
    if (a.s !== 200 || a.j.filone.timeline.length !== 5 || a.j.filone.timeline[2].url !== null || !/^obsidian:\/\/open\?vault=Vault&file=Projects%2FAI-GENIE%2FMail%2F/.test(a.j.filone.timeline[0].url)) errs.push('api dettaglio: ' + JSON.stringify(a).slice(0, 300));
    if ((await api('/api/filoni/nessuno')).s !== 404) errs.push('id sconosciuto non 404');
    if ((await fetch(base + '/api/filoni', {})).status !== 401) errs.push('api senza login');

    for (const [w, h, mobile, dark] of [[1280, 800, false, false], [1280, 800, false, true], [1920, 1080, false, false], [390, 844, true, false], [390, 844, true, true]]) {
      const tag = `${w}px ${dark ? 'scuro' : 'chiaro'}`, name = `${mobile ? 'telefono' : 'computer' + (w > 1280 ? '-' + w : '')}-${dark ? 'scuro' : 'chiaro'}`;
      await c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
      await c.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile });
      await c.send('Emulation.setUserAgentOverride', { userAgent: mobile ? 'Mozilla/5.0 (Linux; Android 15; Pixel) Mobile Safari/537.36' : 'Mozilla/5.0 (X11; Linux x86_64) Chrome/140' });
      write(data(3));
      await goto('filoni.html');
      if (!await waitFor(() => evaluate(`document.querySelectorAll('.fl-item').length > 0`))) { errs.push(tag + ': lista non caricata'); continue; }
      const L = await evaluateRead(`(() => ({
        heads: [...document.querySelectorAll('#fl-list > .fl-group > .fl-gh')].map(t => t.textContent),
        groups: [...document.querySelectorAll('#fl-list > .fl-group')].map(g => [...g.querySelectorAll('.fl-nm')].map(t => t.textContent)),
        sub: [...document.querySelectorAll('.fl-subs .fl-nm')].map(t => t.textContent),
        arch: { open: document.querySelector('.fl-arch')?.open, sum: document.querySelector('.fl-arch summary')?.textContent, vis: !!document.querySelector('.fl-arch .fl-item')?.checkVisibility() },
        badges: [...document.querySelector('a.fl-item[href="#ai-genie"]').querySelectorAll('.fl-n')].map(b => b.title + '=' + b.querySelector('.fl-nv').textContent),
        last: document.querySelector('a.fl-item[href="#ai-genie"] .fl-last')?.textContent,
        look: document.querySelector('.fl-look')?.textContent || '', passi: [...document.querySelectorAll('#fl-over > .fl-block:not(.fl-look, .fl-loose) .fl-task')].map(t => t.textContent),
        over: !!document.getElementById('fl-over').checkVisibility(), list: !!document.getElementById('fl-list').checkVisibility(),
        loose: document.querySelector('.fl-loose')?.textContent || '', upd: document.querySelector('.fl-upd')?.textContent || '', errs: document.querySelector('.fl-errs summary')?.textContent || '',
        pwn: window.__pwn, img: document.querySelectorAll('main img').length, hostile: [...document.querySelectorAll('.fl-nm')].some(t => t.textContent.startsWith('<img')),
        wide: document.documentElement.scrollWidth > innerWidth, nav: document.querySelector(innerWidth <= 760 ? '#bnav [data-nav=filoni]' : '#app')?.getAttribute(innerWidth <= 760 ? 'aria-current' : 'id'),
        board: !!document.querySelector('.fl-nav a[href="index.html"] svg.ic'), lbl: !!document.querySelector('.top .lbl') }))()`);
      if (L.heads.join() !== 'Lavoro,Server') errs.push(`${tag}: direzioni ${L.heads}`);
      if (JSON.stringify(L.groups) !== JSON.stringify([['AI-GENIE', hostile], ['Home server', 'Appetito']])) errs.push(`${tag}: gruppi ${JSON.stringify(L.groups)}`);
      if (L.sub.join() !== 'Appetito') errs.push(`${tag}: sotto-filoni ${L.sub}`);
      if (L.arch.open || L.arch.vis || !/Archiviati · 1/.test(L.arch.sum)) errs.push(`${tag}: archiviati ${JSON.stringify(L.arch)}`);
      if (L.badges.join('|') !== '1 sessione senza riassunto=1|2 mail nuove=2|1 task aperto=1') errs.push(`${tag}: contatori ${L.badges}`);
      if (!/24 nov.*Revisione sez\. 3-4/.test(L.last || '')) errs.push(`${tag}: ultima sessione «${L.last}»`);
      if (!/AI-GENIE.*2 mail nuove.*1 sessione senza riassunto/.test(L.look)) errs.push(`${tag}: da guardare «${L.look}»`);
      if (L.passi.length !== 1 || !/^Mandare i commenti.*15 mar.*AI-GENIE/.test(L.passi[0])) errs.push(`${tag}: prossimi passi di tutti ${JSON.stringify(L.passi)}`);
      if (!L.over || !L.list) errs.push(`${tag}: lista o «Cosa ti aspetta» nascosti`);
      if (!/Senza filone · 1/.test(L.loose) || !/Rispondere al recruiter/.test(L.loose)) errs.push(`${tag}: senza filone «${L.loose}»`);
      if (!/Aggiornato 3 min fa/.test(L.upd) || !/1 problema/.test(L.errs)) errs.push(`${tag}: freschezza «${L.upd}» «${L.errs}»`);
      if (L.pwn || L.img || !L.hostile) errs.push(`${tag}: HTML dai dati (${JSON.stringify({ pwn: L.pwn, img: L.img, hostile: L.hostile })})`);
      if (L.wide) errs.push(`${tag}: scroll orizzontale nella lista`);
      if (mobile && L.nav !== 'page') errs.push(`${tag}: «Filoni» non è la voce corrente della barra`);
      if (!mobile && (!L.board || L.lbl)) errs.push(`${tag}: barra in alto senza «Board» con icona (o con l'etichetta rotta)`);
      await snap(`lista-${name}`);
      await evaluate(`document.querySelector('.fl-arch').open = true, 0`);
      if (!await evaluate(`document.querySelector('.fl-arch a.fl-item[href="#paper-riegel"]').checkVisibility()`)) errs.push(`${tag}: archiviato non visibile dopo l'apertura`);
      await evaluate(`document.querySelector('.fl-arch').open = false, 0`);
      // search: «/» focuses it, a sub-filone is found with its parent, Esc clears
      if (!mobile) {
        await evaluate(`document.body.focus(), document.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true })), 0`);
        if (!await evaluate(`document.activeElement === document.getElementById('fl-q')`)) errs.push(`${tag}: «/» non porta alla ricerca`);
      }
      await evaluate(`(() => { const q = document.getElementById('fl-q'); q.value = 'appet'; q.dispatchEvent(new Event('input')); return 0; })()`);
      const found = await evaluate(`[...document.querySelectorAll('#fl-list .fl-item')].filter(a => a.checkVisibility()).map(a => a.dataset.id).join()`);
      if (found !== 'home-server,appetito') errs.push(`${tag}: ricerca «appet» → ${found}`);
      await evaluate(`document.getElementById('fl-q').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })), 0`);
      if (await evaluate(`document.querySelectorAll('#fl-list .fl-item').length`) !== 5) errs.push(`${tag}: Esc non svuota la ricerca`);

      // one filone
      await evaluate(`document.querySelector('a.fl-item[href="#ai-genie"]').click(), 0`);
      if (!await waitFor(() => evaluate(`!document.getElementById('fl-detail').hidden && document.querySelectorAll('.fl-node').length === 5`))) { errs.push(tag + ': filone non aperto'); continue; }
      await waitFor(() => evaluate(`document.querySelectorAll('.fl-thread').length === 2`), 3000);
      const D = await evaluateRead(`(() => ({
        order: [...document.querySelectorAll('.fl-node')].map(n => n.dataset.i).join(),
        titles: [...document.querySelectorAll('.fl-node .fl-title')].map(t => t.textContent),
        shut: [...document.querySelectorAll('.fl-det')].every(d => d.hidden),
        apri: (document.querySelector('.fl-acts a.btn.primary') || {}).href || '', apriOff: !!document.querySelector('.fl-acts button.btn.primary:disabled'),
        rip: [...document.querySelectorAll('.fl-acts a.btn')].map(x => x.href).find(h => /resume/.test(h)) || '', acts: document.querySelector('.fl-acts').textContent,
        hub: [...document.querySelectorAll('.fl-head a')].map(x => x.href).find(h => h.startsWith('obsidian:')) || '',
        hint: document.querySelector('.fl-actmsg').textContent, remote: !!document.querySelector('.fl-remote'),
        chips: [...document.querySelectorAll('.fl-chips')].map(p => p.textContent),
        links: [...document.querySelectorAll('.fl-node')].map(n => [...n.querySelectorAll('.fl-links .fl-chip')].map(x => x.tagName[0] + ':' + x.textContent).join('|')),
        bad: document.querySelector('.fl-node[data-i="4"]').classList.contains('bad'),
        threads: [...document.querySelectorAll('.fl-thread')].map(t => t.classList.contains('t-rip') ? 'rip' : 'cont').sort().join(),
        list: !!document.getElementById('fl-list').checkVisibility(), cur: document.querySelector('.fl-item[aria-current=page]')?.dataset.id || '', over: !!document.getElementById('fl-over').checkVisibility(),
        pwn: window.__pwn, img: document.querySelectorAll('main img').length,
        wide: document.documentElement.scrollWidth > innerWidth, small: innerWidth <= 760 ? [...document.querySelectorAll('.fl-row, .fl-acts .btn, .fl-back')].filter(b => b.getBoundingClientRect().height < 43.5).length : 0 }))()`);
      if (D.order !== '4,3,2,1,0') errs.push(`${tag}: ordine ${D.order}`);
      if (D.titles[0] !== 'Ultima, finita male' || D.titles[4] !== 'Richiesta revisione' || D.titles[2] !== 'Nota: ' + hostile) errs.push(`${tag}: titoli ${D.titles}`);
      if (!D.shut) errs.push(`${tag}: dettaglio aperto senza tocco`);
      if (mobile) { if (D.apri || D.rip || !D.apriOff || !/solo dal PC/.test(D.hint)) errs.push(`${tag}: Apri sul telefono ${JSON.stringify(D)}`); }
      else if (D.apri !== 'filone://ai-genie?env=vscode-claude' || D.rip !== 'filone://ai-genie?resume=1' || D.apriOff) errs.push(`${tag}: Apri/Riprendi ${D.apri} ${D.rip}`);
      // Apri says it starts a new session and where; Riprendi names the session it continues (date + one-liner).
      if (!/Apri.*Nuova sessione.*VS Code con Claude.*~\/Projects\/AI-GENIE.*Riprendi.*L'ultima sessione, 24 nov 18:40.*Revisione sez\. 3-4; deciso di chiedere al prof i dati/.test(D.acts)) errs.push(`${tag}: testo di Apri/Riprendi «${D.acts}»`);
      if (D.hub !== 'obsidian://open?vault=Vault&file=Projects%2FAI-GENIE%2FAI-GENIE.md') errs.push(`${tag}: nota hub ${D.hub}`);
      if (D.remote) errs.push(`${tag}: «Continua dal telefono» senza remote`);
      if (!D.chips.some(t => /Correlati.*Paper Riegel.*Vecchio appunto/.test(t)) || !D.chips.some(t => /Persone.*Di Nitto/.test(t))) errs.push(`${tag}: chip ${D.chips}`);
      const wantLinks = ['B:riprende → #bbbbbbbb|S:continua → #deadbeef (non trovato)', 'B:continua → #aaaaaaaa|B:anche in Paper Riegel|B:ripresa da ← #cccccccc', '',
        'B:innescata da → Richiesta revisione|B:continuata da ← #bbbbbbbb', 'B:ha innescato ← #aaaaaaaa'];
      if (JSON.stringify(D.links) !== JSON.stringify(wantLinks)) errs.push(`${tag}: collegamenti ${JSON.stringify(D.links)}`);
      if (D.threads !== 'cont,rip') errs.push(`${tag}: filo delle sessioni «${D.threads}»`);
      if (!D.bad) errs.push(`${tag}: sessione in errore non segnata`);
      if (mobile ? D.list || D.over : !D.list || D.cur !== 'ai-genie' || D.over) errs.push(`${tag}: riquadri col filone aperto ${JSON.stringify({ list: D.list, cur: D.cur, over: D.over })}`);
      if (D.pwn || D.img) errs.push(`${tag}: HTML dai dati nel filone`);
      if (D.wide) errs.push(`${tag}: scroll orizzontale nel filone`);
      if (D.small) errs.push(`${tag}: ${D.small} bersagli sotto 44 px`);
      // detail on tap, chip jumps to the node and opens it
      await evaluate(`document.querySelector('.fl-node[data-i="3"] .fl-row').click(), 0`);
      const det = await evaluate(`(() => { const n = document.querySelector('.fl-node[data-i="3"]'); return { exp: n.querySelector('.fl-row').getAttribute('aria-expanded'), vis: !n.querySelector('.fl-det').hidden, t: n.querySelector('.fl-det').textContent }; })()`);
      if (det.exp !== 'true' || !det.vis || !/Obiettivo.*Obiettivo Revisione sez\. 3-4.*Fatto.*fatto uno.*<img src=x.*Prossimo passo.*passo dopo.*File toccati.*sez3\.tex/.test(det.t)) errs.push(`${tag}: dettaglio sessione ${JSON.stringify(det)}`);
      await evaluate(`document.querySelector('.fl-node[data-i="4"] .fl-row').click(), 0`);
      if (!/Riassunto non riuscito: trascritto assente/.test(await evaluate(`document.querySelector('.fl-node[data-i="4"] .fl-det').textContent`))) errs.push(`${tag}: errore del riassunto non mostrato`);
      await evaluate(`[...document.querySelectorAll('.fl-node[data-i="3"] .fl-links .fl-chip')].find(x => /continua/.test(x.textContent)).click(), 0`);
      if (!await waitFor(() => evaluate(`(() => { const n = document.querySelector('.fl-node[data-i="1"]'); const r = n.getBoundingClientRect(); return !n.querySelector('.fl-det').hidden && n.classList.contains('flash') && r.top >= 0 && r.top < innerHeight; })()`), 4000)) errs.push(`${tag}: il chip «continua» non porta al nodo`);
      await evaluate(`document.querySelector('.fl-node[data-i="0"] .fl-row').click(), 0`);
      if (!/Da.*Di Nitto.*Oggetto.*Richiesta revisione.*Smistata.*auto.*Perché qui.*parla del questionario/.test(await evaluate(`document.querySelector('.fl-node[data-i="0"] .fl-det').textContent`))) errs.push(`${tag}: dettaglio mail`);
      // the thread follows the nodes when one opens (ResizeObserver): its top stays on the dot of the newer session
      await sleep(300);
      const th = await evaluate(`(() => { const t = document.querySelector('.fl-thread.t-rip'), d = document.querySelector('.fl-node[data-i="4"] .fl-dot').getBoundingClientRect(); return Math.abs(t.getBoundingClientRect().top - (d.top + d.height / 2)); })()`);
      if (!(th < 2)) errs.push(`${tag}: il filo non segue i nodi (${th} px)`);
      await evaluate(`document.querySelector('.fl-node[data-i="0"]').scrollIntoView({ block: 'end' }), 0`);
      await sleep(800); await evaluate(`for (const s of document.querySelectorAll('.fl-main, .fl-pane')) s.scrollTo({ top: 0, behavior: 'instant' }); document.scrollingElement.scrollTo({ top: 0, behavior: 'instant' }), 0`); await sleep(300);
      await snap(`filone-${name}`);
      await evaluate(`document.querySelector('.fl-node[data-i="1"]').scrollIntoView({ block: 'start' }), 0`); await sleep(400);
      await snap(`filone-cronologia-${name}`);
      // related filone chip → that filone
      await evaluate(`[...document.querySelectorAll('.fl-links .fl-chip')].find(x => /anche in/.test(x.textContent)).click(), 0`);
      if (!await waitFor(() => evaluate(`location.hash === '#paper-riegel' && document.querySelector('.fl-head h1')?.textContent === 'Paper Riegel'`))) errs.push(`${tag}: chip «anche in» non apre il filone`);
      await evaluate(`history.back(), 0`);
      if (!await waitFor(() => evaluate(`location.hash === '#ai-genie' && document.querySelectorAll('.fl-node').length === 5`))) errs.push(`${tag}: Indietro non torna al filone`);
    }
    await c.send('Emulation.setUserAgentOverride', { userAgent: '' });
    await c.send('Emulation.setEmulatedMedia', { features: [] });
    await c.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    // «Continua dal telefono» (issue 694): only for a filone with an edge workspace (a top-level remote in the file is ignored);
    // the tap posts to /api/filoni/<id>/remote and shows the state of the request (two taps: one request).
    write(data(3, { remote: true }));
    await goto('filoni.html#ai-genie');
    if (!await waitFor(() => evaluate(`!!document.querySelector('.fl-acts')`)) || await evaluate(`!!document.querySelector('.fl-remote')`)) errs.push('remote: bottone per un filone solo-PC');
    write(data(3, { workspace: [{ macchina: 'pc', percorso: '~/Projects/AI-GENIE' }, { macchina: 'edge', percorso: '~/ai-genie' }] }));
    await goto('filoni.html#ai-genie');
    if (!await waitFor(() => evaluate(`!!document.querySelector('.fl-remote')`))) errs.push('remote: bottone assente');
    else {
      await evaluate(`(() => { const b = document.querySelector('.fl-remote'); b.click(); b.click(); return 0; })()`);
      if (!await waitFor(() => evaluate(`/In attesa: la sessione «ai-genie»/.test(document.querySelector('.fl-actmsg').textContent) && !document.querySelector('.fl-remote').disabled`))) errs.push('remote: ' + await evaluate(`document.querySelector('.fl-actmsg').textContent`));
      const rq = JSON.parse(fs.readFileSync(path.join(env.TRACKER_FILONI_REMOTE, 'ai-genie.req.json'), 'utf8'));
      fs.writeFileSync(path.join(env.TRACKER_FILONI_REMOTE, 'ai-genie.res.json'), JSON.stringify({ id: 'ai-genie', at: rq.at, stato: 'errore', sessione: '', motivo: 'claude non trovato nel PATH', handled: rq.at + 30 }));
      await goto('filoni.html#ai-genie');
      if (!await waitFor(() => evaluate(`/Non riuscito: claude non trovato nel PATH/.test(document.querySelector('.fl-actmsg').textContent)`))) errs.push('remote errore: ' + await evaluate(`document.querySelector('.fl-actmsg').textContent`));
      await snap('remote-errore');
      // on the phone: the remote button is the primary action and comes first; a long reason is shown whole, no overflow
      const why = 'claude chiede conferma all\'avvio (fiducia nella cartella o login): aprilo una volta in ~/projects/library dalla sessione ops e rispondi';
      fs.writeFileSync(path.join(env.TRACKER_FILONI_REMOTE, 'ai-genie.res.json'), JSON.stringify({ id: 'ai-genie', at: rq.at, stato: 'errore', sessione: '', motivo: why, handled: rq.at + 30 }));
      await c.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await c.send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel) Mobile Safari/537.36' });
      await goto('filoni.html#ai-genie');
      if (!await waitFor(() => evaluate(`!!document.querySelector('.fl-actmsg.st-bad')`))) errs.push('remote telefono: errore non mostrato');
      else {
        const P = await evaluate(`(() => { const m = document.querySelector('.fl-actmsg'), b = document.querySelector('.fl-acts > .btn'); return { first: b.classList.contains('fl-remote') && b.classList.contains('primary') && !b.disabled,
          text: m.textContent, whole: m.scrollWidth <= m.clientWidth + 1 && getComputedStyle(m).textOverflow !== 'ellipsis', wide: document.documentElement.scrollWidth > innerWidth }; })()`);
        if (!P.first || P.text !== 'Non riuscito: ' + why || !P.whole || P.wide) errs.push('remote telefono: ' + JSON.stringify(P));
        await snap('remote-errore-telefono');
      }
      await c.send('Emulation.setUserAgentOverride', { userAgent: '' });
      await c.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    }
    // issue 724: an open filone follows the export on the tick: changed data is redrawn, an open node stays open, a removed filone is said so
    write(data(3)); await goto('filoni.html#ai-genie');
    if (!await waitFor(() => evaluate(`document.querySelectorAll('.fl-node').length === 5 && /PC ~\\/Projects\\/AI-GENIE/.test(document.querySelector('.fl-rel')?.textContent || '')`))) errs.push('724: filone non caricato');
    await evaluate(`document.querySelector('.fl-node[data-nid="bbbbbbbb-1111-2222-3333-444444444444"] .fl-row').click()`);
    const g = data(3); g.filoni[0].workspace = [{ macchina: 'edge', percorso: '~/altra-cartella' }];
    write(g); await evaluate(`tick()`);
    if (!await waitFor(() => evaluate(`/server ~\\/altra-cartella/.test(document.querySelector('.fl-rel')?.textContent || '') && !/AI-GENIE/.test(document.querySelector('.fl-rel')?.textContent || '')`))) errs.push('724: dettaglio non aggiornato dopo il tick');
    if (await evaluate(`document.querySelector('.fl-node[data-nid="bbbbbbbb-1111-2222-3333-444444444444"] .fl-row').getAttribute('aria-expanded')`) !== 'true') errs.push('724: nodo aperto richiuso dal tick');
    const g2 = data(3); g2.filoni = g2.filoni.filter(f => f.id !== 'ai-genie');
    write(g2); await evaluate(`tick()`);
    if (!await waitFor(() => evaluate(`/Filone non trovato/.test(document.getElementById('fl-msg').textContent) && !document.querySelector('.fl-node')`))) errs.push('724: filone tolto non segnalato');
    // stale, missing, unreadable
    write(data(42));
    await goto('filoni.html');
    if (!await waitFor(() => evaluate(`/Dati di 42 min fa/.test(document.querySelector('.fl-alert.warn')?.textContent || '') && !document.querySelector('.fl-upd') && document.querySelectorAll('.fl-item').length > 0`))) errs.push('dati vecchi: ' + await evaluate(`document.getElementById('fl-fresh').textContent`));
    await snap('vecchi');
    write(data(16)); await goto('filoni.html#ai-genie');
    if (!await waitFor(() => evaluate(`/Dati di 16 min fa/.test(document.querySelector('.fl-alert.warn')?.textContent || '') && document.querySelectorAll('.fl-node').length === 5`))) errs.push('dati vecchi nel filone');
    write({ ...data(3), radicale: false }); await goto('filoni.html');
    if (!await waitFor(() => evaluate(`/Radicale/.test(document.getElementById('fl-fresh').textContent) && !!document.querySelector('.fl-upd')`))) errs.push('radicale false non segnalato');
    fs.rmSync(ff, { force: true }); await goto('filoni.html');
    if (!await waitFor(() => evaluate(`/Nessun dato dei filoni/.test(document.querySelector('.fl-alert.bad')?.textContent || '') && !document.querySelector('.fl-item')`))) errs.push('file assente: ' + await evaluate(`document.getElementById('fl-fresh').textContent`));
    await snap('assente');
    write('{"filoni": ['); await goto('filoni.html#ai-genie');
    if (!await waitFor(() => evaluate(`/illeggibili/.test(document.querySelector('.fl-alert.bad')?.textContent || '') && !!document.querySelector('.fl-back')`))) errs.push('file illeggibile');
    write(data(3)); await goto('filoni.html#sconosciuto');
    if (!await waitFor(() => evaluate(`/Filone non trovato/.test(document.getElementById('fl-msg').textContent)`))) errs.push('filone sconosciuto senza messaggio');
    // desktop top bar of the board: «Filoni» next to Progetti
    await goto('');
    if (!await waitFor(() => evaluate(`!!document.querySelector('.actions a#filoni-link[href="filoni.html"] svg.ic')`))) errs.push('board: manca «Filoni» nella barra in alto');
    if (errs.length) { failed++; console.log('FAIL filoni:'); for (const e of errs) console.log('    ' + e); }
    else console.log(`ok filoni.html: lista per direzione, sotto-filoni, archiviati chiusi, ricerca, cosa ti aspetta, lista e filone affiancati, cronologia dal più recente col filo, dettaglio al tocco, chip di collegamento, Apri/Riprendi (telefono: solo dal PC), remote, dati vecchi/assenti/illeggibili, niente HTML; screenshot ${SHOTS}/filoni-*.png`);
  }
  // Barra in basso condivisa (issue 587): su ogni pagina, 360 e 390 px, chiaro e scuro.
  {
    const errs = [], pages = ['index.html', 'filoni.html', 'projects.html', 'auto.html', 'domande.html', 'jobs.html', 'queue.html', 'recent.html', 'settings.html', 'mail.html', 'phone-apps.html'];
    const goto = async p => { const l = c.once('Page.loadEventFired'); await c.send('Page.navigate', { url: `${base}/${p}` }); await l; await waitFor(() => evaluate(`!!document.getElementById('bnav')`)); await sleep(200); };
    const probe = `(() => { const n = document.getElementById('bnav'), e = []; if (!n) return ['barra assente'];
      const r = n.getBoundingClientRect(), W = document.documentElement.clientWidth, H = innerHeight;
      if (getComputedStyle(n).display === 'none' || Math.abs(r.bottom - H) > 1 || r.width < W - 1) e.push('barra non in basso a tutta larghezza');
      const items = [...n.querySelectorAll('a, button')].map(x => x.dataset.nav); if (items.join() !== 'board,filoni,projects,auto,help') e.push('voci: ' + items);
      for (const x of n.querySelectorAll('a, button')) { const b = x.getBoundingClientRect(); if (b.height < 43.5 || b.width < 43.5) e.push('bersaglio piccolo ' + x.dataset.nav); if (!x.querySelector('svg.ic') || !x.textContent.trim()) e.push('voce senza icona o testo ' + x.dataset.nav); }
      const curr = [...n.querySelectorAll('[aria-current=page]')].map(x => x.dataset.nav); if (curr.length > 1) e.push('più voci correnti');
      if (document.documentElement.scrollWidth > W) e.push('scroll orizzontale');
      if (document.querySelectorAll('#bnav').length !== 1) e.push('barra duplicata');
      for (const x of n.querySelectorAll('a, button')) { const s = getComputedStyle(x);
        if (s.webkitTapHighlightColor !== 'rgba(0, 0, 0, 0)') e.push('riquadro di tocco del browser su ' + x.dataset.nav + ': ' + s.webkitTapHighlightColor);
        if (s.userSelect !== 'none') e.push('voce selezionabile (menu alla pressione lunga) su ' + x.dataset.nav); }
      const tc = [...document.querySelectorAll('meta[name=theme-color]')].map(m => m.media); if (!tc.some(m => /light/.test(m)) || !tc.some(m => /dark/.test(m))) e.push('theme-color chiaro/scuro mancante');
      const tx = document.querySelector('main, body'); if (getComputedStyle(tx).userSelect === 'none') e.push('testo della pagina non selezionabile');
      return { e, curr: curr[0] || '', auto: n.querySelector('[data-nav=auto]').getAttribute('aria-label') || '' }; })()`;
    const tap = async sel => {
      const b = await evaluate(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      const l = c.once('Page.loadEventFired');
      await c.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [b] }); await c.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await Promise.race([l, sleep(1500)]); await waitFor(() => evaluate(`!!document.getElementById('bnav')`)); await sleep(150);
    };
    for (const [w, mobile] of [[360, true], [390, true]]) for (const dark of [false, true]) {
      await c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
      await c.send('Emulation.setDeviceMetricsOverride', { width: w, height: 800, deviceScaleFactor: 1, mobile });
      await c.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
      let auto0 = '';
      for (const p of pages) {
        await goto(p);
        const r = await evaluate(probe), tag = `barra ${p} ${w}px ${dark ? 'scuro' : 'chiaro'}`;
        if (Array.isArray(r)) { errs.push(tag + ': ' + r); continue; }
        for (const e of r.e) errs.push(tag + ': ' + e);
        const want = { 'index.html': 'board', 'filoni.html': 'filoni', 'projects.html': 'projects', 'auto.html': 'auto' }[p] || '';
        if (r.curr !== want) errs.push(`${tag}: voce corrente "${r.curr}" invece di "${want}"`);
        if (p === 'index.html') auto0 = r.auto; else if (r.auto && auto0 && r.auto !== auto0) errs.push(`${tag}: stato Automatico diverso (${r.auto} vs ${auto0})`);
        const pad = await evaluate(`(() => { const g = document.querySelector('.bnav-gap'); return g ? g.getBoundingClientRect().height : -1; })()`);
        if (p !== 'index.html' && pad < 56) errs.push(`${tag}: spazio in fondo mancante (${pad})`);
      }
      // board → Progetti → Automatico → Board e ritorno, con tocchi veri: la barra resta sempre
      await goto('index.html');
      for (const [sel, file] of [['#bnav [data-nav=projects]', 'projects.html'], ['#bnav [data-nav=auto]', 'auto.html'], ['#bnav [data-nav=board]', 'index.html'], ['#bnav [data-nav=projects]', 'projects.html'], ['#bnav [data-nav=board]', 'index.html']]) {
        await tap(sel);
        const at = await evaluate(`location.pathname.split('/').pop() || 'index.html'`);
        if (at !== file) errs.push(`tocco ${sel}: arrivato su ${at}, atteso ${file}`);
        const r = await evaluate(probe); if (Array.isArray(r) || r.e.length) errs.push(`dopo il tocco su ${file} (${w}px): ${JSON.stringify(r)}`);
      }
      await goto('projects.html');
      await tap('#bnav [data-nav=help]');
      if (!await waitFor(() => evaluate(`!!document.getElementById('help-panel') && !document.getElementById('help-panel').hidden`))) errs.push('Aiuto da Progetti non apre l\'aiuto della board');
    }
    await c.send('Emulation.setEmulatedMedia', { features: [] });
    await c.send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await c.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    { const l = c.once('Page.loadEventFired'); await c.send('Page.navigate', { url: `${base}/projects.html` }); await l; await sleep(500); }
    if (await evaluate(`getComputedStyle(document.getElementById('bnav')).display`) !== 'none') errs.push('barra visibile sul computer');
    if (errs.length) { failed++; console.log('FAIL barra in basso:'); for (const e of errs) console.log('    ' + e); }
    else console.log('ok barra in basso: 11 pagine a 360/390 px chiaro e scuro, bersagli, voce corrente, navigazione con tocchi, Aiuto, niente barra sul computer');
  }
  // Pagina aperta prima di un deploy (issue 623): al ritorno sulla scheda con una versione nuova si ricarica, salvo testo non salvato.
  {
    const errs = [], pub = path.join(tmp, 'pub');
    fs.cpSync(path.join(__dirname, '..', 'tracker', 'public'), pub, { recursive: true });
    let prev = srv;
    const restart = async dir => { const gone = new Promise(r => prev.once('exit', r)); prev.kill(); await gone;
      const n = spawn(process.execPath, [path.join(__dirname, '..', 'tracker', 'server.js')], { env: { ...env, TRACKER_PUBLIC: dir }, stdio: ['ignore', 'ignore', 'inherit'] });
      kids.push(n); prev = n; await waitHttp(`${base}/`, 15000); return n; };
    const nav = async () => { const l = c.once('Page.loadEventFired'); await c.send('Page.navigate', { url: `${base}/` }); await l;
      await waitFor(() => evaluate(`!!document.querySelector('#board .card')`)); await sleep(500); };
    const back = () => evaluate(`document.dispatchEvent(new Event('visibilitychange'))`);
    let cur = await restart(pub);
    await nav(); await evaluate(`window.__old = 1`);
    fs.appendFileSync(path.join(pub, 'style.css'), '\n/* v2 */\n');
    cur = await restart(pub);
    await back();
    if (!await waitFor(() => evaluate(`window.__old === undefined && !!document.querySelector('#board .card')`))) errs.push('la pagina non si è ricaricata con la versione nuova');
    // unsaved text: no reload, banner
    await evaluate(`window.__old = 1; (() => { const t = document.createElement('textarea'); t.id = 'zz'; document.body.append(t); t.value = 'bozza'; })()`);
    fs.appendFileSync(path.join(pub, 'style.css'), '\n/* v3 */\n');
    cur = await restart(pub);
    await back(); await sleep(1500);
    if (await evaluate(`window.__old`) !== 1) errs.push('si è ricaricata con testo non salvato');
    if (!await evaluate(`!!document.getElementById('newver')`)) errs.push('manca l\'avviso «Versione nuova: ricarica»');
    if (errs.length) { failed++; console.log('FAIL versione nuova:'); for (const e of errs) console.log('    ' + e); }
    else console.log('ok versione nuova: la pagina si ricarica al ritorno sulla scheda, con testo non salvato avvisa');
  }
  c.close();
  return failed ? 1 : 0;
}

main().then(code => process.exit(code), e => { console.log(`FAIL setup: ${e.message}`); process.exit(2); });
