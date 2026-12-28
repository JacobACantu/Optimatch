/* Optimatch Sync: runs on league.poolplayers.com in the captain's own signed-in tab.
   Reads division schedules, rosters and match pages the captain can already see, slowly,
   and produces a sync file for the Optimatch app. Never reads or sends passwords or tokens. */
(async () => { try {
  if (window.__optSync) { window.__optSync.show(); return; }
  if (!/poolplayers\.com$/.test(location.hostname)) { alert('Open your league website (league.poolplayers.com), sign in, then tap Optimatch Sync again.'); return; }
  const AREA = location.pathname.split('/')[1];
  if (!AREA || ['dashboard', 'member'].includes(AREA)) { alert('Open your league area first (tap your league under My Leagues), then tap Optimatch Sync again.'); return; }
  const APP = 'https://jacobacantu.github.io/Optimatch/', KEY = 'optimatch.sync.' + AREA, PAUSE = 500, MONTHS = 12;
  /* Timers run in a small worker so the sync keeps going when this tab is in the background (browsers slow page timers there). */
  const sleep = (() => { try { const w = new Worker(URL.createObjectURL(new Blob(['onmessage=e=>setTimeout(()=>postMessage(e.data[0]),e.data[1])'], { type: 'text/javascript' }))); const waits = {}; let n = 0; w.onmessage = e => { const f = waits[e.data]; delete waits[e.data]; f && f(); }; return ms => new Promise(r => { const id = ++n; waits[id] = r; w.postMessage([id, ms]); }); } catch (e) { return ms => new Promise(r => setTimeout(r, ms)); } })();
  let C; try { C = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { C = null; }
  C = C || { area: AREA, codes: [], matches: {}, pending: {}, rosters: {}, sched: {} };
  const saveC = () => { try { localStorage.setItem(KEY, JSON.stringify(C)); } catch (e) { log('Browser storage is full; keep this tab open until the sync finishes.'); } };

  /* ---------- panel ---------- */
  const P = document.createElement('div');
  P.style.cssText = 'position:fixed;z-index:2147483647;right:12px;bottom:12px;width:min(380px,calc(100vw - 24px));max-height:80vh;overflow:auto;background:#fff;color:#14201a;border:2px solid #0f4d34;border-radius:12px;box-shadow:0 8px 30px rgba(0,0,0,.3);font:15px/1.4 system-ui,sans-serif;padding:14px';
  document.body.appendChild(P);
  /* ---------- when Optimatch opened this tab: ask it which divisions to read, and send the result straight back ---------- */
  const APPO = new URL(APP).origin, opener = () => { try { return window.opener && !window.opener.closed ? window.opener : null; } catch (e) { return null; } };
  let job = null, got = false;
  const onApp = e => { if (e.origin !== APPO || !e.data) return; if (e.data.optimatchJob) job = e.data.optimatchJob; else if (e.data === 'optimatch-got') got = true; };
  window.addEventListener('message', onApp);
  if (opener()) opener().postMessage('optimatch-hello', APPO);
  const h = (t, a = {}, ...kids) => { const e = document.createElement(t); Object.assign(e, a); kids.forEach(k => e.append(k)); return e; };
  const btn = (t, f, primary) => { const b = h('button', { textContent: t, onclick: f }); b.style.cssText = `min-height:40px;padding:0 14px;margin:6px 6px 0 0;border-radius:8px;border:1px solid #0f4d34;font:600 14px system-ui;cursor:pointer;background:${primary ? '#0f4d34' : '#fff'};color:${primary ? '#fff' : '#0f4d34'}`; return b; };
  const title = h('div', { innerHTML: '<b style="font-size:17px">Optimatch Sync</b> <span style="color:#5d6b63">· ' + AREA + '</span>' });
  const body = h('div'), logEl = h('div', { style: 'font-size:13px;color:#5d6b63;margin-top:8px;white-space:pre-wrap' });
  const close = btn('✕', () => { P.style.display = 'none'; }); close.style.cssText += ';float:right;margin:0;min-height:30px;padding:0 10px';
  P.append(close, title, body, logEl);
  const log = t => { logEl.textContent = t; };
  window.__optSync = { show: () => { P.style.display = ''; } };
  const D = [], diag = (step, info) => { let snip = ''; try { snip = (fr.contentDocument && fr.contentDocument.body ? fr.contentDocument.body.innerText : '').replace(/\s+/g, ' ').slice(0, 240); } catch (e) {} D.push({ step, info, page: (() => { try { return fr.contentWindow.location.pathname; } catch (e) { return ''; } })(), snip }); };
  const fail = msg => { body.innerHTML = ''; log(msg); window.__optSync = null; window.removeEventListener('message', onApp); try { fr.remove(); } catch (e) {} };

  /* ---------- hidden frame that browses the site like the captain would ---------- */
  const fr = h('iframe'); fr.style.cssText = 'position:fixed;left:-4000px;top:0;width:1200px;height:900px;border:0'; document.body.appendChild(fr);
  const loadFirst = src => new Promise(r => { fr.onload = r; fr.src = src; });
  const doc = () => fr.contentDocument, W = () => fr.contentWindow;
  async function go(path, ready, timeout = 20000, settled = null) {
    if (!doc() || !doc().body) return load(path, ready, timeout);
    const before = doc().body.innerText;
    W().history.pushState({}, '', path); W().dispatchEvent(new (W().PopStateEvent)('popstate', { state: {} }));
    const t0 = Date.now(); let last = '', since = 0;
    while (Date.now() - t0 < timeout) {
      await sleep(250); const d = doc(), now = d && d.body ? d.body.innerText : ''; if (!now || now === before) continue;
      if (ready(d)) { await sleep(150); return true; }
      if (now !== last) { last = now; since = Date.now(); } else if (settled && settled(now) && Date.now() - since > 3000) return false; /* finished loading without what we need */
    }
    return false;
  }
  async function load(path, ready, timeout = 25000) {
    for (let tries = 0; tries < 3; tries++) { await loadFirst(path); if (await waitFor(ready, timeout)) return true; await sleep(2000); }
    return false;
  }
  async function waitFor(ready, timeout = 20000) { const t0 = Date.now(); while (Date.now() - t0 < timeout) { await sleep(250); try { if (doc() && doc().body && ready(doc())) return true; } catch (e) {} } return false; }

  /* ---------- parsing (same rules as the app) ---------- */
  const lines = t => t.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  function parseMatch(text) {
    const L = lines(text.slice(text.indexOf('Matchup:'))); const tm = L.map(l => l.match(/^(.+?)\s*\((\d+)\)$/)).filter(Boolean);
    const games = [];
    for (let m = 0; m < L.length; m++) {
      const mm = L[m].match(/^Match\s+(\d+)$/); if (!mm) continue; const sc = (L[m + 1] || '').match(/^(\d+)\/(\d+)\s*-\s*(\d+)\/(\d+)$/); if (!sc) continue;
      if (L[m - 1] !== 'Pts Earned' || L[m - 3] !== 'SL') continue; const hP = +L[m - 2]; let hi = m - 5; if (L[hi] === 'LAG') hi--;
      let ai = m + 5; const a = L[ai]; ai++; if (L[ai] === 'LAG') ai++;
      games.push([L[hi], a, +sc[1], +sc[2], +sc[3], +sc[4], hP, +L[ai]]);
    }
    return { f: /PE\/PN/.test(text) || games.some(g => g[3] > 9 || g[5] > 9) ? '9' : '8', home: tm[0] && tm[0][1], away: tm[1] && tm[1][1], games };
  }
  function parseRosters(text) {
    const L = lines(text), teams = {}, nums = {}; let cur = null;
    for (let i = 0; i < L.length; i++) {
      const m = L[i].match(/^(.+?)\s*\((\d{1,3})\)$/);
      if (m && (/^Home:/i.test(L[i + 1] || '') || /^Player Name/i.test(L[i + 1] || '') || /^Player Name/i.test(L[i + 2] || ''))) { cur = m[1].trim(); teams[cur] = []; nums[+m[2]] = cur; continue; }
      if (cur && /^#\d+$/.test(L[i + 1] || '')) { const s = (L[i + 2] || '').match(/^(\d|-)\b/); if (s) { teams[cur].push([L[i], s[1] === '-' ? null : +s[1]]); i += 2; } }
    }
    return { teams, nums };
  }
  const MON = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
  const ymd = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const today = ymd(new Date()), since = (() => { const d = new Date(); d.setMonth(d.getMonth() - MONTHS); return ymd(d); })();

  /* ---------- step 1: choose divisions ---------- */
  log('Loading your league\'s divisions… (up to a minute)');
  await loadFirst('/' + AREA + '/divisions');
  const gotDivs = await waitFor(d => d.querySelector('select') && d.querySelectorAll('a[href*="/divisions/"]').length, 45000);
  if (!gotDivs) { fail("Couldn't read your league's divisions list. Make sure you're signed in on this site and the page has finished loading, then tap Optimatch Sync again."); return; }
  const sel = doc().querySelector('select');
  const sessions = [...sel.options].map(o => ({ v: o.value, name: o.textContent.replace(/\(Current Session\)/, '').trim() }));
  const divLinks = () => [...doc().querySelectorAll('a[href*="/divisions/"]')].map(a => { const m = a.getAttribute('href').match(/\/divisions\/(\d+)/), c = a.textContent.match(/\((\d+)\)\s*$/); return m ? { id: m[1], name: a.textContent.trim(), code: c ? c[1] : a.textContent.trim() } : null; }).filter(Boolean);
  const pickSession = async v => { if (doc().querySelector('select').value === v && divLinks().length) return; const s = Object.getOwnPropertyDescriptor(W().HTMLSelectElement.prototype, 'value').set; const before = divLinks().map(x => x.id).join(); s.call(doc().querySelector('select'), v); doc().querySelector('select').dispatchEvent(new (W().Event)('change', { bubbles: true })); await waitFor(() => { const now = divLinks().map(x => x.id).join(); return now && now !== before; }, 10000); await sleep(600); };
  /* divisions of the last five sessions (a year and more), read from this one page by switching sessions */
  const bySession = [];
  for (const s of sessions.slice(0, Math.min(5, window.__optSyncSessions || 5))) { log(`Loading divisions: ${s.name}…`); await pickSession(s.v); bySession.push({ s, divs: divLinks() }); }
  const current = []; bySession.slice(0, 2).forEach(x => x.divs.forEach(d => { if (!current.find(c => c.code === d.code)) current.push(d); }));
  const useful = current.filter(d => !/doubles|masters|baddies/i.test(d.name));
  diag('divisions', { lang: document.documentElement.lang, nav: navigator.language, ua: navigator.userAgent.slice(0, 90), sessions: sessions.map(x => x.name).slice(0, 5), perSession: bySession.map(x => x.divs.length), useful: useful.length });

  C.loaded = C.loaded || {};
  useful.sort((a, b) => a.name.localeCompare(b.name));
  body.innerHTML = '<p style="margin:8px 0"><b>Which division do you want to load?</b> Pick one. You can come back and load another one any time.</p>';
  const filter = h('input', { type: 'search', placeholder: 'Filter: day, place, 8B or 9B…' }); filter.style.cssText = 'width:100%;box-sizing:border-box;min-height:40px;padding:0 10px;border:1px solid #b9c4bd;border-radius:8px;font:15px system-ui;margin-bottom:6px';
  const box = h('div', { style: 'max-height:36vh;overflow:auto;border:1px solid #d8ded9;border-radius:8px;padding:6px' });
  useful.forEach(d => { const done = C.loaded[d.code]; box.append(h('label', { style: 'display:flex;gap:8px;align-items:center;padding:6px 2px;border-bottom:1px solid #eef1ee' }, h('input', { type: 'radio', name: 'optdiv', checked: C.codes[0] === d.code, value: d.code }), h('span', { textContent: d.name + (done ? '  ✓ loaded ' + done : '') }))); });
  filter.oninput = () => { const q = filter.value.toLowerCase(); box.querySelectorAll('label').forEach(l => { l.style.display = l.textContent.toLowerCase().includes(q) ? '' : 'none'; }); };
  const est = h('p', { style: 'font-size:13px;color:#5d6b63;margin:6px 0 0' });
  const upd = () => { const c = (box.querySelector('input:checked') || {}).value; est.textContent = !c ? 'Nothing picked yet.' : C.loaded[c] ? 'Already loaded: this only reads matches played since then (a minute or two).' : 'First time for this division: about 15 minutes (the past 12 months). Keep this page open; your screen stays on while it works.'; };
  box.onchange = upd; upd();
  body.append(filter, box, est, btn('Load this division', () => run(), true));
  if (Object.keys(C.matches).length) body.append(btn('Get sync file from last run', () => finish()));

  /* ---------- step 2: crawl ---------- */
  let stop = false, running = false, lock = null, unread = 0;
  const WK = /(?:^|\s)(\d{1,2})\s+(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/;
  const rowTxt = e => { const c = [...e.children]; return (c.length > 1 ? c.map(x => (x.innerText || x.textContent || '').replace(/\s+/g, ' ').trim()).filter(Boolean).join(' ') : (e.innerText || e.textContent || '').replace(/\s+/g, ' ')).trim(); };
  const wake = async () => { try { if (navigator.wakeLock) lock = await navigator.wakeLock.request('screen'); } catch (e) {} };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && running) wake(); });
  async function run(codes) {
    C.codes = codes || [...box.querySelectorAll('input:checked')].map(i => i.value); if (!C.codes.length) { log('Pick a division first.'); return; }
    running = true; await wake();
    saveC(); body.innerHTML = ''; const bar = h('div', { style: 'height:10px;background:#e7ece8;border-radius:6px;overflow:hidden;margin:8px 0' }, h('div', { style: 'height:100%;width:0;background:#0f4d34' }));
    body.append(bar, btn('Pause', () => { stop = true; log('Pausing after this page… Tap Optimatch Sync again later to continue.'); }), btn('Get sync file now', () => finish()));
    const setBar = f => { bar.firstChild.style.width = Math.round(f * 100) + '%'; };
    /* schedules and rosters, session by session, until sessions are older than the window */
    for (const { s, divs: all } of bySession) {
      if (stop) break;
      const divs = all.filter(d => C.codes.includes(d.code)); let anyInWindow = false, hadFail = false;
      if (!divs.length) diag('not in session', { session: s.name, codes: C.codes });
      for (const d of divs) {
        if (stop) break;
        log(`${s.name}: reading ${d.name} schedule…`);
        const done = C.sched[d.id] && C.sched[d.id].complete;
        if (!done) {
          if (!await load(`/${AREA}/divisions/${d.id}/schedule`, x => [...x.querySelectorAll('tr')].some(e => WK.test(rowTxt(e))), 30000)) { hadFail = true; diag('schedule failed', { div: d.name, session: s.name, rows: doc() ? doc().querySelectorAll('tr').length : -1, sample: doc() ? [...doc().querySelectorAll('tr')].slice(0, 4).map(e => rowTxt(e).slice(0, 60)) : [] }); log(`Couldn't open ${d.name} (${s.name}); skipping it.`); continue; }
          await sleep(500);
          const ids = new Map(), dates = {}, weeks = [];
          const vis = () => [...doc().querySelectorAll('a[href*="/match/"]')].map(a => { const m = a.getAttribute('href').match(/\/match\/(\d+)/); return m ? [m[1], a.textContent.trim()] : null; }).filter(Boolean);
          const key = () => vis().map(x => x[0]).sort().join();
          const seenWk = new Set(), rows = [...doc().querySelectorAll('tr')].filter(e => { const m = rowTxt(e).match(WK); if (!m || e.querySelector('tr') || seenWk.has(m[2] + '/' + m[3] + '/' + m[4])) return false; seenWk.add(m[2] + '/' + m[3] + '/' + m[4]); return true; });
          for (const r of rows) {
            const m = rowTxt(r).match(WK); const rowDate = (m[4].length === 4 ? m[4] : '20' + m[4]) + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0');
            const pairs = [...r.querySelectorAll('*')].filter(x => !x.children.length && /^\d+-\d+$/.test(x.textContent.trim())).map(x => x.textContent.trim().split('-').map(Number));
            weeks.push({ wk: m[1], date: rowDate, pairs });
            if (rowDate >= today || rowDate < since) continue; /* only played weeks need their match pages */
            let before = key(); r.click(); for (let t = 0; t < 12 && key() === before; t++) await sleep(250); await sleep(200);
            if (!vis().length) { before = key(); r.click(); for (let t = 0; t < 12 && key() === before; t++) await sleep(250); await sleep(200); } /* that week was open and just closed: reopen it */
            for (const [id, t] of vis()) { ids.set(id, t); dates[id] = rowDate; }
          }
          const sched = [];
          for (const [id, t] of ids) { const codes = [...t.matchAll(/\((\d+)\)/g)].map(x => x[1]); sched.push({ id, date: dates[id] || '', hc: codes[0] || '', ac: codes[1] || '' }); }
          const allPast = weeks.length > 0 && weeks.every(w => w.date < today);
          C.sched[d.id] = { session: s.name, division: d.name, code: d.code, weeks, matches: sched, complete: allPast };
          await load(`/${AREA}/divisions/${d.id}/rosters`, x => /Player Name/.test(x.body.innerText));
          C.rosters[d.id] = Object.assign({ session: s.name, division: d.name, code: d.code }, parseRosters(doc().body.innerText));
          diag('division read', { div: d.name, session: s.name, weeks: weeks.length, matchLinks: sched.length, teams: Object.keys(C.rosters[d.id].teams).length });
          saveC(); await sleep(PAUSE);
        }
        if (C.sched[d.id].weeks.some(w => w.date >= since)) anyInWindow = true;
        for (const m of C.sched[d.id].matches) { if (m.date && m.date >= since && m.date < today && !C.matches[m.id]) C.pending[m.id] = { div: d.id, date: m.date }; }
      }
      if (!anyInWindow && divs.length && !hadFail) break;
    }
    saveC();
    /* match pages */
    const codeOf = id => (C.sched[C.pending[id].div] || {}).code;
    const todo = Object.keys(C.pending).filter(id => !C.matches[id] && C.codes.includes(codeOf(id))).slice(0, window.__optSyncLimit || Infinity); let n = 0; const t0 = Date.now(); unread = 0;
    for (const id of todo) {
      if (stop) break;
      const ok = await go(`/${AREA}/match/${id}`, d => /MATCH BREAKOUT/.test(d.body.innerText) && /Pts Earned|Forfeit|FORFEIT/.test(d.body.innerText), 20000,
        t => /MATCH BREAKOUT[\s\S]*Total/.test(t) || (/HOME TEAM/.test(t) && /AWAY TEAM/.test(t)));
      if (!ok) unread++;
      if (ok) { const p = parseMatch(doc().body.innerText); C.matches[id] = Object.assign(p, C.pending[id]); if (!p.games.length && D.filter(x => x.step === 'match unreadable').length < 2) diag('match unreadable', { id }); } else if (D.filter(x => x.step === 'match timeout').length < 2) diag('match timeout', { id });
      delete C.pending[id]; n++;
      if (n % 10 === 0) saveC();
      const left = (Date.now() - t0) / n * (todo.length - n);
      setBar(n / todo.length); log(`Read ${n} of ${todo.length} matches. About ${Math.ceil(left / 60000)} min left.`);
      await sleep(PAUSE);
    }
    saveC();
    running = false; try { lock && lock.release(); } catch (e) {}
    if (!stop) { C.codes.forEach(c => { if (Object.values(C.matches).some(m => (C.sched[m.div] || {}).code === c)) C.loaded[c] = today; }); saveC(); setBar(1); finish(true); } else { stop = false; body.append(btn('Resume', () => run(C.codes), true)); }
  }

  /* ---------- step 3: hand the data to the app ---------- */
  const note = () => unread ? ` ${unread} match${unread === 1 ? ' has' : 'es have'} no player results posted yet. The next sync will try ${unread === 1 ? 'it' : 'them'} again.` : '';
  function finish(send) {
    const out = { optimatch: 'sync', v: 1, area: AREA, generated: new Date().toISOString(), matches: C.matches, rosters: C.rosters, sched: C.sched };
    const json = JSON.stringify(out), kb = Math.round(json.length / 1024);
    const report = JSON.stringify({ optimatchReport: 1, area: AREA, codes: C.codes, D }, null, 1);
    if (!Object.keys(C.matches).length) {
      body.innerHTML = '<p style="margin:8px 0"><b>Nothing was read.</b> Something on this page looked different from what Optimatch expects. Tap <b>Copy problem report</b> and send it to whoever set up Optimatch for you. It holds no password, just what each step saw.</p>';
      body.append(btn('Copy problem report', async () => { try { await navigator.clipboard.writeText(report); log('Report copied.'); } catch (e) { const t = h('textarea', { value: report }); t.style.cssText = 'width:100%;height:120px'; body.append(t); t.select(); log('Select the text above and copy it.'); } }, true), btn('Start over', () => { window.__optSync = null; P.remove(); try { fr.remove(); } catch (e) {} }));
      const lines = D.map(x => '• ' + x.step + ': ' + Object.entries(x.info || {}).map(([k, v]) => k + '=' + (Array.isArray(v) ? v.join('/') : v)).join(', ') + (x.snip ? ' | page says: ' + x.snip.slice(0, 120) : '')).join('\n');
      body.append(h('pre', { textContent: lines || 'No steps ran.', style: 'white-space:pre-wrap;font-size:11px;background:#f4f6f4;border-radius:8px;padding:8px;max-height:40vh;overflow:auto;margin-top:8px' }));
      log('A screenshot of this box works too.'); return;
    }
    body.innerHTML = `<p style="margin:8px 0">Done: ${Object.keys(C.matches).length} matches and ${Object.keys(C.rosters).length} division rosters (${kb} KB). Tap Send to Optimatch, or copy or download it and add it on Optimatch\'s Team tab.${note()}</p>`;
    const ta = h('textarea', { value: json, readOnly: true }); ta.style.cssText = 'width:100%;height:70px;font-size:11px';
    const sendBtn = btn('Send to Optimatch', () => {
      try { navigator.clipboard.writeText(json).catch(() => {}); } catch (e) {}
      const w = window.open(APP + '#team', 'optimatch'); if (!w) { log('Your browser blocked the new tab. Use Copy sync file instead.'); return; }
      const ready = e => { if (e.source === w && e.data === 'optimatch-ready') { w.postMessage({ optimatchSync: json }, new URL(APP).origin); window.removeEventListener('message', ready); log('Sent. Finish in the Optimatch tab: pick your team and tap Import.'); } };
      window.addEventListener('message', ready); log('Opening Optimatch…');
    }, true);
    body.append(ta, sendBtn,
      btn('Copy sync file', async () => { try { await navigator.clipboard.writeText(json); log('Copied. Paste it into Optimatch.'); } catch (e) { ta.select(); document.execCommand('copy'); log('Copied.'); } }, true),
      btn('Download sync file', () => { const a = h('a', { href: URL.createObjectURL(new Blob([json], { type: 'application/json' })), download: `optimatch-sync-${AREA}-${today}.json` }); document.body.append(a); a.click(); a.remove(); }));
    log('Your league password is never read or sent anywhere. This file only holds match results and rosters.');
    if (send && opener()) sendBack(json);
  }
  /* A phone may have put the Optimatch tab to sleep, so keep offering the data until it answers; the buttons stay as a fallback. */
  async function sendBack(json) {
    got = false; log('Sending to Optimatch…');
    for (let i = 0; i < 150 && !got && opener(); i++) { opener().postMessage({ optimatchSync: json }, APPO); await sleep(2000); if (i === 2 && !got) log('Switch back to your Optimatch tab to finish. If nothing shows there, use the buttons above.'); }
    if (!got) return;
    body.innerHTML = '<p style="margin:8px 0"><b>Done.</b> Your data is in Optimatch.' + note() + '</p>';
    body.append(btn('Back to Optimatch', () => window.close(), true)); log('You can close this tab.');
  }
  window.__optSync.run = run; window.__optSync.cache = () => C;
  if (window.__optSyncAuto) { box.querySelectorAll('input').forEach(i => { i.checked = window.__optSyncAuto.includes(i.value); }); run(); return; } /* test hook */
  if (job && job.divs && job.divs.length) {
    const codes = [...new Set(job.divs.map(j => current.find(d => d.id === String(j.id)) || (job.area === AREA && j.code && current.find(d => d.code === j.code))).filter(Boolean).map(d => d.code))];
    if (codes.length) { run(codes); return; }
    log('Your usual division isn\'t in the current session. Pick the new one.'); return;
  }
  log('Ready.');
} catch (e) { window.__optSync = null; const p = document.createElement('div'); p.style.cssText = 'position:fixed;z-index:2147483647;left:12px;right:12px;bottom:12px;background:#fff;color:#14201a;border:2px solid #a33;border-radius:12px;padding:14px;font:15px system-ui'; p.textContent = 'Optimatch Sync hit a problem: ' + (e && e.message || e) + '. Reload this page and tap Optimatch Sync again. If it keeps happening, send this message to your captain.'; p.onclick = () => p.remove(); document.body.appendChild(p); }
})();
